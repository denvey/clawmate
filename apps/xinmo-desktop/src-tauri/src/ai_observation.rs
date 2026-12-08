use std::{collections::HashMap, fs, path::Path};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    codex_controller::{CodexControllerSnapshot, CodexTaskRuntime},
    DesktopTask,
};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AiSession {
    pub(crate) provider: String,
    pub(crate) session_id: String,
}

impl AiSession {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if !matches!(self.provider.as_str(), "codex" | "claude-code")
            || self.session_id.is_empty()
            || self.session_id.len() > 200
            || !self
                .session_id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        {
            return Err("AI 会话标识无效".into());
        }
        if self.provider == "codex" && uuid::Uuid::parse_str(&self.session_id).is_err() {
            return Err("Codex 技术任务 ID 无效".into());
        }
        Ok(())
    }
    fn key(&self) -> String {
        format!("{}:{}", self.provider, self.session_id)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Observation {
    version: u64,
    event_id: String,
    provider: String,
    session_id: String,
    sequence: u64,
    observed_at: String,
    event: String,
    turn: u64,
    turn_id: String,
    state: String,
    detail: Option<String>,
    #[serde(default)]
    questions: Vec<String>,
    #[serde(default)]
    plan: Vec<Value>,
    cwd: Option<String>,
    correlation: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiTaskRuntime {
    task_id: String,
    state: String,
    mode: Option<String>,
    updated_at: String,
    detail: Option<String>,
    thread_id: Option<String>,
    turn_id: Option<String>,
    provider: String,
    source: String,
    questions: Vec<String>,
    plan: Vec<Value>,
    correlation: String,
}

impl From<CodexTaskRuntime> for AiTaskRuntime {
    fn from(value: CodexTaskRuntime) -> Self {
        Self {
            task_id: value.task_id,
            state: value.state,
            mode: value.mode,
            updated_at: value.updated_at,
            detail: value.detail,
            thread_id: value.thread_id,
            turn_id: value.turn_id,
            provider: "codex".into(),
            source: "controller".into(),
            questions: Vec::new(),
            plan: value.plan,
            correlation: "turn".into(),
        }
    }
}

fn validate_observation(value: &Observation) -> Result<(), String> {
    AiSession {
        provider: value.provider.clone(),
        session_id: value.session_id.clone(),
    }
    .validate()?;
    if value.version != 1
        || value.sequence == 0
        || value.sequence > i64::MAX as u64
        || uuid::Uuid::parse_str(&value.event_id).is_err()
        || chrono::DateTime::parse_from_rfc3339(&value.observed_at).is_err()
        || !matches!(
            value.state.as_str(),
            "unknown"
                | "idle"
                | "running"
                | "waiting_approval"
                | "waiting_input"
                | "failed"
                | "interrupted"
        )
        || value.turn_id.len() > 200
        || value.questions.len() > 3
        || value.plan.len() > 20
        || value.detail.as_ref().is_some_and(|text| text.len() > 3000)
        || value.questions.iter().any(|text| text.len() > 3000)
        || value
            .cwd
            .as_ref()
            .is_some_and(|cwd| cwd.len() > 4096 || !Path::new(cwd).is_absolute())
        || !matches!(value.correlation.as_str(), "turn" | "session-order")
    {
        return Err("AI 状态事件无效".into());
    }
    Ok(())
}

fn merge_observation(previous: Option<Observation>, mut next: Observation) -> Observation {
    if let Some(mut previous) = previous {
        if next.sequence <= previous.sequence {
            return previous;
        }
        if (next.turn > 0 && next.turn < previous.turn)
            || (next.turn == 0
                && previous.turn > 0
                && !matches!(next.event.as_str(), "SessionStart" | "SessionEnd"))
        {
            previous.sequence = next.sequence;
            return previous;
        }
        if next.plan.is_empty() && next.turn == previous.turn {
            next.plan = previous.plan;
        }
        if next.cwd.is_none() {
            next.cwd = previous.cwd;
        }
    }
    next
}

pub(crate) fn consume(connection: &Connection, root: &Path) -> Result<(), String> {
    let inbox = root.join("ai-events/inbox");
    if !inbox.exists() {
        return Ok(());
    }
    let mut paths = fs::read_dir(&inbox)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|value| value == "json"))
        .collect::<Vec<_>>();
    paths.sort();
    for path in paths.into_iter().take(1000) {
        let parsed = fs::metadata(&path)
            .map_err(|e| e.to_string())
            .and_then(|meta| {
                if meta.len() > 32768 {
                    return Err("AI 状态事件过大".into());
                }
                let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
                let event: Observation = serde_json::from_str(&content)
                    .map_err(|_| "无法读取 AI 状态事件".to_string())?;
                validate_observation(&event)?;
                Ok(event)
            });
        let event = match parsed {
            Ok(event) => event,
            Err(_) => {
                let rejected = root.join("ai-events/rejected");
                fs::create_dir_all(&rejected).map_err(|e| e.to_string())?;
                fs::rename(&path, rejected.join(path.file_name().unwrap()))
                    .map_err(|e| e.to_string())?;
                continue;
            }
        };
        let key = format!("{}:{}", event.provider, event.session_id);
        let previous = connection
            .query_row(
                "SELECT observation FROM ai_runtime_observations WHERE session_key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .and_then(|text| serde_json::from_str(&text).ok());
        let next = merge_observation(previous, event);
        connection.execute("INSERT INTO ai_runtime_observations (session_key, observation) VALUES (?1, ?2) ON CONFLICT(session_key) DO UPDATE SET observation = excluded.observation",
            params![key, serde_json::to_string(&next).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        // Persist before deletion so interruption replays idempotently.
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn session_cwd(
    connection: &Connection,
    binding: &AiSession,
) -> Result<Option<String>, String> {
    let text = connection
        .query_row(
            "SELECT observation FROM ai_runtime_observations WHERE session_key = ?1",
            params![binding.key()],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(text
        .and_then(|text| serde_json::from_str::<Observation>(&text).ok())
        .and_then(|event| event.cwd))
}

pub(crate) fn runtimes(
    connection: &Connection,
    tasks: &[DesktopTask],
    controlled: &CodexControllerSnapshot,
) -> Result<Vec<AiTaskRuntime>, String> {
    let mut statement = connection
        .prepare("SELECT session_key, observation FROM ai_runtime_observations")
        .map_err(|e| e.to_string())?;
    let observations = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter_map(|(key, text)| {
            serde_json::from_str::<Observation>(&text)
                .ok()
                .map(|value| (key, value))
        })
        .collect::<HashMap<_, _>>();
    let mut owners = HashMap::<String, usize>::new();
    for task in tasks.iter().filter(|task| task.status != "cancelled") {
        if let Some(binding) = task.ai_binding() {
            *owners.entry(binding.key()).or_default() += 1;
        }
    }
    let mut result = Vec::new();
    for task in tasks {
        if task.status == "cancelled" {
            continue;
        }
        let Some(binding) = task.ai_binding() else {
            continue;
        };
        let observed = observations.get(&binding.key());
        let own = controlled
            .runtimes
            .iter()
            .filter(|_| controlled.status == "connected")
            .find(|runtime| {
                runtime.task_id == task.id
                    && binding.provider == "codex"
                    && runtime.thread_id.as_deref() == Some(&binding.session_id)
            });
        if owners.get(&binding.key()) == Some(&1) {
            if let Some(own) = own.filter(|own| {
                observed.is_none_or(|event| own.updated_at >= event.observed_at)
                    || matches!(own.state.as_str(), "waiting_input" | "waiting_approval")
            }) {
                result.push(own.clone().into());
                continue;
            }
        }
        let ambiguous = owners.get(&binding.key()) != Some(&1);
        result.push(AiTaskRuntime {
            task_id: task.id.clone(),
            state: if ambiguous {
                "unknown".into()
            } else {
                observed
                    .map(|event| event.state.clone())
                    .unwrap_or_else(|| "unknown".into())
            },
            mode: Some(
                if task.workflow_state.as_deref() == Some("defining") {
                    "planning"
                } else {
                    "execution"
                }
                .into(),
            ),
            updated_at: observed
                .map(|event| event.observed_at.clone())
                .unwrap_or_default(),
            detail: if ambiguous {
                Some("同一主会话关联多个任务，状态未确认".into())
            } else {
                observed
                    .and_then(|event| event.detail.clone())
                    .or_else(|| Some("尚未收到 AI Hooks 状态；请安装钩子并重新进入会话".into()))
            },
            thread_id: Some(binding.session_id),
            turn_id: observed.map(|event| event.turn_id.clone()),
            provider: binding.provider,
            source: "hooks".into(),
            questions: if ambiguous {
                Vec::new()
            } else {
                observed
                    .map(|event| event.questions.clone())
                    .unwrap_or_default()
            },
            plan: if ambiguous {
                Vec::new()
            } else {
                observed.map(|event| event.plan.clone()).unwrap_or_default()
            },
            correlation: observed
                .map(|event| event.correlation.clone())
                .unwrap_or_else(|| "unknown".into()),
        });
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn observation(sequence: u64, turn: u64, state: &str) -> Observation {
        Observation {
            version: 1,
            event_id: uuid::Uuid::new_v4().to_string(),
            provider: "claude-code".into(),
            session_id: "opaque-session".into(),
            sequence,
            observed_at: chrono::Utc::now().to_rfc3339(),
            event: "Stop".into(),
            turn,
            turn_id: format!("local-{turn}"),
            state: state.into(),
            detail: None,
            questions: Vec::new(),
            plan: Vec::new(),
            cwd: None,
            correlation: "session-order".into(),
        }
    }
    #[test]
    fn replay_and_old_terminal_do_not_replace_new_turn() {
        let first = merge_observation(
            Some(observation(2, 2, "running")),
            observation(3, 1, "idle"),
        );
        assert_eq!(first.state, "running");
        assert_eq!(first.sequence, 3);
        let replay = merge_observation(Some(first), observation(2, 2, "failed"));
        assert_eq!(replay.state, "running");
        let resolved = merge_observation(
            Some(observation(4, 2, "waiting_input")),
            observation(5, 2, "running"),
        );
        assert_eq!(resolved.state, "running");
        assert!(resolved.questions.is_empty());
    }
}

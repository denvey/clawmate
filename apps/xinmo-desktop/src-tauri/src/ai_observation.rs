use std::{collections::HashMap, fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    confirmation: Option<SessionConfirmation>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SessionConfirmation {
    at: String,
    turn_id: String,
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiSessionRuntime {
    provider: String,
    session_id: String,
    state: String,
    mode: Option<String>,
    updated_at: String,
    detail: Option<String>,
    questions: Vec<String>,
    cwd: Option<String>,
    title: Option<String>,
    source: String,
    correlation: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    confirmed_at: Option<String>,
    #[serde(skip)]
    turn_id: String,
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
        || value.confirmation.as_ref().is_some_and(|confirmation| {
            chrono::DateTime::parse_from_rfc3339(&confirmation.at).is_err()
                || confirmation.turn_id.is_empty() || confirmation.turn_id.len() > 200
                || confirmation.turn_id != value.turn_id
        })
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
        if next.event == "SessionConfirmed" {
            previous.sequence = next.sequence;
            if next.turn == previous.turn && next.turn_id == previous.turn_id
                && matches!(previous.state.as_str(), "idle" | "running")
                && previous.confirmation.is_none()
            {
                previous.confirmation = next.confirmation;
            }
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
        // Reopening a confirmed chat does not start work; a new prompt invalidates its confirmation.
        if matches!(next.event.as_str(), "SessionStart" | "SessionEnd") && previous.confirmation.is_some() {
            next.state = previous.state.clone();
            next.turn = previous.turn;
            next.turn_id = previous.turn_id.clone();
        }
        if next.event != "UserPromptSubmit" && next.turn == previous.turn && next.turn_id == previous.turn_id {
            next.confirmation = previous.confirmation;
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
                if (event.event == "SessionConfirmed") != event.confirmation.is_some() {
                    return Err("会话确认事件无效".into());
                }
                if event.event == "SessionConfirmed" && crate::load_tasks(connection)?.iter().any(|task| {
                    task.status != "cancelled" && task.ai_binding().is_some_and(|binding| {
                        binding.provider == event.provider && binding.session_id == event.session_id
                    })
                }) {
                    return Err("关联任务请通过任务验收确认完成".into());
                }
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
    Ok(stored_observation(connection, binding)?.and_then(|event| event.cwd))
}

pub(crate) fn observed_session_cwd(
    connection: &Connection,
    binding: &AiSession,
) -> Result<Option<String>, String> {
    stored_observation(connection, binding)?
        .map(|event| event.cwd)
        .ok_or_else(|| "尚未观测到这个 AI 会话，请重新进入原会话".into())
}

fn stored_observation(connection: &Connection, binding: &AiSession) -> Result<Option<Observation>, String> {
    binding.validate()?;
    let text = connection
        .query_row(
            "SELECT observation FROM ai_runtime_observations WHERE session_key = ?1",
            params![binding.key()],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(text.and_then(|text| parse_stored_observation(&binding.key(), &text)))
}

fn parse_stored_observation(key: &str, text: &str) -> Option<Observation> {
    let event: Observation = serde_json::from_str(text).ok()?;
    validate_observation(&event).ok()?;
    (key == format!("{}:{}", event.provider, event.session_id)).then_some(event)
}

fn load_observations(connection: &Connection) -> Result<HashMap<String, Observation>, String> {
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
            parse_stored_observation(&key, &text).map(|value| (key, value))
        })
        .collect::<HashMap<_, _>>();
    Ok(observations)
}

fn controller_precedes(own: &CodexTaskRuntime, observed: Option<&Observation>) -> bool {
    observed.is_none_or(|event| own.updated_at >= event.observed_at)
        || matches!(own.state.as_str(), "waiting_input" | "waiting_approval")
}

pub(crate) fn projection(
    connection: &Connection,
    tasks: &[DesktopTask],
    controlled: &CodexControllerSnapshot,
) -> Result<(Vec<AiTaskRuntime>, Vec<AiSessionRuntime>), String> {
    let observations = load_observations(connection)?;
    let task_runtimes = runtimes(tasks, controlled, &observations);
    let mut sessions = sessions(controlled, &observations);
    for session in &mut sessions {
        if tasks.iter().any(|task| task.status != "cancelled" && task.ai_binding().is_some_and(|binding| {
            binding.provider == session.provider && binding.session_id == session.session_id
        })) {
            session.confirmed_at = None;
        }
    }
    if let Some(home) = crate::codex_project_index_path().and_then(|path| path.parent().map(Path::to_path_buf)) {
        enrich_codex_titles(&mut sessions, &home);
    }
    Ok((task_runtimes, sessions))
}

pub(crate) fn confirm_session(
    connection: &Connection,
    binding: &AiSession,
    tasks: &[DesktopTask],
    controlled: &CodexControllerSnapshot,
    expected_updated_at: &str,
) -> Result<(), String> {
    binding.validate()?;
    if tasks.iter().any(|task| task.status != "cancelled" && task.ai_binding().as_ref() == Some(binding)) {
        return Err("关联任务请通过任务验收确认完成".into());
    }
    let observations = load_observations(connection)?;
    let current = sessions(controlled, &observations).into_iter()
        .find(|session| session.provider == binding.provider && session.session_id == binding.session_id)
        .ok_or_else(|| "尚未观测到这个 AI 会话".to_string())?;
    if current.updated_at != expected_updated_at {
        return Err("会话状态已更新，请查看最新结果后再确认".into());
    }
    if !matches!(current.state.as_str(), "idle" | "completed") {
        return Err("请先处理原会话的执行、输入或审批".into());
    }
    if current.turn_id.is_empty() { return Err("会话轮次尚未确认，请重新进入原会话".into()); }
    if current.confirmed_at.is_some() { return Ok(()); }
    let mut event = observations.get(&binding.key()).cloned()
        .ok_or_else(|| "尚未收到这个会话的 Hooks 状态".to_string())?;
    event.state = "idle".into();
    event.observed_at = current.updated_at;
    event.turn_id = current.turn_id;
    event.confirmation = Some(SessionConfirmation { at: chrono::Utc::now().to_rfc3339(), turn_id: event.turn_id.clone() });
    connection.execute("UPDATE ai_runtime_observations SET observation = ?2 WHERE session_key = ?1",
        params![binding.key(), serde_json::to_string(&event).map_err(|error| error.to_string())?])
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn confirmed_at(state: &str, turn_id: &str, observed: Option<&Observation>) -> Option<String> {
    if !matches!(state, "idle" | "completed") { return None; }
    observed?.confirmation.as_ref().filter(|confirmation| confirmation.turn_id == turn_id)
        .map(|confirmation| confirmation.at.clone())
}

fn runtimes(
    tasks: &[DesktopTask],
    controlled: &CodexControllerSnapshot,
    observations: &HashMap<String, Observation>,
) -> Vec<AiTaskRuntime> {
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
        if binding.validate().is_err() { continue; }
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
            if let Some(own) = own.filter(|own| controller_precedes(own, observed)) {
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
    result
}

fn sessions(controlled: &CodexControllerSnapshot, observations: &HashMap<String, Observation>) -> Vec<AiSessionRuntime> {
    let mut result = observations.iter().map(|(key, event)| (key.clone(), AiSessionRuntime {
        provider: event.provider.clone(),
        session_id: event.session_id.clone(),
        state: event.state.clone(),
        mode: None,
        updated_at: event.observed_at.clone(),
        detail: event.detail.clone(),
        questions: event.questions.clone(),
        cwd: event.cwd.clone(),
        title: None,
        source: "hooks".into(),
        correlation: event.correlation.clone(),
        confirmed_at: confirmed_at(&event.state, &event.turn_id, Some(event)),
        turn_id: event.turn_id.clone(),
    })).collect::<HashMap<_, _>>();
    if controlled.status == "connected" {
        let mut runtimes = controlled.runtimes.iter().collect::<Vec<_>>();
        runtimes.sort_by(|left, right| left.updated_at.cmp(&right.updated_at));
        for runtime in runtimes {
            let Some(session_id) = &runtime.thread_id else { continue; };
            let binding = AiSession { provider: "codex".into(), session_id: session_id.clone() };
            let key = binding.key();
            let observed = observations.get(&key);
            let active = matches!(runtime.state.as_str(), "queued" | "running" | "waiting_input" | "waiting_approval" | "failed");
            if binding.validate().is_err() || (observed.is_none() && !active) || !controller_precedes(runtime, observed) { continue; }
            let questions = controlled.pending_requests.iter()
                .filter(|request| request.thread_id == *session_id && runtime.turn_id.as_deref() == Some(request.turn_id.as_str()))
                .flat_map(|request| request.questions.iter().map(|question| question.prompt.clone()))
                .take(3).collect();
            let cwd = observed.and_then(|event| event.cwd.clone());
            let turn_id = runtime.turn_id.clone().or_else(|| observed.map(|event| event.turn_id.clone())).unwrap_or_default();
            result.insert(key, AiSessionRuntime {
                provider: binding.provider,
                session_id: binding.session_id,
                state: runtime.state.clone(),
                mode: runtime.mode.clone(),
                updated_at: runtime.updated_at.clone(),
                detail: runtime.detail.clone(),
                questions,
                cwd,
                title: None,
                source: "controller".into(),
                correlation: "turn".into(),
                confirmed_at: confirmed_at(&runtime.state, &turn_id, observed),
                turn_id,
            });
        }
    }
    let mut result = result.into_values().collect::<Vec<_>>();
    result.sort_by(|left, right| right.updated_at.cmp(&left.updated_at).then_with(|| left.provider.cmp(&right.provider)).then_with(|| left.session_id.cmp(&right.session_id)));
    result
}

fn enrich_codex_titles(sessions: &mut [AiSessionRuntime], home: &Path) {
    if !sessions.iter().any(|session| session.provider == "codex") { return; }
    let Some(path) = fs::read_dir(home).ok().into_iter().flatten().filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name();
            let version = name.to_str()?.strip_prefix("state_")?.strip_suffix(".sqlite")?.parse::<u64>().ok()?;
            Some((version, entry.path()))
        }).max_by_key(|(version, _)| *version).map(|(_, path)| path) else { return; };
    let Ok(connection) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else { return; };
    let _ = connection.busy_timeout(Duration::ZERO);
    let Ok(mut statement) = connection.prepare("SELECT substr(title, 1, 2001) FROM threads WHERE id = ?1 LIMIT 1") else { return; };
    for session in sessions.iter_mut().filter(|session| session.provider == "codex") {
        session.title = statement.query_row(params![session.session_id], |row| row.get::<_, String>(0))
            .ok().and_then(|title| {
                let title = title.chars().filter(|character| !character.is_control()).take(2000).collect::<String>();
                let title = title.trim();
                (!title.is_empty()).then(|| title.to_string())
            });
    }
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
            confirmation: None,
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

    fn database() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        crate::init_database(&connection).unwrap();
        connection
    }

    fn store(connection: &Connection, event: &Observation) {
        connection.execute("INSERT OR REPLACE INTO ai_runtime_observations (session_key, observation) VALUES (?1, ?2)",
            params![format!("{}:{}", event.provider, event.session_id), serde_json::to_string(event).unwrap()]).unwrap();
    }

    fn controller(status: &str, runtimes: Vec<CodexTaskRuntime>) -> CodexControllerSnapshot {
        CodexControllerSnapshot { status: status.into(), detail: None, binary_path: None, runtimes, pending_requests: Vec::new() }
    }

    #[test]
    fn session_confirmation_is_persisted_versioned_and_never_accepts_a_business_task() {
        let connection = database();
        let event = observation(1, 1, "idle");
        store(&connection, &event);
        let binding = AiSession { provider: event.provider.clone(), session_id: event.session_id.clone() };
        let controlled = controller("offline", Vec::new());
        assert!(confirm_session(&connection, &binding, &[], &controlled, "stale").is_err());
        let task_id: String = connection.query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0)).unwrap();
        let mut task = crate::load_task(&connection, &task_id).unwrap().unwrap();
        task.ai_session = Some(binding.clone());
        assert!(confirm_session(&connection, &binding, &[task.clone()], &controlled, &event.observed_at).is_err());
        confirm_session(&connection, &binding, &[], &controlled, &event.observed_at).unwrap();
        let confirmed = load_observations(&connection).unwrap().remove(&binding.key()).unwrap();
        assert!(confirmed.confirmation.is_some());
        let writes = connection.total_changes();
        confirm_session(&connection, &binding, &[], &controlled, &event.observed_at).unwrap();
        assert_eq!(connection.total_changes(), writes);
        assert!(projection(&connection, &[], &controlled).unwrap().1[0].confirmed_at.is_some());
        assert!(projection(&connection, &[task], &controlled).unwrap().1[0].confirmed_at.is_none());
        let mut reopened = observation(2, 1, "unknown");
        reopened.event = "SessionStart".into();
        let reopened = merge_observation(Some(confirmed), reopened);
        assert_eq!(reopened.state, "idle");
        assert!(reopened.confirmation.is_some());
        let mut prompt = observation(3, 2, "running");
        prompt.event = "UserPromptSubmit".into();
        let resumed = merge_observation(Some(reopened), prompt);
        assert!(resumed.confirmation.is_none());
        store(&connection, &resumed);
        assert!(confirm_session(&connection, &binding, &[], &controlled, &resumed.observed_at).is_err());
        let stopped = merge_observation(Some(resumed), observation(4, 2, "idle"));
        assert!(stopped.confirmation.is_none());
    }

    #[test]
    fn explicit_original_chat_confirmation_waits_for_stop_and_rejects_old_turns() {
        let running = observation(1, 1, "running");
        let mut confirmation = observation(2, 1, "idle");
        confirmation.event = "SessionConfirmed".into();
        confirmation.confirmation = Some(SessionConfirmation { at: confirmation.observed_at.clone(), turn_id: confirmation.turn_id.clone() });
        let pending = merge_observation(Some(running), confirmation.clone());
        assert_eq!(pending.state, "running");
        assert!(confirmed_at(&pending.state, &pending.turn_id, Some(&pending)).is_none());
        let stopped = merge_observation(Some(pending), observation(3, 1, "idle"));
        assert!(confirmed_at(&stopped.state, &stopped.turn_id, Some(&stopped)).is_some());
        let newer = observation(3, 2, "running");
        confirmation.sequence = 4;
        let unchanged = merge_observation(Some(newer), confirmation);
        assert_eq!(unchanged.state, "running");
        assert!(unchanged.confirmation.is_none());
    }

    #[test]
    fn unbound_sessions_keep_provider_identity_and_last_observed_states_without_task_writes() {
        let connection = database();
        let id = uuid::Uuid::new_v4().to_string();
        for provider in ["codex", "claude-code"] {
            let mut event = observation(1, 1, "running");
            event.provider = provider.into();
            event.session_id = id.clone();
            store(&connection, &event);
        }
        for state in ["waiting_input", "waiting_approval", "failed", "idle", "interrupted"] {
            let mut event = observation(1, 1, state);
            event.session_id = state.into();
            event.questions = if state == "waiting_input" { vec!["确认范围？".into()] } else { Vec::new() };
            store(&connection, &event);
        }
        let writes = connection.total_changes();
        let (tasks, sessions) = projection(&connection, &[], &controller("offline", Vec::new())).unwrap();
        assert!(tasks.is_empty());
        assert_eq!(sessions.len(), 7);
        assert_eq!(sessions.iter().filter(|session| session.session_id == id).count(), 2);
        assert_eq!(sessions.iter().find(|session| session.state == "waiting_input").unwrap().questions, vec!["确认范围？"]);
        assert_eq!(connection.total_changes(), writes);
    }

    #[test]
    fn stored_identity_and_invalid_observations_are_revalidated() {
        let connection = database();
        let event = observation(1, 1, "running");
        connection.execute("INSERT INTO ai_runtime_observations VALUES ('claude-code:wrong-session', ?1)", params![serde_json::to_string(&event).unwrap()]).unwrap();
        let mut invalid = event.clone();
        invalid.session_id = "bad;command".into();
        store(&connection, &invalid);
        assert!(load_observations(&connection).unwrap().is_empty());
        assert!(observed_session_cwd(&connection, &AiSession { provider: "claude-code".into(), session_id: "wrong-session".into() }).is_err());
        assert!(session_cwd(&connection, &AiSession { provider: "claude-code".into(), session_id: "bad;command".into() }).is_err());
    }

    #[test]
    fn controller_precedence_is_shared_and_closed_task_owners_do_not_hide_sessions() {
        let connection = database();
        let task_id: String = connection.query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0)).unwrap();
        let mut task = crate::load_task(&connection, &task_id).unwrap().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        task.ai_session = Some(AiSession { provider: "codex".into(), session_id: id.clone() });
        let mut event = observation(1, 1, "running");
        event.provider = "codex".into();
        event.session_id = id.clone();
        event.observed_at = "2026-10-09T10:00:00Z".into();
        event.cwd = Some("/work/clawmate".into());
        store(&connection, &event);
        let own = CodexTaskRuntime { task_id: task.id.clone(), state: "waiting_input".into(), mode: Some("execution".into()), updated_at: "2026-10-09T09:00:00Z".into(), detail: Some("控制器问题".into()), thread_id: Some(id.clone()), turn_id: Some("turn-1".into()), plan: Vec::new() };
        let controlled = controller("connected", vec![own.clone()]);
        let observations = load_observations(&connection).unwrap();
        assert_eq!(runtimes(&[task.clone()], &controlled, &observations)[0].source, "controller");
        let projected = sessions(&controlled, &observations);
        assert_eq!(projected.len(), 1);
        assert_eq!(projected[0].state, "waiting_input");
        assert_eq!(projected[0].cwd.as_deref(), Some("/work/clawmate"));
        let stale = controller("connected", vec![CodexTaskRuntime { state: "running".into(), ..own.clone() }]);
        assert_eq!(runtimes(&[task.clone()], &stale, &observations)[0].source, "hooks");
        assert_eq!(sessions(&stale, &observations)[0].source, "hooks");
        assert_eq!(sessions(&controller("offline", vec![own.clone()]), &observations)[0].source, "hooks");
        let closed = controller("connected", vec![CodexTaskRuntime { state: "idle".into(), updated_at: "2026-10-09T11:00:00Z".into(), ..own.clone() }]);
        assert_eq!(sessions(&closed, &observations)[0].state, "idle");
        task.status = "completed".into();
        task.workflow_state = Some("accepted".into());
        let mut cancelled = task.clone();
        cancelled.id = "cancelled-owner".into();
        cancelled.status = "cancelled".into();
        let writes = connection.total_changes();
        let (task_runtimes, session_runtimes) = projection(&connection, &[task.clone(), cancelled], &controlled).unwrap();
        assert_eq!(task_runtimes.len(), 1);
        assert_eq!(session_runtimes.len(), 1);
        assert_eq!(session_runtimes[0].state, "waiting_input");
        assert_eq!(connection.total_changes(), writes);
        let mut ambiguous = task.clone();
        ambiguous.id = "second-owner".into();
        assert!(runtimes(&[task, ambiguous], &controlled, &observations).iter().all(|runtime| runtime.state == "unknown"));
        let new_id = uuid::Uuid::new_v4().to_string();
        let connected_only = controller("connected", vec![CodexTaskRuntime { thread_id: Some(new_id.clone()), state: "queued".into(), ..own }]);
        assert!(sessions(&connected_only, &observations).iter().any(|session| session.session_id == new_id && session.state == "queued"));
    }

    #[test]
    fn codex_titles_use_only_projected_ids_and_latest_numeric_metadata_database() {
        let home = std::env::temp_dir().join(format!("xinmo-titles-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let mut event = observation(1, 1, "running");
        event.provider = "codex".into();
        event.session_id = id.clone();
        let observations = HashMap::from([(format!("codex:{id}"), event)]);
        let mut projected = sessions(&controller("offline", Vec::new()), &observations);
        enrich_codex_titles(&mut projected, &home);
        assert!(projected[0].title.is_none());
        let old = Connection::open(home.join("state_5.sqlite")).unwrap();
        old.execute_batch("CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT)").unwrap();
        old.execute("INSERT INTO threads VALUES (?1, 'old', '/unused')", params![id]).unwrap();
        let latest = Connection::open(home.join("state_10.sqlite")).unwrap();
        latest.execute_batch("CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT)").unwrap();
        latest.execute("INSERT INTO threads VALUES (?1, ?2, '/unused')", params![id, format!("\u{1}真实标题\n{}", "字".repeat(2200))]).unwrap();
        latest.execute("INSERT INTO threads VALUES ('unobserved-id', '不得发现', '/unused')", []).unwrap();
        enrich_codex_titles(&mut projected, &home);
        assert_eq!(projected.len(), 1);
        let title = projected[0].title.as_ref().unwrap();
        assert!(title.starts_with("真实标题"));
        assert_eq!(title.chars().count(), 1999);
        assert!(title.chars().count() <= 2000);
        assert!(title.chars().all(|character| !character.is_control()));
        let long_url = format!("https://github.com/denvey/{}/pull/324", "project".repeat(20));
        latest.execute("UPDATE threads SET title = ?1 WHERE id = ?2", params![format!("[{long_url}]({long_url}) 评审一下这个 pr"), id]).unwrap();
        enrich_codex_titles(&mut projected, &home);
        assert!(projected[0].title.as_ref().unwrap().ends_with("评审一下这个 pr"));
        latest.execute("UPDATE threads SET title = '  ' WHERE id = ?1", params![id]).unwrap();
        enrich_codex_titles(&mut projected, &home);
        assert!(projected[0].title.is_none());
        latest.execute_batch("BEGIN EXCLUSIVE").unwrap();
        enrich_codex_titles(&mut projected, &home);
        assert!(projected[0].title.is_none());
        latest.execute_batch("ROLLBACK").unwrap();
        let missing_schema = Connection::open(home.join("state_11.sqlite")).unwrap();
        enrich_codex_titles(&mut projected, &home);
        assert!(projected[0].title.is_none());
        drop((old, latest, missing_schema));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn claude_resume_uses_validated_observed_directory_and_never_writes_tasks() {
        let connection = database();
        let directory = std::env::temp_dir().join(format!("xinmo-resume-' $(literal)-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let mut event = observation(1, 1, "waiting_input");
        event.cwd = Some(directory.to_string_lossy().into_owned());
        store(&connection, &event);
        let writes = connection.total_changes();
        let (command, known) = crate::claude_session_command(&connection, event.session_id.clone()).unwrap();
        assert!(known);
        assert_eq!(command, format!("cd {} && claude --resume 'opaque-session'", crate::quote_shell(directory.to_str().unwrap())));
        assert!(command.contains("'\\''"));
        assert!(crate::claude_session_command(&connection, "bad;pwd".into()).is_err());
        assert!(crate::claude_session_command(&connection, "unobserved-session".into()).is_err());
        fs::remove_dir_all(&directory).unwrap();
        assert_eq!(crate::claude_session_command(&connection, event.session_id.clone()).unwrap(), ("claude --resume 'opaque-session'".into(), false));
        event.cwd = None;
        store(&connection, &event);
        let writes_after_observation = connection.total_changes();
        assert!(writes_after_observation > writes);
        assert_eq!(crate::claude_session_command(&connection, event.session_id).unwrap(), ("claude --resume 'opaque-session'".into(), false));
        assert_eq!(connection.total_changes(), writes_after_observation);
    }
}

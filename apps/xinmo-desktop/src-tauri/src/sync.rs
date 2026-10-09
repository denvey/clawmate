use std::collections::{HashMap, HashSet};
use std::time::Duration as StdDuration;

use chrono::{Duration, Local, Utc};
use keyring::Entry;
use reqwest::{Client, StatusCode};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use super::{
    archive_sync_recovery, normalize_capture_interval_minutes, now_iso, remap_task_references,
    setting, write_setting, AppState, DesktopCompanion, DesktopCompanionMessage,
    DesktopGamification, DesktopGamificationAchievement, DesktopSupervisionSchedule,
    DesktopSupervisionScheduleSlot, DesktopSupervisionScheduler, ProductivityDataSources,
    TaskIdAlias,
};

const KEYRING_SERVICE: &str = "ai.xinmo.desktop.gateway";
const TOKEN_SAVED_SETTING: &str = "sync.token_saved";
const TOKEN_PREVIEW_SETTING: &str = "sync.token_preview";
const OBSERVER_PROTOCOL_VERSION: &str = "3";
const MAX_OUTBOX_BATCH: usize = 100;
const SYNC_REQUEST_TIMEOUT_SECONDS: u64 = 60;
const COMPANION_TEST_REQUEST_TIMEOUT_SECONDS: u64 = 120;
const COMPANION_TEST_GATEWAY_METHOD: &str = "xinmo.companion.test";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncConfigView {
    enabled: bool,
    gateway_url: String,
    agent_id: String,
    workspace_id: String,
    device_id: String,
    device_name: String,
    has_token: bool,
    token_preview: Option<String>,
    last_synced_at: Option<String>,
    last_error: Option<String>,
}

#[derive(Clone)]
pub(crate) struct SyncConfig {
    pub(crate) enabled: bool,
    pub(crate) gateway_url: String,
    pub(crate) agent_id: String,
    pub(crate) workspace_id: String,
    pub(crate) device_id: String,
    pub(crate) device_name: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskDraftImprovement {
    title: String,
    description: Option<String>,
    acceptance_criteria: Option<Vec<String>>,
    suggested_steps: Vec<String>,
    reason: Option<String>,
    analyzed_by: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskDraftInput {
    title: String,
    description: Option<String>,
    acceptance_criteria: Option<Vec<String>>,
}

#[derive(Clone)]
struct OutboxEvent {
    event_id: String,
    event_type: String,
    payload: Value,
    created_at: String,
    base_revision: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayProviderRef {
    provider: String,
    #[serde(default)]
    external_id: String,
    external_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayObjective {
    id: String,
    title: String,
    description: Option<String>,
    status: String,
    weight: f64,
    revision: i64,
    updated_at: String,
    provider_ref: Option<GatewayProviderRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayKeyResult {
    id: String,
    objective_id: String,
    title: String,
    status: String,
    progress: f64,
    weight: f64,
    due_at: Option<String>,
    revision: i64,
    updated_at: String,
    provider_ref: Option<GatewayProviderRef>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTask {
    id: String,
    #[serde(default)]
    created_at: Option<String>,
    title: String,
    #[serde(default = "default_work_item_stage")]
    lifecycle_stage: String,
    #[serde(default)]
    captured_text: Option<String>,
    #[serde(default)]
    captured_at: Option<String>,
    #[serde(default)]
    archived_at: Option<String>,
    description: Option<String>,
    status: String,
    #[serde(default = "default_task_priority")]
    priority: i64,
    #[serde(default)]
    tier: Option<String>,
    due_at: Option<String>,
    #[serde(default)]
    planned_start_at: Option<String>,
    #[serde(default)]
    planned_end_at: Option<String>,
    #[serde(default)]
    blocked_by_task_ids: Vec<String>,
    #[serde(default)]
    related_task_ids: Vec<String>,
    #[serde(default)]
    completed_at: Option<String>,
    estimated_pomodoros: Option<i64>,
    #[serde(default)]
    completed_pomodoros: i64,
    objective_id: Option<String>,
    key_result_id: Option<String>,
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    classification: Option<GatewayTaskClassification>,
    #[serde(default)]
    origin: Option<GatewayTaskOrigin>,
    #[serde(default)]
    codex_thread_id: Option<String>,
    #[serde(default)]
    ai_session: Option<crate::AiSession>,
    #[serde(default)]
    codex_project_id: Option<String>,
    #[serde(default)]
    workflow_state: Option<String>,
    #[serde(default)]
    acceptance_criteria: Vec<String>,
    #[serde(default)]
    acceptance_evidence: Vec<String>,
    #[serde(default)]
    review_note: Option<String>,
    #[serde(default)]
    accepted_at: Option<String>,
    #[serde(default)]
    accepted_by: Option<String>,
    #[serde(default)]
    acceptance_source: Option<String>,
    #[serde(default)]
    acceptance_note: Option<String>,
    #[serde(default)]
    acceptance_history: Vec<Value>,
    revision: i64,
    updated_at: String,
    provider_ref: Option<GatewayProviderRef>,
    #[serde(default)]
    linked_provider_refs: Vec<GatewayProviderRef>,
}

fn default_task_priority() -> i64 {
    1
}

fn default_work_item_stage() -> String {
    "task".into()
}

const LOGICAL_DUPLICATE_WINDOW_SECONDS: i64 = 5 * 60;

fn normalized_duplicate_text(value: Option<&str>) -> String {
    value
        .unwrap_or_default()
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn duplicate_text_similarity(left: Option<&str>, right: Option<&str>) -> f64 {
    let left = normalized_duplicate_text(left);
    let right = normalized_duplicate_text(right);
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    if left == right {
        return 1.0;
    }
    if left.contains(&right) || right.contains(&left) {
        return left.chars().count().min(right.chars().count()) as f64
            / left.chars().count().max(right.chars().count()) as f64;
    }
    let bigrams = |value: &str| {
        let characters = value.chars().collect::<Vec<_>>();
        characters
            .windows(2)
            .map(|pair| (pair[0], pair[1]))
            .collect::<HashSet<_>>()
    };
    let left_pairs = bigrams(&left);
    let right_pairs = bigrams(&right);
    if left_pairs.is_empty() || right_pairs.is_empty() {
        return 0.0;
    }
    let intersection = left_pairs.intersection(&right_pairs).count();
    (2 * intersection) as f64 / (left_pairs.len() + right_pairs.len()) as f64
}

fn gateway_task_provider(task: &GatewayTask) -> &str {
    task.provider_ref
        .as_ref()
        .map(|reference| reference.provider.as_str())
        .unwrap_or("gateway")
}

fn gateway_task_timestamp(value: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|timestamp| timestamp.timestamp())
        .unwrap_or_default()
}

fn is_logical_gateway_duplicate(local: &GatewayTask, remote: &GatewayTask) -> bool {
    if local.lifecycle_stage != "task" || remote.lifecycle_stage != "task" {
        return false;
    }
    if gateway_task_provider(local) != "local" || gateway_task_provider(remote) != "feishu" {
        return false;
    }
    if normalized_duplicate_text(Some(&local.title))
        != normalized_duplicate_text(Some(&remote.title))
    {
        return false;
    }
    let local_created = local.created_at.as_deref().unwrap_or(&local.updated_at);
    let remote_created = remote.created_at.as_deref().unwrap_or(&remote.updated_at);
    if (gateway_task_timestamp(local_created) - gateway_task_timestamp(remote_created)).abs()
        > LOGICAL_DUPLICATE_WINDOW_SECONDS
    {
        return false;
    }
    duplicate_text_similarity(local.description.as_deref(), remote.description.as_deref()) >= 0.6
}

fn merge_gateway_task_pair(local: &GatewayTask, remote: &GatewayTask) -> GatewayTask {
    let mut merged = local.clone();
    let remote_is_latest =
        gateway_task_timestamp(&remote.updated_at) > gateway_task_timestamp(&local.updated_at);
    let latest = if remote_is_latest { remote } else { local };
    let accepted = if local.workflow_state.as_deref() == Some("accepted") {
        Some(local)
    } else if remote.workflow_state.as_deref() == Some("accepted") {
        Some(remote)
    } else {
        None
    };
    let completed = if local.status == "completed" {
        Some(local)
    } else if remote.status == "completed" {
        Some(remote)
    } else {
        None
    };
    merged.created_at = match (&local.created_at, &remote.created_at) {
        (Some(local_created), Some(remote_created)) => Some(
            if gateway_task_timestamp(local_created) <= gateway_task_timestamp(remote_created) {
                local_created
            } else {
                remote_created
            }
            .clone(),
        ),
        (Some(created), None) | (None, Some(created)) => Some(created.clone()),
        (None, None) => None,
    };
    merged.updated_at = if remote_is_latest {
        remote.updated_at.clone()
    } else {
        local.updated_at.clone()
    };
    if remote.description.as_ref().map_or(0, |value| value.len())
        > local.description.as_ref().map_or(0, |value| value.len())
    {
        merged.description = remote.description.clone();
    }
    merged.status = if accepted.is_some() || completed.is_some() {
        "completed".into()
    } else {
        latest.status.clone()
    };
    merged.completed_at = accepted
        .and_then(|task| {
            task.completed_at
                .clone()
                .or_else(|| task.accepted_at.clone())
        })
        .or_else(|| completed.and_then(|task| task.completed_at.clone()))
        .or_else(|| latest.completed_at.clone())
        .or_else(|| local.completed_at.clone())
        .or_else(|| remote.completed_at.clone());
    merged.priority = local.priority.max(remote.priority);
    merged.tier = local.tier.clone().or_else(|| remote.tier.clone());
    merged.due_at = local.due_at.clone().or_else(|| remote.due_at.clone());
    merged.planned_start_at = local
        .planned_start_at
        .clone()
        .or_else(|| remote.planned_start_at.clone());
    merged.planned_end_at = local
        .planned_end_at
        .clone()
        .or_else(|| remote.planned_end_at.clone());
    merged.blocked_by_task_ids = local
        .blocked_by_task_ids
        .iter()
        .chain(remote.blocked_by_task_ids.iter())
        .cloned()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    merged.blocked_by_task_ids.sort();
    merged.related_task_ids = local
        .related_task_ids
        .iter()
        .chain(remote.related_task_ids.iter())
        .cloned()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let blocked_task_ids = merged
        .blocked_by_task_ids
        .iter()
        .cloned()
        .collect::<HashSet<_>>();
    merged
        .related_task_ids
        .retain(|task_id| !blocked_task_ids.contains(task_id));
    merged.related_task_ids.sort();
    merged.estimated_pomodoros = local.estimated_pomodoros.or(remote.estimated_pomodoros);
    merged.completed_pomodoros = local.completed_pomodoros.max(remote.completed_pomodoros);
    merged.objective_id = local
        .objective_id
        .clone()
        .or_else(|| remote.objective_id.clone());
    merged.key_result_id = local
        .key_result_id
        .clone()
        .or_else(|| remote.key_result_id.clone());
    merged.project_id = local
        .project_id
        .clone()
        .or_else(|| remote.project_id.clone());
    merged.classification = match (&local.classification, &remote.classification) {
        (Some(local_value), Some(remote_value)) if !local_value.locked && remote_value.locked => {
            Some(remote_value.clone())
        }
        (Some(local_value), Some(remote_value))
            if !local_value.locked
                && !remote_value.locked
                && remote_value.confidence.unwrap_or_default()
                    > local_value.confidence.unwrap_or_default() =>
        {
            Some(remote_value.clone())
        }
        (Some(value), _) => Some(value.clone()),
        (None, Some(value)) => Some(value.clone()),
        (None, None) => None,
    };
    merged.origin = local.origin.clone().or_else(|| remote.origin.clone());
    let binding_source = if local.ai_session.is_some() || local.codex_thread_id.is_some() { local } else { remote };
    merged.ai_session = binding_source.ai_session.clone();
    merged.codex_thread_id = match binding_source.ai_session.as_ref() {
        Some(binding) if binding.provider == "codex" => Some(binding.session_id.clone()),
        Some(_) => None,
        None => binding_source.codex_thread_id.clone(),
    };
    merged.codex_project_id = if merged.ai_session.as_ref().is_some_and(|binding| binding.provider == "claude-code") { None }
        else { binding_source.codex_project_id.clone() };
    merged.workflow_state = if accepted.is_some() {
        Some("accepted".into())
    } else {
        local
            .workflow_state
            .clone()
            .or_else(|| remote.workflow_state.clone())
    };
    if merged.acceptance_criteria.is_empty() {
        merged.acceptance_criteria = remote.acceptance_criteria.clone();
    }
    if merged.acceptance_evidence.is_empty() {
        merged.acceptance_evidence = remote.acceptance_evidence.clone();
    }
    merged.review_note = local
        .review_note
        .clone()
        .or_else(|| remote.review_note.clone());
    merged.accepted_at = accepted
        .and_then(|task| task.accepted_at.clone())
        .or_else(|| local.accepted_at.clone())
        .or_else(|| remote.accepted_at.clone());
    merged.accepted_by = accepted
        .and_then(|task| task.accepted_by.clone())
        .or_else(|| local.accepted_by.clone())
        .or_else(|| remote.accepted_by.clone());
    merged.acceptance_source = accepted
        .and_then(|task| task.acceptance_source.clone())
        .or_else(|| local.acceptance_source.clone())
        .or_else(|| remote.acceptance_source.clone());
    merged.acceptance_note = accepted
        .and_then(|task| task.acceptance_note.clone())
        .or_else(|| local.acceptance_note.clone())
        .or_else(|| remote.acceptance_note.clone());
    for event in &remote.acceptance_history {
        let id = event.get("id").and_then(Value::as_str);
        if id.is_none()
            || !merged
                .acceptance_history
                .iter()
                .any(|existing| existing.get("id").and_then(Value::as_str) == id)
        {
            merged.acceptance_history.push(event.clone());
        }
    }
    if let Some(remote_url) = remote
        .provider_ref
        .as_ref()
        .and_then(|reference| reference.external_url.clone())
    {
        let reference = merged.provider_ref.get_or_insert(GatewayProviderRef {
            provider: "local".into(),
            external_id: local.id.clone(),
            external_url: None,
        });
        reference.external_url = Some(remote_url);
    }
    if let Some(reference) = remote.provider_ref.clone() {
        if !merged.linked_provider_refs.iter().any(|candidate| {
            candidate.provider == reference.provider
                && candidate.external_id == reference.external_id
        }) {
            merged.linked_provider_refs.push(reference);
        }
    }
    merged
}

fn merge_logical_gateway_tasks(tasks: &[GatewayTask]) -> (Vec<GatewayTask>, Vec<TaskIdAlias>) {
    let local_indices = tasks
        .iter()
        .enumerate()
        .filter(|(_, task)| gateway_task_provider(task) == "local")
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    let remote_indices = tasks
        .iter()
        .enumerate()
        .filter(|(_, task)| gateway_task_provider(task) == "feishu")
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    let remote_matches = remote_indices
        .iter()
        .map(|remote_index| {
            (
                *remote_index,
                local_indices
                    .iter()
                    .copied()
                    .filter(|local_index| {
                        is_logical_gateway_duplicate(&tasks[*local_index], &tasks[*remote_index])
                    })
                    .collect::<Vec<_>>(),
            )
        })
        .collect::<Vec<_>>();
    let mut local_match_counts = HashMap::<usize, usize>::new();
    for (_, matches) in &remote_matches {
        for local_index in matches {
            *local_match_counts.entry(*local_index).or_default() += 1;
        }
    }
    let mut local_to_remote = HashMap::<usize, usize>::new();
    let mut remote_to_local = HashMap::<usize, usize>::new();
    for (remote_index, matches) in remote_matches {
        if matches.len() != 1 || local_match_counts.get(&matches[0]) != Some(&1) {
            continue;
        }
        local_to_remote.insert(matches[0], remote_index);
        remote_to_local.insert(remote_index, matches[0]);
    }
    let aliases = remote_to_local
        .iter()
        .map(|(remote_index, local_index)| TaskIdAlias {
            local_id: tasks[*remote_index].id.clone(),
            provider_id: tasks[*local_index].id.clone(),
        })
        .collect::<Vec<_>>();
    let merged = tasks
        .iter()
        .enumerate()
        .filter_map(|(index, task)| {
            if remote_to_local.contains_key(&index) {
                return None;
            }
            Some(match local_to_remote.get(&index) {
                Some(remote_index) => merge_gateway_task_pair(task, &tasks[*remote_index]),
                None => task.clone(),
            })
        })
        .collect();
    (merged, aliases)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTaskClassification {
    status: String,
    confidence: Option<f64>,
    reason: Option<String>,
    #[serde(default)]
    locked: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTaskOrigin {
    #[serde(rename = "type")]
    kind: String,
    agent_id: Option<String>,
    channel: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayProject {
    id: String,
    title: String,
    description: Option<String>,
    status: String,
    primary_key_result_id: String,
    #[serde(default)]
    supporting_key_result_ids: Vec<String>,
    due_at: Option<String>,
    feishu_task_list_id: Option<String>,
    revision: i64,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayDailyCandidate {
    id: String,
    date: String,
    kind: String,
    status: String,
    task_id: Option<String>,
    proposed_title: Option<String>,
    objective_id: Option<String>,
    key_result_id: Option<String>,
    project_id: Option<String>,
    reason: String,
    score: f64,
    estimated_pomodoros: Option<i64>,
    generated_by_agent_id: String,
    revision: i64,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayClassificationJob {
    id: String,
    task_id: String,
    status: String,
    attempts: i64,
    next_attempt_at: Option<String>,
    last_error: Option<String>,
    revision: i64,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
struct RecommendationScore {
    total: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayRecommendation {
    task: GatewayTask,
    score: RecommendationScore,
    reasons: Vec<String>,
    suggested_pomodoros: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTimeEntry {
    id: String,
    task_id: Option<String>,
    description: String,
    project: Option<String>,
    started_at: String,
    stopped_at: Option<String>,
    duration_seconds: Option<i64>,
    provider_ref: Option<GatewayProviderRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayDailyPlan {
    date: String,
    task_ids: Vec<String>,
    note: Option<String>,
    revision: i64,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayDailySummary {
    date: String,
    planned: i64,
    completed: i64,
    completion_rate: f64,
    overdue: i64,
    unfinished: i64,
    tracked_seconds: i64,
    planned_task_ids: Vec<String>,
    completed_task_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayActivitySummary {
    id: String,
    task_id: Option<String>,
    captured_at: String,
    category: String,
    applications: Vec<String>,
    alignment: String,
    confidence: f64,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySupervision {
    enabled: bool,
    capture_interval_minutes: i64,
    snoozed_until: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySupervisionScheduleSlot {
    id: String,
    enabled: bool,
    cron: String,
    job_id: Option<String>,
    status: String,
    next_run_at: Option<String>,
    last_run_at: Option<String>,
    last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GatewaySupervisionScheduleDelivery {
    channel: String,
    to: Option<String>,
    account: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySupervisionScheduler {
    available: bool,
    enabled: Option<bool>,
    next_wake_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySupervisionSchedule {
    revision: i64,
    timezone: String,
    agent_id: String,
    delivery: GatewaySupervisionScheduleDelivery,
    slots: Vec<GatewaySupervisionScheduleSlot>,
    scheduler: GatewaySupervisionScheduler,
    last_applied_at: Option<String>,
    last_refreshed_at: Option<String>,
    last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayGamificationAchievement {
    id: String,
    title: String,
    unlocked_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayGamification {
    affinity: i64,
    level: String,
    current_streak: i64,
    longest_streak: i64,
    #[serde(default)]
    total_completed_tasks: i64,
    #[serde(default)]
    total_focus_seconds: i64,
    #[serde(default)]
    achievements: Vec<GatewayGamificationAchievement>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayCompanionMessage {
    id: String,
    source: String,
    text: String,
    created_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayCompanion {
    stage: String,
    willpower_level: String,
    mode: String,
    mood_line: String,
    message: String,
    #[serde(default)]
    messages: Vec<GatewayCompanionMessage>,
    #[serde(default)]
    selfie_path: Option<String>,
    #[serde(default)]
    overdue_frogs: i64,
    /// Task the companion's line points at. Absent on older plugin versions.
    #[serde(default)]
    anchor_task_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayCompanionChatTestResult {
    generated: bool,
    message: Option<GatewayCompanionMessage>,
    #[serde(default)]
    snapshot: Option<GatewaySnapshot>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayProviderReadError {
    provider: String,
    code: String,
    message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayCollectionCoverage {
    status: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    provider_errors: Vec<GatewayProviderReadError>,
}

impl GatewayCollectionCoverage {
    fn is_complete(&self) -> bool {
        self.status == "complete"
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySnapshotCoverage {
    objectives: GatewayCollectionCoverage,
    key_results: GatewayCollectionCoverage,
    projects: GatewayCollectionCoverage,
    tasks: GatewayCollectionCoverage,
    daily_candidates: GatewayCollectionCoverage,
    classification_jobs: GatewayCollectionCoverage,
    recommendations: GatewayCollectionCoverage,
    current_time_entry: GatewayCollectionCoverage,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewaySnapshot {
    revision: i64,
    workspace_revision: i64,
    device_revision: i64,
    effective_date: String,
    coverage: GatewaySnapshotCoverage,
    #[serde(default)]
    workspace_id: Option<String>,
    #[serde(default)]
    planning_agent_id: Option<String>,
    #[serde(default)]
    data_sources: Option<ProductivityDataSources>,
    #[serde(default)]
    objectives: Vec<GatewayObjective>,
    #[serde(default)]
    key_results: Vec<GatewayKeyResult>,
    #[serde(default)]
    projects: Vec<GatewayProject>,
    tasks: Vec<GatewayTask>,
    #[serde(default)]
    daily_candidates: Vec<GatewayDailyCandidate>,
    #[serde(default)]
    classification_jobs: Vec<GatewayClassificationJob>,
    recommendations: Vec<GatewayRecommendation>,
    current_time_entry: Option<GatewayTimeEntry>,
    #[serde(default)]
    daily_plan: Option<GatewayDailyPlan>,
    #[serde(default)]
    daily_summary: Option<GatewayDailySummary>,
    #[serde(default)]
    activity_summaries: Vec<GatewayActivitySummary>,
    #[serde(default)]
    supervision_schedule: Option<GatewaySupervisionSchedule>,
    #[serde(default)]
    gamification: Option<GatewayGamification>,
    #[serde(default)]
    companion: Option<GatewayCompanion>,
    supervision: GatewaySupervision,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventError {
    code: String,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTaskAlias {
    client_task_id: String,
    task: GatewayTask,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventAcknowledgement {
    event_id: String,
    status: String,
    #[serde(default)]
    client_task_id: Option<String>,
    #[serde(default)]
    task: Option<GatewayTask>,
    #[serde(default)]
    task_aliases: Vec<GatewayTaskAlias>,
    error: Option<EventError>,
}

fn acknowledgement_errors(acknowledgements: &[EventAcknowledgement]) -> Vec<String> {
    acknowledgements
        .iter()
        .filter(|acknowledgement| {
            matches!(acknowledgement.status.as_str(), "conflict" | "rejected")
        })
        .map(|acknowledgement| {
            acknowledgement
                .error
                .as_ref()
                .map(|error| format!("{}: {}", error.code, error.message))
                .unwrap_or_else(|| "同步事件被拒绝".into())
        })
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PushActionsPayload {
    acknowledgements: Vec<EventAcknowledgement>,
    #[serde(default)]
    snapshot: Option<GatewaySnapshot>,
    #[serde(default, rename = "snapshotError")]
    _snapshot_error: Option<EventError>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayHandshake {
    protocol_version: String,
    minimum_desktop_protocol_version: String,
    capabilities: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadActivityPayload {
    acknowledgements: Vec<EventAcknowledgement>,
}

#[derive(Debug, Deserialize)]
struct RpcError {
    code: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    message: String,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    ok: bool,
    payload: Option<Value>,
    error: Option<RpcError>,
}

fn actionable_gateway_error(code: &str, message: &str) -> String {
    match code {
        "XINMO_OBSERVER_PROTOCOL_MISMATCH" =>
            "心魔与 OpenClaw 中的 ClawMate 插件版本不一致，请重新运行 npx @clawmate/clawmate 更新插件后重启 OpenClaw Gateway".into(),
        "XINMO_OPENCLAW_VISION_UNAVAILABLE" =>
            "OpenClaw 暂时不能分析图片：请更新 ClawMate 插件，并在 OpenClaw 中配置可识图模型".into(),
        "XINMO_OPENCLAW_VISION_INVALID_RESPONSE" =>
            "OpenClaw 返回的截图判断格式无效，本次已安全回退为应用摘要".into(),
        "XINMO_OPENCLAW_TEXT_UNAVAILABLE" =>
            "OpenClaw 暂时不能优化任务：请检查规划 Agent 的文本模型配置".into(),
        "XINMO_OPENCLAW_TASK_DRAFT_INVALID_RESPONSE" =>
            "OpenClaw 返回的任务优化格式无效，请重试或直接编辑任务".into(),
        "XINMO_OPENCLAW_TASK_DRAFT_TIMEOUT" =>
            "OpenClaw 任务优化超时，请稍后重试".into(),
        "XINMO_COMPANION_TEST_IN_PROGRESS" =>
            "已有一次随机问候测试正在运行，请稍候再试".into(),
        "XINMO_COMPANION_TEST_DELIVERY_FAILED" =>
            format!("OpenClaw 已生成问候，但没有成功投递：{message}"),
        "XINMO_COMPANION_TEST_NO_MESSAGE" =>
            "OpenClaw Agent 已运行，但没有调用陪伴消息记录工具；请检查 Agent 模型和 ClawMate 工具日志".into(),
        "XINMO_COMPANION_TEST_UNAVAILABLE" =>
            "OpenClaw 中的 ClawMate 插件版本过旧，请重新安装插件并重启 Gateway".into(),
        "XINMO_SCHEDULE_NOT_DEPLOYED" | "XINMO_PRESENCE_DISABLED" =>
            "请先启用随机问候并确认部署，再点击测试".into(),
        "INVALID_REQUEST" if message.contains("Unsupported Xinmo observer method") =>
            "远端 OpenClaw Gateway 仍在运行旧版 ClawMate 插件，不支持随机问候测试；请在 Gateway 所在服务器更新插件并重启 Gateway".into(),
        _ => format!("{code}: {message}"),
    }
}

fn actionable_stored_error(error: String) -> String {
    if error.contains("XINMO_OBSERVER_PROTOCOL_MISMATCH") {
        actionable_gateway_error("XINMO_OBSERVER_PROTOCOL_MISMATCH", &error)
    } else if error.contains("XINMO_OPENCLAW_VISION_UNAVAILABLE") {
        actionable_gateway_error("XINMO_OPENCLAW_VISION_UNAVAILABLE", &error)
    } else {
        error
    }
}

fn gateway_http_error(status: StatusCode, body: Option<RpcResponse>) -> String {
    match status.as_u16() {
        401 => "Gateway 认证失败（401）：请重新保存正确的 Gateway Token".into(),
        403 => "Gateway 拒绝访问（403）：当前 Token 缺少所需权限".into(),
        404 => "Gateway 未找到心魔同步接口（404）：请确认 ClawMate 插件已启用".into(),
        _ => {
            let error = body
                .and_then(|response| response.error)
                .unwrap_or(RpcError {
                    code: Some(status.as_str().into()),
                    kind: None,
                    message: format!("Gateway 请求失败（HTTP {}）", status.as_u16()),
                });
            let code = error
                .code
                .or(error.kind)
                .unwrap_or_else(|| status.as_str().into());
            actionable_gateway_error(&code, &error.message)
        }
    }
}

fn keyring_entry(device_id: &str) -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, device_id)
        .map_err(|error| format!("无法访问系统 Keychain: {error}"))
}

pub(crate) fn read_token(device_id: &str) -> Result<Option<String>, String> {
    match keyring_entry(device_id)?.get_password() {
        Ok(value) if !value.trim().is_empty() => Ok(Some(value)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("无法读取 Gateway 凭据: {error}")),
    }
}

pub(crate) async fn read_token_with_timeout(device_id: String) -> Result<Option<String>, String> {
    match tokio::time::timeout(
        StdDuration::from_secs(8),
        tauri::async_runtime::spawn_blocking(move || read_token(&device_id)),
    )
    .await
    {
        Ok(Ok(result)) => result,
        Ok(Err(error)) => Err(format!("读取 Gateway 凭据失败: {error}")),
        Err(_) => Err(
            "读取 Gateway 凭据超时：请处理 macOS Keychain 授权，或在设置中重新保存 Token".into(),
        ),
    }
}

fn token_preview(value: &str) -> String {
    let characters = value.trim().chars().collect::<Vec<_>>();
    if characters.len() <= 8 {
        return "••••••••".into();
    }
    let prefix = characters.iter().take(4).collect::<String>();
    let suffix = characters
        .iter()
        .skip(characters.len() - 4)
        .collect::<String>();
    format!("{prefix}••••••••{suffix}")
}

fn token_metadata(
    connection: &Connection,
    legacy_token_likely: bool,
) -> Result<(bool, Option<String>), String> {
    let saved = setting(connection, TOKEN_SAVED_SETTING)?;
    let has_token = saved
        .as_deref()
        .map(|value| value == "true")
        .unwrap_or(legacy_token_likely);
    let preview = setting(connection, TOKEN_PREVIEW_SETTING)?
        .filter(|value| !value.trim().is_empty())
        .or_else(|| has_token.then(|| "••••••••".into()));
    Ok((has_token, preview))
}

pub(crate) fn has_saved_token(connection: &Connection) -> Result<bool, String> {
    let config = read_config(connection)?;
    let legacy_token_likely = config.enabled && setting(connection, "sync.device_id")?.is_some();
    token_metadata(connection, legacy_token_likely).map(|(has_token, _)| has_token)
}

fn write_token_metadata(connection: &Connection, token: Option<&str>) -> Result<(), String> {
    write_setting(
        connection,
        TOKEN_SAVED_SETTING,
        if token.is_some() { "true" } else { "false" },
    )?;
    write_setting(
        connection,
        TOKEN_PREVIEW_SETTING,
        token.map(token_preview).as_deref().unwrap_or(""),
    )
}

pub(crate) fn read_config(connection: &Connection) -> Result<SyncConfig, String> {
    Ok(SyncConfig {
        enabled: setting(connection, "sync.enabled")?.as_deref() == Some("true"),
        gateway_url: setting(connection, "sync.gateway_url")?
            .unwrap_or_else(|| "http://127.0.0.1:18789".into()),
        agent_id: setting(connection, "sync.agent_id")?.unwrap_or_else(|| "main".into()),
        workspace_id: setting(connection, "sync.workspace_id")?
            .unwrap_or_else(|| "personal".into()),
        device_id: setting(connection, "sync.device_id")?
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        device_name: setting(connection, "sync.device_name")?.unwrap_or_else(default_device_name),
    })
}

fn default_device_name() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "Xinmo Desktop".into())
}

fn config_view(connection: &Connection) -> Result<SyncConfigView, String> {
    let config = read_config(connection)?;
    let legacy_token_likely = config.enabled && setting(connection, "sync.device_id")?.is_some();
    let (has_token, token_preview) = token_metadata(connection, legacy_token_likely)?;
    Ok(SyncConfigView {
        enabled: config.enabled,
        gateway_url: config.gateway_url,
        agent_id: config.agent_id,
        workspace_id: config.workspace_id,
        device_id: config.device_id.clone(),
        device_name: config.device_name,
        has_token,
        token_preview,
        last_synced_at: setting(connection, "sync.last_synced_at")?,
        last_error: setting(connection, "sync.last_error")?
            .filter(|value| !value.is_empty())
            .map(actionable_stored_error),
    })
}

fn validate_gateway_url(value: &str) -> Result<String, String> {
    let normalized = value.trim().trim_end_matches('/').to_string();
    let url = reqwest::Url::parse(&normalized).map_err(|_| "Gateway URL 无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Gateway URL 必须使用 http 或 https".into());
    }
    Ok(normalized)
}

fn reset_sync_state_for_connection_change(
    connection: &Connection,
    gateway_url: &str,
    agent_id: &str,
) -> Result<bool, String> {
    let previous_gateway_url = setting(connection, "sync.gateway_url")?;
    let previous_agent_id = setting(connection, "sync.agent_id")?;
    let gateway_changed = previous_gateway_url
        .as_deref()
        .is_some_and(|value| value != gateway_url);
    let agent_changed = previous_agent_id
        .as_deref()
        .is_some_and(|value| value != agent_id);
    if !gateway_changed && !agent_changed {
        return Ok(false);
    }
    write_setting(connection, "sync.base_revision", "0")?;
    write_setting(connection, "sync.last_synced_at", "")?;
    write_setting(connection, "sync.last_error", "")?;
    write_setting(connection, "sync.next_retry_at", "")?;
    Ok(true)
}

#[tauri::command]
pub(crate) fn get_sync_config(state: State<'_, AppState>) -> Result<SyncConfigView, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    config_view(&connection)
}

#[tauri::command]
pub(crate) fn save_sync_config(
    enabled: bool,
    gateway_url: String,
    agent_id: String,
    device_name: String,
    token: Option<String>,
    clear_token: bool,
    state: State<'_, AppState>,
) -> Result<SyncConfigView, String> {
    let gateway_url = validate_gateway_url(&gateway_url)?;
    let agent_id = agent_id.trim();
    let device_name = device_name.trim();
    if agent_id.is_empty() || device_name.is_empty() {
        return Err("Agent ID 和设备名称不能为空".into());
    }
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let device_id =
        setting(&connection, "sync.device_id")?.unwrap_or_else(|| Uuid::new_v4().to_string());
    reset_sync_state_for_connection_change(&connection, &gateway_url, agent_id)?;
    write_setting(
        &connection,
        "sync.enabled",
        if enabled { "true" } else { "false" },
    )?;
    write_setting(&connection, "sync.gateway_url", &gateway_url)?;
    write_setting(&connection, "sync.agent_id", agent_id)?;
    write_setting(&connection, "sync.device_id", &device_id)?;
    write_setting(&connection, "sync.device_name", device_name)?;
    if clear_token {
        let _ = keyring_entry(&device_id)?.delete_credential();
        write_token_metadata(&connection, None)?;
    } else if let Some(token) = token.filter(|value| !value.trim().is_empty()) {
        let token = token.trim();
        keyring_entry(&device_id)?
            .set_password(token)
            .map_err(|error| format!("无法保存 Gateway 凭据: {error}"))?;
        write_token_metadata(&connection, Some(token))?;
    }
    config_view(&connection)
}

fn load_outbox(connection: &Connection) -> Result<Vec<OutboxEvent>, String> {
    let mut statement = connection
        .prepare(
            "SELECT event_id, event_type, payload, created_at, base_revision
             FROM outbox WHERE status = 'pending' ORDER BY created_at, event_id LIMIT ?1",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![MAX_OUTBOX_BATCH as i64], |row| {
            let payload: String = row.get(2)?;
            Ok(OutboxEvent {
                event_id: row.get(0)?,
                event_type: row.get(1)?,
                payload: serde_json::from_str(&payload).unwrap_or(Value::Null),
                created_at: row.get(3)?,
                base_revision: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

/// Revision-conflicted creates are safe to replay: they are append-only and
/// provider-idempotent. Use the protocol's baseRevision=0 compatibility path;
/// an older Gateway may advance its workspace revision during device refresh,
/// so copying the previously observed revision can otherwise conflict forever.
fn requeue_retryable_task_create_conflicts(connection: &mut Connection) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'task.create'
                   AND last_error LIKE 'XINMO_REVISION_CONFLICT:%'
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    for (event_id, raw_payload, created_at) in &rows {
        let mut payload = serde_json::from_str::<Value>(raw_payload).unwrap_or(Value::Null);
        let task_id = payload
            .get("taskId")
            .and_then(Value::as_str)
            .map(str::to_string);
        let missing_plan_date = payload.get("addToDate").map_or(true, Value::is_null);
        if missing_plan_date {
            if let Some(task_id) = task_id.as_deref() {
                let capture: Option<(Option<String>, Option<String>, Option<String>, Option<String>, String)> = transaction
                    .query_row(
                        "SELECT origin_channel, origin_created_at, project_id, key_result_id, classification_status
                         FROM tasks WHERE id = ?1",
                        params![task_id],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                if let Some((
                    channel,
                    origin_created_at,
                    project_id,
                    key_result_id,
                    classification_status,
                )) = capture
                {
                    let captured_from_today = channel.as_deref() == Some("today_quick_add")
                        || (channel.as_deref() == Some("quick_add")
                            && project_id.is_none()
                            && key_result_id.is_none()
                            && classification_status == "unclassified");
                    if captured_from_today {
                        if let Some(date) = origin_created_at
                            .as_deref()
                            .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                            .map(|value| value.with_timezone(&Local).format("%Y-%m-%d").to_string())
                        {
                            if let Some(object) = payload.as_object_mut() {
                                object.insert("addToDate".into(), Value::String(date));
                            }
                        }
                    }
                }
            }
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'task.create', ?2, ?3, 0, NULL, ?4, 'pending')",
                params![Uuid::new_v4().to_string(), payload.to_string(), created_at, 0_i64],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        if let Some(task_id) = task_id {
            transaction
                .execute(
                    "UPDATE tasks SET sync_state = 'pending' WHERE id = ?1 AND sync_state = 'conflict'",
                    params![task_id],
                )
                .map_err(|error| error.to_string())?;
        }
    }
    write_setting(&transaction, "sync.last_error", "")?;
    write_setting(&transaction, "sync.next_retry_at", "")?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(rows.len())
}

/// A confirmed delete already carries the task's own expected revision. If it
/// was rejected only because the workspace snapshot moved, replay it through
/// baseRevision=0 and let the preserved resource revision guard decide.
fn requeue_stale_workspace_task_delete_conflicts(
    connection: &mut Connection,
) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'task.delete'
                   AND last_error LIKE 'XINMO_REVISION_CONFLICT: 服务端状态已更新%'
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut requeued = 0;
    for (event_id, raw_payload, created_at) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let valid = payload
            .get("taskId")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
            && payload.get("confirmed").and_then(Value::as_bool) == Some(true);
        if !valid {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'task.delete', ?2, ?3, 0, NULL, ?4, 'pending')",
                params![Uuid::new_v4().to_string(), raw_payload, created_at, 0_i64],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        requeued += 1;
    }
    if requeued > 0 {
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(requeued)
}

/// Older merge-mode Gateways probed Feishu before routing explicit local
/// `task_` IDs, so confirmed local deletes were stranded as task_guid format
/// conflicts. Replay only that exact legacy failure shape. The task's expected
/// revision remains mandatory and is preserved as the resource-level guard.
fn requeue_legacy_local_task_delete_provider_conflicts(
    connection: &mut Connection,
) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'task.delete'
                   AND last_error = ?1
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(
                params!["XINMO_CLI_FAILED: Invalid Param 'task_guid'. Correct format: a valid uuid format."],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                },
            )
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut requeued = 0;
    for (event_id, raw_payload, created_at) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let valid = payload
            .get("taskId")
            .and_then(Value::as_str)
            .is_some_and(|value| value.starts_with("task_") && value.len() > "task_".len())
            && payload
                .get("expectedRevision")
                .and_then(Value::as_i64)
                .is_some_and(|value| value > 0)
            && payload.get("confirmed").and_then(Value::as_bool) == Some(true);
        if !valid {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'task.delete', ?2, ?3, 0, NULL, 0, 'pending')",
                params![Uuid::new_v4().to_string(), raw_payload, created_at],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        requeued += 1;
    }
    if requeued > 0 {
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(requeued)
}

/// Starting a timer is also an explicit user intent. Rebuild legacy payloads
/// with their persisted start time before replaying workspace-only conflicts.
fn requeue_stale_workspace_time_start_conflicts(
    connection: &mut Connection,
) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'time.start'
                   AND last_error LIKE 'XINMO_REVISION_CONFLICT: 服务端状态已更新%'
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut requeued = 0;
    for (event_id, raw_payload, created_at) in rows {
        let mut payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let time_entry_id = payload
            .get("timeEntryId")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .map(str::to_string);
        let Some(time_entry_id) = time_entry_id else {
            continue;
        };
        if payload.get("startedAt").and_then(Value::as_str).is_none() {
            let started_at = transaction
                .query_row(
                    "SELECT started_at FROM time_entries WHERE id = ?1",
                    params![time_entry_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if let (Some(started_at), Some(object)) = (started_at, payload.as_object_mut()) {
                object.insert("startedAt".into(), Value::String(started_at));
            }
        }
        let valid = payload
            .get("description")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
            && payload
                .get("startedAt")
                .and_then(Value::as_str)
                .is_some_and(|value| !value.trim().is_empty());
        if !valid {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'time.start', ?2, ?3, 0, NULL, ?4, 'pending')",
                params![Uuid::new_v4().to_string(), payload.to_string(), created_at, 0_i64],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;

        if let Some(task_id) = payload.get("taskId").and_then(Value::as_str) {
            let task_mutation_conflicts = transaction
                .query_row(
                    "SELECT COUNT(*) FROM outbox
                     WHERE status = 'conflict'
                       AND event_type IN ('task.create', 'task.update', 'task.complete', 'task.reopen', 'task.accept', 'task.record_manual_acceptance', 'task.record_pomodoro', 'task.delete', 'classification.correct')
                       AND json_extract(payload, '$.taskId') = ?1",
                    params![task_id],
                    |row| row.get::<_, i64>(0),
                )
                .map_err(|error| error.to_string())?;
            if task_mutation_conflicts == 0 {
                transaction
                    .execute(
                        "UPDATE tasks SET sync_state = 'synced' WHERE id = ?1 AND sync_state = 'conflict'",
                        params![task_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
        }
        requeued += 1;
    }
    if requeued > 0 {
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(requeued)
}

/// A timer stop is idempotent and represents an explicit user intent. If it
/// lost a workspace revision race, replay it with baseRevision=0 and a new
/// event ID. The operation itself is idempotent.
fn requeue_retryable_time_stop_conflicts(connection: &mut Connection) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'time.stop'
                   AND last_error LIKE 'XINMO_REVISION_CONFLICT:%'
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut requeued = 0;
    for (event_id, raw_payload, created_at) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let valid = payload
            .get("timeEntryId")
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
            && payload
                .get("stoppedAt")
                .and_then(Value::as_str)
                .is_some_and(|value| !value.trim().is_empty());
        if !valid {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'time.stop', ?2, ?3, 0, NULL, ?4, 'pending')",
                params![Uuid::new_v4().to_string(), raw_payload, created_at, 0_i64],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        requeued += 1;
    }
    if requeued > 0 {
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(requeued)
}

/// Candidate acceptance is safe to retry when only the workspace revision
/// moved: candidate IDs and the plan's own expected revision still provide the
/// domain guards, while baseRevision=0 avoids old-Gateway handshake churn.
fn requeue_stale_workspace_candidate_accept_conflicts(
    connection: &mut Connection,
) -> Result<usize, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload, created_at FROM outbox
                 WHERE status = 'conflict' AND event_type = 'daily_candidates.accept'
                   AND last_error LIKE 'XINMO_REVISION_CONFLICT: 服务端状态已更新%'
                 ORDER BY created_at, event_id",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut requeued = 0;
    for (event_id, raw_payload, created_at) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let valid = payload
            .get("candidateIds")
            .and_then(Value::as_array)
            .is_some_and(|ids| !ids.is_empty() && ids.iter().all(Value::is_string))
            && payload
                .get("expectedPlanRevision")
                .and_then(Value::as_i64)
                .is_some();
        if !valid {
            continue;
        }
        transaction
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES (?1, 'daily_candidates.accept', ?2, ?3, 0, NULL, 0, 'pending')",
                params![Uuid::new_v4().to_string(), raw_payload, created_at],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        requeued += 1;
    }
    if requeued > 0 {
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(requeued)
}

/// While a stop is pending or conflicted, the user's stop intent wins over a
/// stale Gateway snapshot so the old timer cannot reappear in the interface.
pub(crate) fn has_time_stop_intent(
    connection: &Connection,
    time_entry_id: &str,
) -> Result<bool, String> {
    let mut statement = connection
        .prepare(
            "SELECT payload FROM outbox
             WHERE event_type = 'time.stop' AND status IN ('pending', 'conflict')",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?;
    for row in rows {
        let payload = serde_json::from_str::<Value>(&row.map_err(|error| error.to_string())?)
            .unwrap_or(Value::Null);
        if payload.get("timeEntryId").and_then(Value::as_str) == Some(time_entry_id) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A task delete is optimistic: the local row disappears before the Gateway
/// acknowledges the outbox event. Keep that intent authoritative while a
/// stale snapshot is in flight so it cannot recreate the deleted task.
fn task_delete_intent_ids(connection: &Connection) -> Result<HashSet<String>, String> {
    let mut statement = connection
        .prepare(
            "SELECT payload FROM outbox
             WHERE event_type = 'task.delete' AND status IN ('pending', 'conflict')",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?;
    let mut task_ids = HashSet::new();
    for row in rows {
        let payload = serde_json::from_str::<Value>(&row.map_err(|error| error.to_string())?)
            .unwrap_or(Value::Null);
        if let Some(task_id) = payload.get("taskId").and_then(Value::as_str) {
            task_ids.insert(task_id.to_string());
        }
    }
    Ok(task_ids)
}

/// Local task actions remain authoritative until their outbox events are
/// acknowledged. A snapshot may have been captured before those actions, so
/// applying its task rows must not overwrite edits or remove new local tasks.
fn task_intent_ids(connection: &Connection) -> Result<HashSet<String>, String> {
    let mut task_ids = {
        let mut statement = connection
            .prepare("SELECT id FROM tasks WHERE sync_state = 'conflict'")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<HashSet<_>, _>>()
            .map_err(|error| error.to_string())?
    };
    let mut statement = connection
        .prepare(
            "SELECT event_type, payload FROM outbox
             WHERE status IN ('pending', 'conflict')
               AND event_type IN (
                 'task.create', 'task.update', 'task.complete', 'task.reopen',
                 'task.accept', 'task.record_manual_acceptance',
                 'task.record_pomodoro',
                 'task.delete', 'classification.correct', 'daily_candidates.accept'
               )",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (event_type, payload) = row.map_err(|error| error.to_string())?;
        let payload = serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null);
        if event_type == "daily_candidates.accept" {
            if let Some(candidate_ids) = payload.get("candidateIds").and_then(Value::as_array) {
                task_ids.extend(
                    candidate_ids
                        .iter()
                        .filter_map(Value::as_str)
                        .map(|candidate_id| format!("candidate-task-{candidate_id}")),
                );
            }
        } else if let Some(task_id) = payload.get("taskId").and_then(Value::as_str) {
            task_ids.insert(task_id.to_string());
        }
    }
    Ok(task_ids)
}

fn resource_intent_ids(
    connection: &Connection,
    event_fields: &[(&str, &str)],
) -> Result<HashSet<String>, String> {
    let mut statement = connection
        .prepare("SELECT event_type, payload FROM outbox WHERE status IN ('pending', 'conflict')")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?;
    let fields = event_fields.iter().copied().collect::<HashMap<_, _>>();
    let mut ids = HashSet::new();
    for row in rows {
        let (event_type, payload) = row.map_err(|error| error.to_string())?;
        let Some(field) = fields.get(event_type.as_str()) else {
            continue;
        };
        let payload = serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null);
        if let Some(id) = payload.get(*field).and_then(Value::as_str) {
            ids.insert(id.to_string());
        }
    }
    Ok(ids)
}

/// A saved daily plan is the user's latest explicit selection. Until its
/// outbox event is acknowledged, a stale Gateway snapshot must not replace it
/// and make newly selected tasks disappear from Today.
fn daily_plan_intent_dates(connection: &Connection) -> Result<HashSet<String>, String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_type, payload FROM outbox
                 WHERE event_type IN ('daily_plan.update', 'daily_candidates.accept')
                   AND status IN ('pending', 'conflict')",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    let mut dates = HashSet::new();
    for (event_type, raw_payload) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        if let Some(date) = payload.get("date").and_then(Value::as_str) {
            dates.insert(date.to_string());
            continue;
        }
        // Protocol-v1 candidate events did not include the date. Recover it
        // from the local candidate rows so an old pending acceptance still
        // protects the optimistic Today plan from a stale Gateway snapshot.
        if event_type == "daily_candidates.accept" {
            for candidate_id in payload
                .get("candidateIds")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                let date = connection
                    .query_row(
                        "SELECT date FROM daily_candidates WHERE id = ?1",
                        params![candidate_id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                if let Some(date) = date {
                    dates.insert(date);
                }
            }
        }
    }
    Ok(dates)
}

fn device_payload(config: &SyncConfig) -> Value {
    let platform = match std::env::consts::OS {
        "macos" => "macos",
        "windows" => "windows",
        _ => "linux",
    };
    json!({
        "deviceId": config.device_id,
        "name": config.device_name,
        "platform": platform,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "protocolVersion": OBSERVER_PROTOCOL_VERSION,
        "timezone": local_timezone(),
    })
}

fn local_timezone() -> String {
    if let Ok(value) = std::env::var("TZ") {
        let value = value.trim().trim_start_matches(':');
        if !value.is_empty() && !value.starts_with('/') {
            return value.to_string();
        }
    }
    #[cfg(unix)]
    if let Ok(path) = std::fs::read_link("/etc/localtime") {
        let value = path.to_string_lossy();
        if let Some((_, zone)) = value.split_once("zoneinfo/") {
            if !zone.trim().is_empty() {
                return zone.to_string();
            }
        }
    }
    "UTC".into()
}

fn action_event(event: &OutboxEvent, device_id: &str) -> Option<Value> {
    if event.event_type == "activity.summary" {
        return None;
    }
    let mut action = match event.payload.clone() {
        Value::Object(object) => object,
        _ => Map::new(),
    };
    match event.event_type.as_str() {
        "task.create" => {
            let task_id = action
                .remove("taskId")
                .unwrap_or(Value::String(event.event_id.clone()));
            action.insert("clientTaskId".into(), task_id);
        }
        "task.update"
        | "task.complete"
        | "task.reopen"
        | "task.accept"
        | "task.record_manual_acceptance"
        | "task.record_pomodoro"
        | "task.delete"
        | "daily_plan.update"
        | "time.start"
        | "time.stop"
        | "supervision.update"
        | "supervision.snooze"
        | "supervision_schedule.apply"
        | "supervision_schedule.refresh"
        | "supervision_schedule.run"
        | "recommendation.dismiss"
        | "project.create"
        | "project.update"
        | "project.delete"
        | "classification.correct"
        | "daily_candidates.accept"
        | "daily_candidates.dismiss"
        | "daily_candidates.refresh" => {}
        "data_sources.update"
        | "objective.create"
        | "key_result.create"
        | "objective.delete"
        | "key_result.delete" => {}
        _ => return None,
    }
    action.insert("type".into(), Value::String(event.event_type.clone()));
    Some(json!({
        "eventId": event.event_id,
        "deviceId": device_id,
        "baseRevision": event.base_revision,
        "createdAt": event.created_at,
        "action": action,
    }))
}

fn activity_event(event: &OutboxEvent, device_id: &str) -> Option<Value> {
    if event.event_type != "activity.summary" {
        return None;
    }
    let payload = event.payload.as_object()?;
    let activity_id = payload
        .get("activityId")
        .and_then(Value::as_str)
        .unwrap_or(&event.event_id);
    let captured_at = payload
        .get("capturedAt")
        .and_then(Value::as_str)
        .unwrap_or(&event.created_at);
    let applications = payload.get("applications").cloned().unwrap_or_else(|| {
        payload
            .get("application")
            .cloned()
            .map(|item| json!([item]))
            .unwrap_or_else(|| json!([]))
    });
    Some(json!({
        "eventId": event.event_id,
        "deviceId": device_id,
        "baseRevision": event.base_revision,
        "createdAt": event.created_at,
        "activity": {
            "id": activity_id,
            "revision": 1,
            "createdAt": event.created_at,
            "updatedAt": event.created_at,
            "taskId": payload.get("taskId").cloned().unwrap_or(Value::Null),
            "timeEntryId": payload.get("timeEntryId").cloned().unwrap_or(Value::Null),
            "capturedAt": captured_at,
            "category": payload.get("category").cloned().unwrap_or_else(|| Value::String("unknown".into())),
            "applications": applications,
            "alignment": payload.get("alignment").cloned().unwrap_or_else(|| Value::String("uncertain".into())),
            "confidence": payload.get("confidence").cloned().unwrap_or_else(|| json!(0.55)),
            "note": payload.get("note").cloned().unwrap_or(Value::Null),
        }
    }))
}

fn supervision_schedule_definition_matches(
    local: &DesktopSupervisionSchedule,
    remote: &GatewaySupervisionSchedule,
) -> bool {
    local.timezone == remote.timezone
        && local.agent_id == remote.agent_id
        && local.channel == remote.delivery.channel
        && local.to == remote.delivery.to
        && local.account == remote.delivery.account
        && local.slots.len() == remote.slots.len()
        && local.slots.iter().all(|local_slot| {
            remote.slots.iter().any(|remote_slot| {
                local_slot.id == remote_slot.id
                    && local_slot.enabled == remote_slot.enabled
                    && local_slot.cron == remote_slot.cron
            })
        })
}

fn resolve_applied_supervision_schedule_conflict(
    connection: &Connection,
    remote: &GatewaySupervisionSchedule,
) -> Result<bool, String> {
    let local_payload = connection
        .query_row(
            "SELECT payload FROM supervision_schedules
             WHERE id = 'default' AND sync_state = 'conflict'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let has_revision_conflict = connection
        .query_row(
            "SELECT 1 FROM outbox
             WHERE event_type = 'supervision_schedule.apply' AND status = 'conflict'
               AND last_error LIKE 'XINMO_REVISION_CONFLICT:%'
             LIMIT 1",
            [],
            |_| Ok(()),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .is_some();
    let matches_remote = local_payload
        .as_deref()
        .and_then(|payload| serde_json::from_str::<DesktopSupervisionSchedule>(payload).ok())
        .is_some_and(|local| supervision_schedule_definition_matches(&local, remote));
    if !has_revision_conflict || !matches_remote {
        return Ok(false);
    }
    connection
        .execute(
            "DELETE FROM outbox
             WHERE event_type = 'supervision_schedule.apply' AND status = 'conflict'
               AND last_error LIKE 'XINMO_REVISION_CONFLICT:%'",
            [],
        )
        .map_err(|error| error.to_string())?;
    Ok(true)
}

pub(crate) async fn rpc(
    client: &Client,
    config: &SyncConfig,
    token: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let url = format!("{}/api/v1/xinmo/rpc", config.gateway_url);
    let mut request = client
        .post(url)
        .header("Content-Type", "application/json")
        .json(&json!({ "id": Uuid::new_v4(), "method": method, "params": params }));
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "连接 OpenClaw Gateway 超时：请检查网络、Gateway 地址和代理设置".into()
        } else if error.is_connect() {
            "无法连接 OpenClaw Gateway：请检查地址、网络和 macOS“本地网络”权限".into()
        } else {
            format!("无法连接 OpenClaw Gateway: {error}")
        }
    })?;
    let status = response.status();
    let response_text = response
        .text()
        .await
        .map_err(|error| format!("无法读取 Gateway 响应: {error}"))?;
    let body = serde_json::from_str::<RpcResponse>(&response_text).ok();
    if !status.is_success() {
        return Err(gateway_http_error(status, body));
    }
    let body = body.ok_or_else(|| {
        format!(
            "Gateway 成功响应格式无效（HTTP {}）：请检查 Gateway 与桌面端版本",
            status.as_u16()
        )
    })?;
    if !body.ok {
        let error = body.error.unwrap_or(RpcError {
            code: Some(status.as_str().into()),
            kind: None,
            message: "Gateway request failed".into(),
        });
        let code = error
            .code
            .or(error.kind)
            .unwrap_or_else(|| status.as_str().into());
        return Err(actionable_gateway_error(&code, &error.message));
    }
    body.payload
        .ok_or_else(|| "Gateway 响应缺少 payload".into())
}

fn normalize_task_draft_improvement(
    mut improvement: TaskDraftImprovement,
) -> Result<TaskDraftImprovement, String> {
    improvement.title = improvement.title.trim().chars().take(200).collect();
    if improvement.title.is_empty() {
        return Err("OpenClaw 返回的任务标题为空，请重试".into());
    }
    improvement.description = improvement
        .description
        .map(|description| description.trim().chars().take(2_000).collect::<String>())
        .filter(|description| !description.is_empty());
    if improvement.description.is_none() {
        return Err("OpenClaw 返回的任务说明为空，请重试".into());
    }
    improvement.acceptance_criteria = improvement.acceptance_criteria.map(|criteria| {
        let mut seen = HashSet::new();
        criteria
            .into_iter()
            .map(|criterion| criterion.trim().chars().take(300).collect::<String>())
            .filter(|criterion| !criterion.is_empty() && seen.insert(criterion.clone()))
            .take(8)
            .collect()
    });
    if improvement
        .acceptance_criteria
        .as_ref()
        .is_none_or(Vec::is_empty)
    {
        return Err("OpenClaw 未返回验收标准，请重试".into());
    }
    let mut seen = HashSet::new();
    improvement.suggested_steps = improvement
        .suggested_steps
        .into_iter()
        .map(|step| step.trim().chars().take(200).collect::<String>())
        .filter(|step| !step.is_empty() && seen.insert(step.clone()))
        .take(5)
        .collect();
    improvement.reason = improvement
        .reason
        .map(|reason| reason.trim().chars().take(300).collect::<String>())
        .filter(|reason| !reason.is_empty());
    improvement.analyzed_by = "openclaw".into();
    Ok(improvement)
}

#[tauri::command]
pub(crate) async fn improve_task_draft(
    draft: TaskDraftInput,
    state: State<'_, AppState>,
) -> Result<TaskDraftImprovement, String> {
    let title = draft.title.trim().chars().take(500).collect::<String>();
    if title.is_empty() {
        return Err("请先输入任务，再使用 AI 完善".into());
    }
    let description = draft
        .description
        .map(|description| description.trim().chars().take(5_000).collect::<String>())
        .filter(|description| !description.is_empty());
    let mut seen = HashSet::new();
    let acceptance_criteria = draft
        .acceptance_criteria
        .unwrap_or_default()
        .into_iter()
        .map(|criterion| criterion.trim().chars().take(500).collect::<String>())
        .filter(|criterion| !criterion.is_empty() && seen.insert(criterion.clone()))
        .take(20)
        .collect::<Vec<_>>();
    let config = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let config = read_config(&connection)?;
        if !config.enabled {
            return Err("请先在设置中启用 OpenClaw 同步，再使用 AI 完善".into());
        }
        config
    };
    let token = read_token_with_timeout(config.device_id.clone())
        .await?
        .ok_or_else(|| "请先在设置中保存 Gateway Token，再使用 AI 完善".to_string())?;
    let client = Client::builder()
        .no_proxy()
        .timeout(StdDuration::from_secs(35))
        .build()
        .map_err(|error| error.to_string())?;
    let payload = rpc(
        &client,
        &config,
        Some(&token),
        "xinmo.observer.improveTaskDraft",
        json!({
            "agentId": config.agent_id,
            "workspaceId": config.workspace_id,
            "device": device_payload(&config),
            "title": title,
            "description": description,
            "acceptanceCriteria": acceptance_criteria,
        }),
    )
    .await?;
    let improvement = serde_json::from_value::<TaskDraftImprovement>(payload)
        .map_err(|error| format!("OpenClaw 任务优化响应无效: {error}"))?;
    normalize_task_draft_improvement(improvement)
}

fn apply_acknowledgements(
    connection: &mut Connection,
    acknowledgements: &[EventAcknowledgement],
) -> Result<Vec<TaskIdAlias>, String> {
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let mut aliases = Vec::new();
    for acknowledgement in acknowledgements {
        match acknowledgement.status.as_str() {
            "applied" | "duplicate" => {
                if let (Some(local_id), Some(task)) = (
                    acknowledgement.client_task_id.as_deref(),
                    acknowledgement.task.as_ref(),
                ) {
                    if local_id != task.id {
                        remap_task_references(&transaction, local_id, &task.id)?;
                        aliases.push(TaskIdAlias {
                            local_id: local_id.to_string(),
                            provider_id: task.id.clone(),
                        });
                    }
                }
                for alias in &acknowledgement.task_aliases {
                    if alias.client_task_id != alias.task.id {
                        remap_task_references(&transaction, &alias.client_task_id, &alias.task.id)?;
                        aliases.push(TaskIdAlias {
                            local_id: alias.client_task_id.clone(),
                            provider_id: alias.task.id.clone(),
                        });
                    }
                }
                transaction
                    .execute(
                        "DELETE FROM outbox WHERE event_id = ?1",
                        params![acknowledgement.event_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
            "conflict" | "rejected" => {
                let message = acknowledgement
                    .error
                    .as_ref()
                    .map(|error| format!("{}: {}", error.code, error.message))
                    .unwrap_or_else(|| "同步事件被拒绝".into());
                let event: Option<(String, String)> = transaction
                    .query_row(
                        "SELECT event_type, payload FROM outbox WHERE event_id = ?1",
                        params![acknowledgement.event_id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                transaction.execute(
                    "UPDATE outbox SET status = 'conflict', last_error = ?1 WHERE event_id = ?2",
                    params![message, acknowledgement.event_id],
                ).map_err(|error| error.to_string())?;
                if let Some((event_type, payload)) = event {
                    let payload = serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null);
                    let mutates_task =
                        event_type.starts_with("task.") || event_type == "classification.correct";
                    if mutates_task {
                        if let Some(task_id) = payload.get("taskId").and_then(Value::as_str) {
                            transaction
                                .execute(
                                    "UPDATE tasks SET sync_state = 'conflict' WHERE id = ?1",
                                    params![task_id],
                                )
                                .map_err(|error| error.to_string())?;
                        }
                    } else if event_type == "daily_plan.update" {
                        if let Some(date) = payload.get("date").and_then(Value::as_str) {
                            transaction
                                .execute(
                                    "UPDATE daily_plans SET sync_state = 'conflict' WHERE date = ?1",
                                    params![date],
                                )
                                .map_err(|error| error.to_string())?;
                        }
                    } else if event_type.starts_with("supervision_schedule.") {
                        transaction
                            .execute(
                                "UPDATE supervision_schedules SET sync_state = 'conflict' WHERE id = 'default'",
                                [],
                            )
                            .map_err(|error| error.to_string())?;
                    }
                }
            }
            _ => {}
        }
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(aliases)
}

fn reconcile_active_focus_task_aliases(
    connection: &Connection,
    snapshot: &GatewaySnapshot,
) -> Result<Vec<TaskIdAlias>, String> {
    let active = connection
        .query_row(
            "SELECT task_id, task_title FROM focus_sessions
             WHERE ended_at IS NULL AND status IN ('running', 'paused') LIMIT 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((local_id, title)) = active else {
        return Ok(Vec::new());
    };
    if snapshot.tasks.iter().any(|task| task.id == local_id) {
        return Ok(Vec::new());
    }
    let candidates = snapshot
        .tasks
        .iter()
        .filter(|task| {
            task.title == title && task.status != "completed" && task.status != "cancelled"
        })
        .collect::<Vec<_>>();
    if candidates.len() != 1 {
        return Ok(Vec::new());
    }
    let provider_id = candidates[0].id.clone();
    remap_task_references(connection, &local_id, &provider_id)?;
    Ok(vec![TaskIdAlias {
        local_id,
        provider_id,
    }])
}

fn desktop_companion_from_gateway(companion: &GatewayCompanion) -> DesktopCompanion {
    DesktopCompanion {
        stage: companion.stage.clone(),
        willpower_level: companion.willpower_level.clone(),
        mode: companion.mode.clone(),
        mood_line: companion.mood_line.clone(),
        message: companion.message.clone(),
        messages: companion
            .messages
            .iter()
            .map(|message| DesktopCompanionMessage {
                id: message.id.clone(),
                source: message.source.clone(),
                text: message.text.clone(),
                created_at: message.created_at.clone(),
            })
            .collect(),
        selfie_path: companion.selfie_path.clone(),
        overdue_frogs: companion.overdue_frogs,
        anchor_task_id: companion.anchor_task_id.clone(),
    }
}

fn persist_companion_snapshot(
    connection: &Connection,
    companion: &GatewayCompanion,
) -> Result<(), String> {
    let payload = serde_json::to_string(&desktop_companion_from_gateway(companion))
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT INTO companion_state (id, payload, updated_at)
             VALUES ('default', ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
            params![payload, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn apply_snapshot(
    connection: &mut Connection,
    snapshot: &GatewaySnapshot,
) -> Result<Vec<TaskIdAlias>, String> {
    if snapshot.workspace_revision != snapshot.revision {
        return Err("Gateway 快照 revision 字段不一致，已拒绝覆盖本地缓存".into());
    }
    let current_revision = setting(connection, "sync.base_revision")?
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or_default();
    if snapshot.revision < current_revision {
        return Ok(Vec::new());
    }
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    // Resolve legacy candidate IDs before the authoritative snapshot refreshes
    // the candidate table; otherwise an older payload without `date` could
    // lose the only local evidence needed to protect its optimistic plan.
    let local_plan_intents = daily_plan_intent_dates(&transaction)?;
    let (logical_tasks, logical_aliases) = merge_logical_gateway_tasks(&snapshot.tasks);

    if let Some(data_sources) = &snapshot.data_sources {
        write_setting(
            &transaction,
            "data_sources.revision",
            &data_sources.revision.to_string(),
        )?;
        write_setting(
            &transaction,
            "data_sources.updated_at",
            &data_sources.updated_at,
        )?;
        write_setting(
            &transaction,
            "data_sources.okr_mode",
            &data_sources.okr_mode,
        )?;
        write_setting(
            &transaction,
            "data_sources.task_mode",
            &data_sources.task_mode,
        )?;
        write_setting(
            &transaction,
            "data_sources.task_scope",
            &data_sources.task_scope,
        )?;
    }

    let objective_intents = resource_intent_ids(
        &transaction,
        &[
            ("objective.create", "clientObjectiveId"),
            ("objective.delete", "objectiveId"),
        ],
    )?;
    let key_result_intents = resource_intent_ids(
        &transaction,
        &[
            ("key_result.create", "clientKeyResultId"),
            ("key_result.delete", "keyResultId"),
        ],
    )?;
    let project_intents = resource_intent_ids(
        &transaction,
        &[
            ("project.create", "clientProjectId"),
            ("project.update", "projectId"),
            ("project.delete", "projectId"),
        ],
    )?;
    let mut objective_ids = HashSet::new();
    for objective in &snapshot.objectives {
        objective_ids.insert(objective.id.clone());
        if objective_intents.contains(&objective.id) {
            continue;
        }
        let provider = objective
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        transaction.execute(
            "INSERT INTO objectives (id, title, description, status, weight, provider, external_url, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
               status = excluded.status, weight = excluded.weight, provider = excluded.provider,
               external_url = excluded.external_url, revision = excluded.revision, updated_at = excluded.updated_at
             WHERE excluded.revision >= objectives.revision",
            params![objective.id, objective.title, objective.description, objective.status,
                objective.weight, provider, objective.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), objective.revision, objective.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    if snapshot.coverage.objectives.is_complete() {
        let local_ids = {
            let mut statement = transaction
                .prepare("SELECT id FROM objectives")
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            rows
        };
        for id in local_ids
            .into_iter()
            .filter(|id| !objective_ids.contains(id) && !objective_intents.contains(id))
        {
            transaction
                .execute("DELETE FROM objectives WHERE id = ?1", params![id])
                .map_err(|error| error.to_string())?;
        }
    }

    let mut key_result_ids = HashSet::new();
    for key_result in &snapshot.key_results {
        key_result_ids.insert(key_result.id.clone());
        if key_result_intents.contains(&key_result.id) {
            continue;
        }
        let provider = key_result
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        transaction.execute(
            "INSERT INTO key_results (id, objective_id, title, status, progress, weight, due_at, provider, external_url, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET objective_id = excluded.objective_id, title = excluded.title,
               status = excluded.status, progress = excluded.progress, weight = excluded.weight,
               due_at = excluded.due_at, provider = excluded.provider, external_url = excluded.external_url,
               revision = excluded.revision, updated_at = excluded.updated_at
             WHERE excluded.revision >= key_results.revision",
            params![key_result.id, key_result.objective_id, key_result.title, key_result.status,
                key_result.progress, key_result.weight, key_result.due_at, provider,
                key_result.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), key_result.revision, key_result.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    if snapshot.coverage.key_results.is_complete() {
        let local_ids = {
            let mut statement = transaction
                .prepare("SELECT id FROM key_results")
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            rows
        };
        for id in local_ids
            .into_iter()
            .filter(|id| !key_result_ids.contains(id) && !key_result_intents.contains(id))
        {
            transaction
                .execute("DELETE FROM key_results WHERE id = ?1", params![id])
                .map_err(|error| error.to_string())?;
        }
    }

    let mut project_ids = HashSet::new();
    for project in &snapshot.projects {
        project_ids.insert(project.id.clone());
        if project_intents.contains(&project.id) {
            continue;
        }
        transaction.execute(
            "INSERT INTO projects (id, title, description, status, primary_key_result_id, supporting_key_result_ids, due_at, feishu_task_list_id, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'synced')
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
               status = excluded.status, primary_key_result_id = excluded.primary_key_result_id,
               supporting_key_result_ids = excluded.supporting_key_result_ids, due_at = excluded.due_at,
               feishu_task_list_id = excluded.feishu_task_list_id, revision = excluded.revision,
               updated_at = excluded.updated_at, sync_state = 'synced'
             WHERE excluded.revision >= projects.revision AND projects.sync_state = 'synced'",
            params![project.id, project.title, project.description, project.status, project.primary_key_result_id,
                serde_json::to_string(&project.supporting_key_result_ids).unwrap_or_else(|_| "[]".into()),
                project.due_at, project.feishu_task_list_id, project.revision, project.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    if snapshot.coverage.projects.is_complete() {
        let local_ids = {
            let mut statement = transaction
                .prepare("SELECT id FROM projects")
                .map_err(|error| error.to_string())?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|error| error.to_string())?;
            rows
        };
        for id in local_ids
            .into_iter()
            .filter(|id| !project_ids.contains(id) && !project_intents.contains(id))
        {
            transaction
                .execute("DELETE FROM projects WHERE id = ?1", params![id])
                .map_err(|error| error.to_string())?;
        }
    }

    let mut aliases = reconcile_active_focus_task_aliases(&transaction, snapshot)?;

    let mut hidden_task_ids = {
        let mut statement = transaction
            .prepare("SELECT task_id FROM hidden_tasks")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<HashSet<_>, _>>()
            .map_err(|error| error.to_string())?
    };
    let delete_intent_ids = task_delete_intent_ids(&transaction)?;
    for task_id in &delete_intent_ids {
        transaction
            .execute(
                "DELETE FROM recommendations WHERE task_id = ?1",
                params![task_id],
            )
            .map_err(|error| error.to_string())?;
        transaction
            .execute("DELETE FROM tasks WHERE id = ?1", params![task_id])
            .map_err(|error| error.to_string())?;
    }
    hidden_task_ids.extend(delete_intent_ids);
    // Pending/conflicted outbox intents are protected below. A pending flag alone
    // can remain after acknowledgement; it must not block newer server snapshots.
    let task_intent_ids = task_intent_ids(&transaction)?;
    let mut server_ids = HashSet::new();
    for task in &logical_tasks {
        if hidden_task_ids.contains(&task.id) || task_intent_ids.contains(&task.id) {
            continue;
        }
        server_ids.insert(task.id.clone());
        let provider = task
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        let linked_provider = task
            .linked_provider_refs
            .iter()
            .find(|reference| reference.provider == "feishu")
            .map(|reference| reference.provider.as_str());
        if let Some(binding) = &task.ai_session { binding.validate()?; }
        let codex_thread_id = task.ai_session.as_ref().map(|binding| if binding.provider == "codex" { Some(binding.session_id.clone()) } else { None }).unwrap_or_else(|| task.codex_thread_id.clone());
        if task.ai_session.is_some() && task.codex_thread_id.is_some() && codex_thread_id != task.codex_thread_id { return Err("AI 会话与旧 Codex 标识不一致".into()); }
        let codex_project_id = if task.ai_session.as_ref().is_some_and(|binding| binding.provider == "claude-code") { None } else { task.codex_project_id.clone() };
        let tier = task
            .tier
            .as_deref()
            .unwrap_or(if task.key_result_id.is_some() {
                "frog"
            } else {
                "side"
            });
        transaction.execute(
            "INSERT INTO tasks (id, title, lifecycle_stage, captured_text, captured_at, archived_at, description, status, priority, tier, due_at, planned_start_at, planned_end_at, blocked_by_task_ids, related_task_ids, completed_at, estimated_pomodoros, completed_pomodoros, objective_id, key_result_id, project_id, classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_agent_id, origin_channel, origin_created_at, codex_thread_id, codex_project_id, workflow_state, acceptance_criteria, acceptance_evidence, review_note, accepted_at, accepted_by, acceptance_source, acceptance_note, acceptance_history, provider, external_url, linked_provider, revision, updated_at, ai_session, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41, ?42, ?43, ?44, ?45, ?46, 'synced')
             ON CONFLICT(id) DO UPDATE SET title = excluded.title,
               lifecycle_stage = excluded.lifecycle_stage,
               captured_text = excluded.captured_text,
               captured_at = excluded.captured_at,
               archived_at = excluded.archived_at,
               description = excluded.description,
               status = excluded.status, priority = excluded.priority, tier = excluded.tier,
               due_at = excluded.due_at, planned_start_at = excluded.planned_start_at,
               planned_end_at = excluded.planned_end_at,
               blocked_by_task_ids = excluded.blocked_by_task_ids,
               related_task_ids = excluded.related_task_ids,
               completed_at = excluded.completed_at,
               estimated_pomodoros = excluded.estimated_pomodoros,
               completed_pomodoros = excluded.completed_pomodoros, objective_id = excluded.objective_id,
               key_result_id = excluded.key_result_id, project_id = excluded.project_id,
               classification_status = excluded.classification_status,
               classification_confidence = excluded.classification_confidence,
               classification_reason = excluded.classification_reason,
               classification_locked = excluded.classification_locked,
               origin_type = excluded.origin_type, origin_agent_id = excluded.origin_agent_id,
               origin_channel = excluded.origin_channel, origin_created_at = excluded.origin_created_at,
               ai_session = excluded.ai_session,
               codex_thread_id = excluded.codex_thread_id,
               codex_project_id = CASE
                 WHEN excluded.codex_thread_id IS NOT NULL AND tasks.codex_thread_id IS NOT NULL AND tasks.codex_project_id IS NOT NULL
                   THEN tasks.codex_project_id
                 ELSE excluded.codex_project_id
               END,
               workflow_state = excluded.workflow_state,
               acceptance_criteria = excluded.acceptance_criteria,
               acceptance_evidence = excluded.acceptance_evidence, review_note = excluded.review_note,
               accepted_at = excluded.accepted_at, accepted_by = excluded.accepted_by,
               acceptance_source = excluded.acceptance_source, acceptance_note = excluded.acceptance_note,
               acceptance_history = excluded.acceptance_history,
               provider = excluded.provider,
               external_url = excluded.external_url,
               linked_provider = excluded.linked_provider,
               revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'synced'
             WHERE excluded.revision >= tasks.revision AND tasks.sync_state IN ('synced', 'pending')",
            params![task.id, task.title, task.lifecycle_stage, task.captured_text, task.captured_at,
                task.archived_at, task.description, task.status, task.priority, tier, task.due_at,
                task.planned_start_at, task.planned_end_at,
                serde_json::to_string(&task.blocked_by_task_ids).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&task.related_task_ids).unwrap_or_else(|_| "[]".into()),
                task.completed_at, task.estimated_pomodoros, task.completed_pomodoros, task.objective_id,
                task.key_result_id, task.project_id,
                task.classification.as_ref().map(|item| item.status.as_str()).unwrap_or(if task.key_result_id.is_some() { "classified" } else { "unclassified" }),
                task.classification.as_ref().and_then(|item| item.confidence),
                task.classification.as_ref().and_then(|item| item.reason.as_deref()),
                task.classification.as_ref().is_some_and(|item| item.locked),
                task.origin.as_ref().map(|item| item.kind.as_str()).unwrap_or("migration"),
                task.origin.as_ref().and_then(|item| item.agent_id.as_deref()),
                task.origin.as_ref().and_then(|item| item.channel.as_deref()),
                task.origin.as_ref().and_then(|item| item.created_at.as_deref())
                    .or(task.created_at.as_deref())
                    .unwrap_or(&task.updated_at),
                codex_thread_id, codex_project_id, task.workflow_state,
                serde_json::to_string(&task.acceptance_criteria).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&task.acceptance_evidence).unwrap_or_else(|_| "[]".into()),
                task.review_note, task.accepted_at, task.accepted_by, task.acceptance_source,
                task.acceptance_note,
                serde_json::to_string(&task.acceptance_history).unwrap_or_else(|_| "[]".into()),
                provider,
                task.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), linked_provider,
                task.revision, task.updated_at, task.ai_session.as_ref().map(|value| serde_json::to_string(value).unwrap())],
        ).map_err(|error| error.to_string())?;
    }
    let local_ids = if snapshot.coverage.tasks.is_complete() {
        let mut statement = transaction
            .prepare("SELECT id FROM tasks WHERE sync_state != 'conflict'")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?
    } else {
        Vec::new()
    };
    for id in local_ids
        .into_iter()
        .filter(|id| !server_ids.contains(id) && !task_intent_ids.contains(id))
    {
        transaction
            .execute("DELETE FROM tasks WHERE id = ?1", params![id])
            .map_err(|error| error.to_string())?;
    }

    if snapshot.coverage.daily_candidates.is_complete() {
        transaction
            .execute("DELETE FROM daily_candidates", [])
            .map_err(|error| error.to_string())?;
    }
    for candidate in &snapshot.daily_candidates {
        if candidate
            .task_id
            .as_ref()
            .is_some_and(|task_id| hidden_task_ids.contains(task_id))
        {
            continue;
        }
        transaction.execute(
            "INSERT INTO daily_candidates (id, date, kind, status, task_id, proposed_title, objective_id, key_result_id, project_id, reason, score, estimated_pomodoros, generated_by_agent_id, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(id) DO UPDATE SET date = excluded.date, kind = excluded.kind,
               status = excluded.status, task_id = excluded.task_id, proposed_title = excluded.proposed_title,
               objective_id = excluded.objective_id, key_result_id = excluded.key_result_id,
               project_id = excluded.project_id, reason = excluded.reason, score = excluded.score,
               estimated_pomodoros = excluded.estimated_pomodoros,
               generated_by_agent_id = excluded.generated_by_agent_id, revision = excluded.revision,
               updated_at = excluded.updated_at WHERE excluded.revision >= daily_candidates.revision",
            params![candidate.id, candidate.date, candidate.kind, candidate.status, candidate.task_id, candidate.proposed_title,
                candidate.objective_id, candidate.key_result_id, candidate.project_id, candidate.reason, candidate.score,
                candidate.estimated_pomodoros, candidate.generated_by_agent_id, candidate.revision, candidate.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    if snapshot.coverage.classification_jobs.is_complete() {
        transaction
            .execute("DELETE FROM classification_jobs", [])
            .map_err(|error| error.to_string())?;
    }
    for job in &snapshot.classification_jobs {
        transaction.execute(
            "INSERT INTO classification_jobs (id, task_id, status, attempts, next_attempt_at, last_error, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, status = excluded.status,
               attempts = excluded.attempts, next_attempt_at = excluded.next_attempt_at,
               last_error = excluded.last_error, revision = excluded.revision,
               updated_at = excluded.updated_at WHERE excluded.revision >= classification_jobs.revision",
            params![job.id, job.task_id, job.status, job.attempts, job.next_attempt_at, job.last_error, job.revision, job.updated_at],
        ).map_err(|error| error.to_string())?;
    }

    if snapshot.coverage.recommendations.is_complete() {
        transaction
            .execute("DELETE FROM recommendations", [])
            .map_err(|error| error.to_string())?;
    }
    for recommendation in &snapshot.recommendations {
        if hidden_task_ids.contains(&recommendation.task.id) {
            continue;
        }
        transaction.execute(
            "INSERT INTO recommendations (task_id, score, reasons, suggested_pomodoros, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(task_id) DO UPDATE SET score = excluded.score, reasons = excluded.reasons,
               suggested_pomodoros = excluded.suggested_pomodoros, updated_at = excluded.updated_at",
            params![recommendation.task.id, recommendation.score.total, serde_json::to_string(&recommendation.reasons).unwrap_or_else(|_| "[]".into()), recommendation.suggested_pomodoros, now_iso()],
        ).map_err(|error| error.to_string())?;
    }

    if let Some(summary) = &snapshot.daily_summary {
        let snapshot_plan_date = snapshot
            .daily_plan
            .as_ref()
            .map(|plan| plan.date.as_str())
            .unwrap_or(summary.date.as_str());
        if local_plan_intents.contains(snapshot_plan_date) {
            // Keep the local plan until its exact event is acknowledged. The
            // summary below is safe to cache because dashboard loading derives
            // planned/completed IDs again from the preserved local plan.
        } else if let Some(plan) = &snapshot.daily_plan {
            transaction.execute(
                "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state)
                 VALUES (?1, ?2, ?3, ?4, ?5, 'synced')
                 ON CONFLICT(date) DO UPDATE SET task_ids = excluded.task_ids, note = excluded.note,
                   revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'synced'",
                params![plan.date, serde_json::to_string(&plan.task_ids).unwrap_or_else(|_| "[]".into()),
                    plan.note, plan.revision, plan.updated_at],
            ).map_err(|error| error.to_string())?;
        } else {
            transaction
                .execute(
                    "DELETE FROM daily_plans WHERE date = ?1",
                    params![summary.date],
                )
                .map_err(|error| error.to_string())?;
        }
        transaction.execute(
            "INSERT INTO daily_summaries (date, planned, completed, completion_rate, overdue, unfinished,
               tracked_seconds, planned_task_ids, completed_task_ids, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(date) DO UPDATE SET planned = excluded.planned, completed = excluded.completed,
               completion_rate = excluded.completion_rate, overdue = excluded.overdue,
               unfinished = excluded.unfinished, tracked_seconds = excluded.tracked_seconds,
               planned_task_ids = excluded.planned_task_ids, completed_task_ids = excluded.completed_task_ids,
               updated_at = excluded.updated_at",
            params![summary.date, summary.planned, summary.completed, summary.completion_rate,
                summary.overdue, summary.unfinished, summary.tracked_seconds,
                serde_json::to_string(&summary.planned_task_ids).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&summary.completed_task_ids).unwrap_or_else(|_| "[]".into()), now_iso()],
        ).map_err(|error| error.to_string())?;
    }
    for activity in &snapshot.activity_summaries {
        transaction.execute(
            "INSERT INTO activity_summaries (id, task_id, captured_at, category, applications, alignment, confidence, note)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, captured_at = excluded.captured_at,
               category = excluded.category, applications = excluded.applications,
               alignment = excluded.alignment, confidence = excluded.confidence, note = excluded.note",
            params![activity.id, activity.task_id, activity.captured_at, activity.category,
                serde_json::to_string(&activity.applications).unwrap_or_else(|_| "[]".into()),
                activity.alignment, activity.confidence, activity.note],
        ).map_err(|error| error.to_string())?;
    }

    let schedule_conflict = transaction
        .query_row(
            "SELECT sync_state = 'conflict' FROM supervision_schedules WHERE id = 'default'",
            [],
            |row| row.get::<_, bool>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .unwrap_or(false);
    // A request can be applied by the Gateway and still time out before the
    // desktop receives its acknowledgement. If the authoritative definition
    // is identical, the revision conflict is only a stale retry and is safe to
    // converge automatically. Real definition differences remain conflicts.
    let recovered_applied_schedule = if schedule_conflict {
        snapshot
            .supervision_schedule
            .as_ref()
            .map(|schedule| resolve_applied_supervision_schedule_conflict(&transaction, schedule))
            .transpose()?
            .unwrap_or(false)
    } else {
        false
    };
    if !schedule_conflict || recovered_applied_schedule {
        if let Some(schedule) = &snapshot.supervision_schedule {
            let desktop_schedule = DesktopSupervisionSchedule {
                revision: schedule.revision,
                timezone: schedule.timezone.clone(),
                agent_id: schedule.agent_id.clone(),
                channel: schedule.delivery.channel.clone(),
                to: schedule.delivery.to.clone(),
                account: schedule.delivery.account.clone(),
                slots: schedule
                    .slots
                    .iter()
                    .map(|slot| DesktopSupervisionScheduleSlot {
                        id: slot.id.clone(),
                        enabled: slot.enabled,
                        cron: slot.cron.clone(),
                        job_id: slot.job_id.clone(),
                        status: slot.status.clone(),
                        next_run_at: slot.next_run_at.clone(),
                        last_run_at: slot.last_run_at.clone(),
                        last_error: slot.last_error.clone(),
                    })
                    .collect(),
                scheduler: DesktopSupervisionScheduler {
                    available: schedule.scheduler.available,
                    enabled: schedule.scheduler.enabled,
                    next_wake_at: schedule.scheduler.next_wake_at.clone(),
                },
                last_applied_at: schedule.last_applied_at.clone(),
                last_refreshed_at: schedule.last_refreshed_at.clone(),
                last_error: schedule.last_error.clone(),
                sync_state: "synced".into(),
            };
            let payload =
                serde_json::to_string(&desktop_schedule).map_err(|error| error.to_string())?;
            transaction.execute(
                "INSERT INTO supervision_schedules (id, payload, revision, updated_at, sync_state)
                 VALUES ('default', ?1, ?2, ?3, 'synced')
                 ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, revision = excluded.revision,
                   updated_at = excluded.updated_at, sync_state = 'synced'",
                params![payload, desktop_schedule.revision, now_iso()],
            ).map_err(|error| error.to_string())?;
        }
    }

    if let Some(gamification) = &snapshot.gamification {
        let desktop_gamification = DesktopGamification {
            affinity: gamification.affinity,
            level: gamification.level.clone(),
            current_streak: gamification.current_streak,
            longest_streak: gamification.longest_streak,
            total_completed_tasks: gamification.total_completed_tasks,
            total_focus_seconds: gamification.total_focus_seconds,
            achievements: gamification
                .achievements
                .iter()
                .map(|achievement| DesktopGamificationAchievement {
                    id: achievement.id.clone(),
                    title: achievement.title.clone(),
                    unlocked_at: achievement.unlocked_at.clone(),
                })
                .collect(),
        };
        let payload =
            serde_json::to_string(&desktop_gamification).map_err(|error| error.to_string())?;
        transaction
            .execute(
                "INSERT INTO gamification_state (id, payload, updated_at)
                 VALUES ('default', ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
                params![payload, now_iso()],
            )
            .map_err(|error| error.to_string())?;
    }

    if let Some(companion) = &snapshot.companion {
        persist_companion_snapshot(&transaction, companion)?;
    }

    let local_active_focus = transaction
        .query_row(
            "SELECT id, focus_session_id FROM time_entries
             WHERE stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let has_local_focus_session = local_active_focus
        .as_ref()
        .and_then(|(_, focus_session_id)| focus_session_id.as_ref())
        .is_some();
    if !has_local_focus_session && snapshot.coverage.current_time_entry.is_complete() {
        transaction
            .execute("DELETE FROM time_entries WHERE stopped_at IS NULL", [])
            .map_err(|error| error.to_string())?;
    }
    if let Some(entry) = snapshot.current_time_entry.as_ref().filter(|entry| {
        !has_local_focus_session
            || local_active_focus
                .as_ref()
                .is_some_and(|(id, _)| id == &entry.id)
    }) {
        if !has_time_stop_intent(&transaction, &entry.id)? {
            let provider = entry
                .provider_ref
                .as_ref()
                .map(|item| item.provider.as_str())
                .unwrap_or("gateway");
            let focus_session_id = local_active_focus
                .as_ref()
                .filter(|(id, _)| id == &entry.id)
                .and_then(|(_, focus_session_id)| focus_session_id.clone());
            transaction.execute(
                "INSERT INTO time_entries (id, focus_session_id, task_id, description, project, started_at, stopped_at, duration_seconds, provider, sync_state)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'synced')
                 ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, description = excluded.description,
                   project = excluded.project, started_at = excluded.started_at, stopped_at = excluded.stopped_at,
                   duration_seconds = excluded.duration_seconds, provider = excluded.provider,
                   focus_session_id = COALESCE(excluded.focus_session_id, time_entries.focus_session_id),
                   sync_state = 'synced'",
                params![entry.id, focus_session_id, entry.task_id, entry.description, entry.project, entry.started_at, entry.stopped_at, entry.duration_seconds, provider],
            ).map_err(|error| error.to_string())?;
        }
    }
    write_setting(
        &transaction,
        "sync.base_revision",
        &snapshot.revision.to_string(),
    )?;
    write_setting(
        &transaction,
        "sync.device_revision",
        &snapshot.device_revision.to_string(),
    )?;
    write_setting(
        &transaction,
        "sync.effective_date",
        &snapshot.effective_date,
    )?;
    if let Some(workspace_id) = &snapshot.workspace_id {
        write_setting(&transaction, "sync.workspace_id", workspace_id)?;
    }
    if let Some(planning_agent_id) = &snapshot.planning_agent_id {
        write_setting(&transaction, "sync.planning_agent_id", planning_agent_id)?;
    }
    write_setting(&transaction, "sync.provider", "OpenClaw Gateway")?;
    write_setting(
        &transaction,
        "sync.coverage",
        &serde_json::to_string(&snapshot.coverage).map_err(|error| error.to_string())?,
    )?;
    write_setting(
        &transaction,
        "supervision.enabled",
        if snapshot.supervision.enabled {
            "true"
        } else {
            "false"
        },
    )?;
    write_setting(
        &transaction,
        "supervision.capture_interval_minutes",
        &normalize_capture_interval_minutes(snapshot.supervision.capture_interval_minutes)
            .to_string(),
    )?;
    write_setting(
        &transaction,
        "supervision.snoozed_until",
        snapshot.supervision.snoozed_until.as_deref().unwrap_or(""),
    )?;
    for alias in &logical_aliases {
        remap_task_references(&transaction, &alias.local_id, &alias.provider_id)?;
    }
    aliases.extend(logical_aliases);
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(aliases)
}

fn remap_activity_events(events: &mut [Value], aliases: &[TaskIdAlias]) {
    for event in events {
        let Some(task_id) = event.pointer_mut("/activity/taskId") else {
            continue;
        };
        for alias in aliases {
            if task_id.as_str() == Some(alias.local_id.as_str()) {
                *task_id = Value::String(alias.provider_id.clone());
            }
        }
    }
}

fn remap_in_memory_focus(state: &AppState, aliases: &[TaskIdAlias]) {
    if aliases.is_empty() {
        return;
    }
    if let Ok(mut runtime) = state.pomodoro.lock() {
        for alias in aliases {
            if runtime.task_id.as_deref() == Some(alias.local_id.as_str()) {
                runtime.task_id = Some(alias.provider_id.clone());
            }
        }
    }
}

/// Ceiling for automatic retry backoff, in seconds.
const SYNC_MAX_BACKOFF_SECONDS: i64 = 60;

fn record_failure(
    connection: &Connection,
    events: &[OutboxEvent],
    error: &str,
) -> Result<(), String> {
    let mut max_attempts = 1_i64;
    for event in events {
        connection.execute(
            "UPDATE outbox SET attempts = attempts + 1, last_error = ?1 WHERE event_id = ?2 AND status = 'pending'",
            params![error, event.event_id],
        ).map_err(|reason| reason.to_string())?;
        let attempts: i64 = connection
            .query_row(
                "SELECT attempts FROM outbox WHERE event_id = ?1",
                params![event.event_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|reason| reason.to_string())?
            .unwrap_or(1);
        max_attempts = max_attempts.max(attempts);
    }
    // Bounded at a minute: backoff only paces automatic retries, and a longer
    // ceiling made a single transient failure look like a dead queue. Any
    // user-initiated sync bypasses this window entirely.
    let delay_seconds = (2_i64.pow(max_attempts.min(8) as u32)).min(SYNC_MAX_BACKOFF_SECONDS);
    write_setting(connection, "sync.last_error", error)?;
    write_setting(
        connection,
        "sync.next_retry_at",
        &(Utc::now() + Duration::seconds(delay_seconds)).to_rfc3339(),
    )
}

fn record_preflight_failure(connection: &Connection, error: &str) -> Result<(), String> {
    // Credential and HTTP-client setup happen before an outbox batch can be
    // attempted. Keep those failures visible without incrementing event
    // attempts or manufacturing conflicts for actions that were never sent.
    write_setting(connection, "sync.last_error", error)?;
    write_setting(connection, "sync.next_retry_at", "")
}

/// Runs one sync pass. `force` means only "ignore the retry backoff window" and
/// marks a user-initiated attempt; it no longer selects a locking strategy,
/// because every caller must wait for the sender gate rather than give up on it.
pub(crate) async fn sync_once(app: &AppHandle, force: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    // A pending outbox batch must have at most one sender. Otherwise the
    // scheduler, a manual sync and a Pomodoro-triggered sync can post the same
    // event ID concurrently and race the Gateway's idempotency ledger.
    //
    // Waiting for the gate — rather than abandoning the attempt on contention —
    // is what keeps a busy moment from looking like a failure: a dropped tick
    // used to cost a full poll interval with nothing reported.
    let _sync_guard = state.sync_gate.lock().await;
    let (config, events, next_retry_at) = {
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let config = read_config(&connection)?;
        requeue_retryable_task_create_conflicts(&mut connection)?;
        requeue_stale_workspace_task_delete_conflicts(&mut connection)?;
        requeue_legacy_local_task_delete_provider_conflicts(&mut connection)?;
        requeue_stale_workspace_time_start_conflicts(&mut connection)?;
        requeue_retryable_time_stop_conflicts(&mut connection)?;
        requeue_stale_workspace_candidate_accept_conflicts(&mut connection)?;
        (
            config,
            load_outbox(&connection)?,
            setting(&connection, "sync.next_retry_at")?,
        )
    };
    if !config.enabled {
        return Ok(());
    }
    if !force
        && next_retry_at
            .as_deref()
            .and_then(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
            .is_some_and(|retry_at| retry_at.with_timezone(&Utc) > Utc::now())
    {
        return Ok(());
    }
    let token = match read_token_with_timeout(config.device_id.clone()).await {
        Ok(token) => token,
        Err(error) => {
            let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            record_preflight_failure(&connection, &error)?;
            return Err(error);
        }
    };
    {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_token_metadata(&connection, token.as_deref())?;
    }
    let client = match Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(SYNC_REQUEST_TIMEOUT_SECONDS))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            let error = error.to_string();
            let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            record_preflight_failure(&connection, &error)?;
            return Err(error);
        }
    };
    let base_params = json!({ "agentId": config.agent_id, "workspaceId": config.workspace_id, "device": device_payload(&config) });
    let handshake = match rpc(
        &client,
        &config,
        token.as_deref(),
        "xinmo.observer.handshake",
        base_params.clone(),
    )
    .await
    {
        Ok(payload) => serde_json::from_value::<GatewayHandshake>(payload)
            .map_err(|error| format!("Gateway 协议握手响应无效: {error}")),
        Err(error) => Err(error),
    };
    let handshake = match handshake {
        Ok(handshake) => handshake,
        Err(error) => {
            let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            record_preflight_failure(&connection, &error)?;
            return Err(error);
        }
    };
    if handshake.protocol_version != OBSERVER_PROTOCOL_VERSION
        || handshake.minimum_desktop_protocol_version != OBSERVER_PROTOCOL_VERSION
        || !handshake
            .capabilities
            .iter()
            .any(|capability| capability == "collection-coverage")
    {
        let error = format!(
            "Gateway 与桌面端协议不兼容：桌面需要 Observer v{OBSERVER_PROTOCOL_VERSION}，Gateway 返回 v{}",
            handshake.protocol_version
        );
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        record_preflight_failure(&connection, &error)?;
        return Err(error);
    }
    let action_events = events
        .iter()
        .filter_map(|event| action_event(event, &config.device_id))
        .collect::<Vec<_>>();
    let mut activity_events = events
        .iter()
        .filter_map(|event| activity_event(event, &config.device_id))
        .collect::<Vec<_>>();

    let mut rejected_events = Vec::new();
    let result: Result<(), String> = async {
        let mut received_snapshot = false;
        if !action_events.is_empty() {
            let payload = rpc(
                &client,
                &config,
                token.as_deref(),
                "xinmo.observer.pushActions",
                json!({
                    "agentId": config.agent_id,
                    "workspaceId": config.workspace_id,
                    "device": device_payload(&config),
                    "events": action_events,
                }),
            )
            .await?;
            let response: PushActionsPayload = serde_json::from_value(payload)
                .map_err(|error| format!("动作同步响应无效: {error}"))?;
            rejected_events.extend(acknowledgement_errors(&response.acknowledgements));
            let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            let mut aliases = apply_acknowledgements(&mut connection, &response.acknowledgements)?;
            if let Some(snapshot) = &response.snapshot {
                aliases.extend(apply_snapshot(&mut connection, snapshot)?);
                received_snapshot = true;
            }
            drop(connection);
            remap_activity_events(&mut activity_events, &aliases);
            remap_in_memory_focus(&state, &aliases);
        }
        if !activity_events.is_empty() {
            let payload = rpc(
                &client,
                &config,
                token.as_deref(),
                "xinmo.observer.uploadActivity",
                json!({
                    "agentId": config.agent_id,
                    "workspaceId": config.workspace_id,
                    "device": device_payload(&config),
                    "events": activity_events,
                }),
            )
            .await?;
            let response: UploadActivityPayload = serde_json::from_value(payload)
                .map_err(|error| format!("活动同步响应无效: {error}"))?;
            rejected_events.extend(acknowledgement_errors(&response.acknowledgements));
            let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            let aliases = apply_acknowledgements(&mut connection, &response.acknowledgements)?;
            drop(connection);
            remap_in_memory_focus(&state, &aliases);
        }
        if !received_snapshot {
            let payload = rpc(
                &client,
                &config,
                token.as_deref(),
                "xinmo.observer.snapshot",
                base_params,
            )
            .await?;
            let snapshot: GatewaySnapshot = serde_json::from_value(payload)
                .map_err(|error| format!("快照响应无效: {error}"))?;
            let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            let aliases = apply_snapshot(&mut connection, &snapshot)?;
            drop(connection);
            remap_in_memory_focus(&state, &aliases);
        }
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_setting(&connection, "sync.last_synced_at", &now_iso())?;
        write_setting(&connection, "sync.last_error", "")?;
        write_setting(&connection, "sync.next_retry_at", "")?;
        Ok(())
    }
    .await;

    if let Err(error) = &result {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        record_failure(&connection, &events, error)?;
    }
    result?;
    if rejected_events.is_empty() {
        Ok(())
    } else {
        let error = rejected_events.join("；");
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_setting(&connection, "sync.last_error", &error)?;
        Err(error)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CompanionChatTestResult {
    generated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<DesktopCompanionMessage>,
}

/// Runs one dedicated OpenClaw Agent turn through the plugin's test-only RPC.
/// It does not enter the outbox or mutate schedule revisions. Only the returned
/// authoritative snapshot is applied locally so the next outbox event uses the
/// revision that includes this message. Older plugin versions do not return the
/// snapshot inline, so fall back to the regular snapshot RPC in that case.
#[tauri::command]
pub(crate) async fn test_companion_chat(app: AppHandle) -> Result<CompanionChatTestResult, String> {
    let state = app.state::<AppState>();
    let config = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let config = read_config(&connection)?;
        if !config.enabled {
            return Err("请先连接 OpenClaw Gateway".into());
        }
        config
    };
    let token = read_token_with_timeout(config.device_id.clone()).await?;
    {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_token_metadata(&connection, token.as_deref())?;
    }
    let client = Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(
            COMPANION_TEST_REQUEST_TIMEOUT_SECONDS,
        ))
        .build()
        .map_err(|error| error.to_string())?;
    let payload = rpc(
        &client,
        &config,
        token.as_deref(),
        COMPANION_TEST_GATEWAY_METHOD,
        json!({
            "agentId": config.agent_id,
            "workspaceId": config.workspace_id,
            "device": device_payload(&config),
        }),
    )
    .await?;
    let response: GatewayCompanionChatTestResult = serde_json::from_value(payload)
        .map_err(|error| format!("OpenClaw 随机问候响应无效: {error}"))?;
    let snapshot = match response.snapshot {
        Some(snapshot) => snapshot,
        None => {
            let payload = rpc(
                &client,
                &config,
                token.as_deref(),
                "xinmo.observer.snapshot",
                json!({
                    "agentId": config.agent_id,
                    "workspaceId": config.workspace_id,
                    "device": device_payload(&config),
                }),
            )
            .await?;
            serde_json::from_value(payload).map_err(|error| format!("快照响应无效: {error}"))?
        }
    };
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let aliases = apply_snapshot(&mut connection, &snapshot)?;
    drop(connection);
    remap_in_memory_focus(&state, &aliases);
    let message = response.message.map(|message| DesktopCompanionMessage {
        id: message.id,
        source: message.source,
        text: message.text,
        created_at: message.created_at,
    });
    Ok(CompanionChatTestResult {
        generated: response.generated,
        message,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncIssueView {
    event_id: String,
    event_type: String,
    entity_id: Option<String>,
    created_at: String,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SyncRecoveryView {
    id: String,
    event_id: Option<String>,
    event_type: String,
    entity_id: Option<String>,
    error: Option<String>,
    resolution: String,
    archived_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResolveSyncIssueResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    sync_error: Option<String>,
}

fn sync_issue_entity_id(payload: &Value) -> Option<String> {
    [
        "taskId",
        "projectId",
        "objectiveId",
        "keyResultId",
        "date",
        "clientTaskId",
        "clientProjectId",
        "clientObjectiveId",
        "clientKeyResultId",
    ]
    .iter()
    .find_map(|field| {
        payload
            .get(*field)
            .and_then(Value::as_str)
            .map(str::to_string)
    })
}

fn set_issue_resource_state(
    connection: &Connection,
    event_type: &str,
    payload: &Value,
    state: &str,
) -> Result<(), String> {
    if event_type.starts_with("task.") || event_type == "classification.correct" {
        if let Some(task_id) = payload
            .get("taskId")
            .or_else(|| payload.get("clientTaskId"))
            .and_then(Value::as_str)
        {
            connection
                .execute(
                    "UPDATE tasks SET sync_state = ?1 WHERE id = ?2",
                    params![state, task_id],
                )
                .map_err(|error| error.to_string())?;
        }
    } else if event_type == "daily_plan.update" || event_type == "daily_candidates.accept" {
        if let Some(date) = payload.get("date").and_then(Value::as_str) {
            connection
                .execute(
                    "UPDATE daily_plans SET sync_state = ?1 WHERE date = ?2",
                    params![state, date],
                )
                .map_err(|error| error.to_string())?;
        }
    } else if event_type.starts_with("supervision_schedule.") {
        connection
            .execute(
                "UPDATE supervision_schedules SET sync_state = ?1 WHERE id = 'default'",
                params![state],
            )
            .map_err(|error| error.to_string())?;
    } else if event_type.starts_with("project.") {
        if let Some(project_id) = payload
            .get("projectId")
            .or_else(|| payload.get("clientProjectId"))
            .and_then(Value::as_str)
        {
            connection
                .execute(
                    "UPDATE projects SET sync_state = ?1 WHERE id = ?2",
                    params![state, project_id],
                )
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn list_sync_issues(state: State<'_, AppState>) -> Result<Vec<SyncIssueView>, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let mut statement = connection
        .prepare(
            "SELECT event_id, event_type, payload, created_at, last_error
             FROM outbox WHERE status = 'conflict' ORDER BY created_at, event_id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let payload =
                serde_json::from_str::<Value>(&row.get::<_, String>(2)?).unwrap_or(Value::Null);
            Ok(SyncIssueView {
                event_id: row.get(0)?,
                event_type: row.get(1)?,
                entity_id: sync_issue_entity_id(&payload),
                created_at: row.get(3)?,
                error: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub(crate) fn list_sync_recovery(
    state: State<'_, AppState>,
) -> Result<Vec<SyncRecoveryView>, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let mut statement = connection
        .prepare(
            "SELECT id, event_id, event_type, payload, error, resolution, archived_at
             FROM sync_recovery ORDER BY archived_at DESC, id DESC LIMIT 100",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let payload =
                serde_json::from_str::<Value>(&row.get::<_, String>(3)?).unwrap_or(Value::Null);
            Ok(SyncRecoveryView {
                id: row.get(0)?,
                event_id: row.get(1)?,
                event_type: row.get(2)?,
                entity_id: sync_issue_entity_id(&payload),
                error: row.get(4)?,
                resolution: row.get(5)?,
                archived_at: row.get(6)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub(crate) async fn resolve_sync_issue(
    app: AppHandle,
    event_id: String,
    strategy: String,
) -> Result<ResolveSyncIssueResult, String> {
    if !matches!(
        strategy.as_str(),
        "retry_local" | "accept_server" | "preserve_recovery"
    ) {
        return Err("同步冲突处理策略无效".into());
    }
    {
        let state = app.state::<AppState>();
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let event = connection
            .query_row(
                "SELECT event_type, payload, created_at, last_error FROM outbox
                 WHERE event_id = ?1 AND status = 'conflict'",
                params![event_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "同步冲突不存在或已处理".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        archive_sync_recovery(
            &transaction,
            Some(&event_id),
            &event.0,
            &event.1,
            event.3.as_deref(),
            &strategy,
        )?;
        let payload = serde_json::from_str::<Value>(&event.1).unwrap_or(Value::Null);
        if strategy == "retry_local" {
            transaction
                .execute(
                    "INSERT INTO outbox
                       (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                     VALUES (?1, ?2, ?3, ?4, 0, NULL, 0, 'pending')",
                    params![Uuid::new_v4().to_string(), event.0, event.1, event.2],
                )
                .map_err(|error| error.to_string())?;
            set_issue_resource_state(&transaction, &event.0, &payload, "pending")?;
        } else {
            set_issue_resource_state(&transaction, &event.0, &payload, "synced")?;
        }
        transaction
            .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
            .map_err(|error| error.to_string())?;
        write_setting(&transaction, "sync.last_error", "")?;
        write_setting(&transaction, "sync.next_retry_at", "")?;
        transaction.commit().map_err(|error| error.to_string())?;
    }
    Ok(ResolveSyncIssueResult {
        sync_error: sync_once(&app, true).await.err(),
    })
}

#[tauri::command]
pub(crate) async fn sync_now(app: AppHandle) -> Result<(), String> {
    sync_once(&app, true).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{init_database, load_task};

    #[test]
    fn token_preview_exposes_only_a_small_fixed_summary() {
        assert_eq!(token_preview("abcd1234567890wxyz"), "abcd••••••••wxyz");
        assert_eq!(token_preview("short"), "••••••••");
    }

    #[test]
    fn preflight_sync_failure_is_visible_without_consuming_outbox_attempts() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute(
                "INSERT INTO outbox
                   (event_id, event_type, payload, created_at, attempts, status)
                 VALUES ('pending-task', 'task.update', '{}', '2026-07-22T00:00:00Z', 0, 'pending')",
                [],
            )
            .expect("seed pending event");

        record_preflight_failure(&connection, "读取 Gateway 凭据超时")
            .expect("record preflight error");

        assert_eq!(
            setting(&connection, "sync.last_error")
                .expect("read sync error")
                .as_deref(),
            Some("读取 Gateway 凭据超时"),
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT attempts FROM outbox WHERE event_id = 'pending-task'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .expect("read attempts"),
            0,
        );
    }

    #[test]
    fn changing_gateway_identity_resets_the_snapshot_revision() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.gateway_url", "https://old.example.com")
            .expect("seed gateway");
        write_setting(&connection, "sync.agent_id", "main").expect("seed agent");
        write_setting(&connection, "sync.base_revision", "100").expect("seed revision");
        write_setting(&connection, "sync.last_synced_at", "2026-07-19T00:00:00Z")
            .expect("seed sync time");

        assert!(!reset_sync_state_for_connection_change(
            &connection,
            "https://old.example.com",
            "main",
        )
        .expect("keep same identity"));
        assert_eq!(
            setting(&connection, "sync.base_revision")
                .expect("read unchanged revision")
                .as_deref(),
            Some("100"),
        );

        assert!(reset_sync_state_for_connection_change(
            &connection,
            "https://new.example.com",
            "main",
        )
        .expect("reset changed identity"));
        assert_eq!(
            setting(&connection, "sync.base_revision")
                .expect("read reset revision")
                .as_deref(),
            Some("0"),
        );
        assert_eq!(
            setting(&connection, "sync.last_synced_at")
                .expect("read reset sync time")
                .as_deref(),
            Some(""),
        );

        write_setting(&connection, "sync.gateway_url", "https://new.example.com")
            .expect("save new gateway");
        write_setting(&connection, "sync.base_revision", "50").expect("seed agent revision");
        assert!(reset_sync_state_for_connection_change(
            &connection,
            "https://new.example.com",
            "secondary-agent",
        )
        .expect("reset changed agent"));
        assert_eq!(
            setting(&connection, "sync.base_revision")
                .expect("read agent reset revision")
                .as_deref(),
            Some("0"),
        );
    }

    #[test]
    fn companion_test_response_is_independent_from_sync_actions() {
        assert_eq!(COMPANION_TEST_GATEWAY_METHOD, "xinmo.companion.test");
        let response: GatewayCompanionChatTestResult = serde_json::from_value(json!({
            "generated": true,
            "message": {
                "id": "message-1",
                "source": "random",
                "text": "来看看你。",
                "createdAt": "2026-07-18T08:00:00.000Z"
            },
            "snapshot": {
                "revision": 43,
                "workspaceRevision": 43,
                "deviceRevision": 1,
                "effectiveDate": "2026-07-18",
                "coverage": {
                    "objectives": { "status": "complete" },
                    "keyResults": { "status": "complete" },
                    "projects": { "status": "complete" },
                    "tasks": { "status": "complete" },
                    "dailyCandidates": { "status": "complete" },
                    "classificationJobs": { "status": "complete" },
                    "recommendations": { "status": "complete" },
                    "currentTimeEntry": { "status": "complete" }
                },
                "tasks": [],
                "recommendations": [],
                "currentTimeEntry": null,
                "supervision": {
                    "enabled": false,
                    "captureIntervalMinutes": 15,
                    "snoozedUntil": null
                }
            }
        }))
        .expect("deserialize companion test response");
        assert!(response.generated);
        let snapshot = response.snapshot.as_ref().expect("inline snapshot");
        assert_eq!(snapshot.revision, 43);
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.base_revision", "7").expect("seed revision");
        apply_snapshot(&mut connection, snapshot).expect("apply test snapshot");
        assert_eq!(
            setting(&connection, "sync.base_revision")
                .expect("read revision")
                .as_deref(),
            Some("43"),
        );
        assert_eq!(response.message.expect("message").id, "message-1");
    }

    #[test]
    fn companion_test_response_accepts_older_plugins_without_an_inline_snapshot() {
        let response: GatewayCompanionChatTestResult = serde_json::from_value(json!({
            "generated": true,
            "message": null
        }))
        .expect("deserialize legacy companion test response");

        assert!(response.generated);
        assert!(response.snapshot.is_none());
    }

    #[test]
    fn rejected_acknowledgements_are_reported_as_sync_errors() {
        let acknowledgements = vec![EventAcknowledgement {
            event_id: "schedule-event".into(),
            status: "conflict".into(),
            client_task_id: None,
            task: None,
            task_aliases: Vec::new(),
            error: Some(EventError {
                code: "XINMO_REVISION_CONFLICT".into(),
                message: "监督日程已更新，请刷新后重试".into(),
            }),
        }];

        assert_eq!(
            acknowledgement_errors(&acknowledgements),
            vec!["XINMO_REVISION_CONFLICT: 监督日程已更新，请刷新后重试".to_string()]
        );
    }

    #[test]
    fn task_draft_improvement_is_bounded_and_deduplicated() {
        let improvement = normalize_task_draft_improvement(TaskDraftImprovement {
            title: "  完成 AI 任务优化  ".into(),
            description: Some("  补齐任务说明与验收标准  ".into()),
            acceptance_criteria: Some(vec![
                "可以编辑任务说明".into(),
                "可以编辑任务说明".into(),
                "可以保存验收标准".into(),
            ]),
            suggested_steps: vec![
                "接入 Gateway".into(),
                "接入 Gateway".into(),
                "完善桌面交互".into(),
                "补齐测试".into(),
                "更新文档".into(),
                "验证发布".into(),
                "超过上限".into(),
            ],
            reason: Some("  原任务包含多个交付物。  ".into()),
            analyzed_by: "unexpected".into(),
        })
        .expect("normalize task draft improvement");

        assert_eq!(improvement.title, "完成 AI 任务优化");
        assert_eq!(
            improvement.description.as_deref(),
            Some("补齐任务说明与验收标准")
        );
        assert_eq!(
            improvement.acceptance_criteria,
            Some(vec!["可以编辑任务说明".into(), "可以保存验收标准".into()])
        );
        assert_eq!(improvement.suggested_steps.len(), 5);
        assert_eq!(improvement.suggested_steps[0], "接入 Gateway");
        assert_eq!(
            improvement.reason.as_deref(),
            Some("原任务包含多个交付物。")
        );
        assert_eq!(improvement.analyzed_by, "openclaw");
    }

    #[test]
    fn config_view_uses_saved_token_metadata_without_reading_keychain() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, TOKEN_SAVED_SETTING, "true").expect("save token state");
        write_setting(&connection, TOKEN_PREVIEW_SETTING, "abcd••••••••wxyz")
            .expect("save token preview");

        let view = config_view(&connection).expect("load config view");
        assert!(view.has_token);
        assert_eq!(view.token_preview.as_deref(), Some("abcd••••••••wxyz"));
    }

    #[test]
    fn revision_conflicted_task_creates_are_requeued_with_a_fresh_event_id() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("seeded task");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        connection
            .execute(
                "UPDATE tasks SET classification_status = 'unclassified', project_id = NULL,
                   key_result_id = NULL, origin_channel = 'quick_add',
                   origin_created_at = '2026-07-17T12:00:00Z', sync_state = 'conflict'
                 WHERE id = ?1",
                params![task_id],
            )
            .expect("mark task conflicted");
        write_setting(&connection, "sync.base_revision", "42").expect("write base revision");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, base_revision, status)
                 VALUES ('old-conflict', 'task.create', ?1, '2026-07-17T12:00:00Z', 1,
                   'XINMO_REVISION_CONFLICT: 服务端状态已更新', 31, 'conflict')",
                params![json!({ "taskId": task_id.clone(), "title": "保留本地任务" }).to_string()],
            )
            .expect("insert conflict");

        assert_eq!(
            requeue_retryable_task_create_conflicts(&mut connection).expect("requeue conflict"),
            1,
        );
        let (event_id, base_revision, payload): (String, i64, String) = connection
            .query_row(
                "SELECT event_id, base_revision, payload FROM outbox WHERE status = 'pending'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("pending retry");
        assert_ne!(event_id, "old-conflict");
        assert_eq!(base_revision, 0);
        assert_eq!(
            serde_json::from_str::<Value>(&payload).expect("retry payload")["addToDate"],
            "2026-07-17",
        );
        let sync_state: String = connection
            .query_row(
                "SELECT sync_state FROM tasks WHERE id = ?1",
                params![task_id],
                |row| row.get(0),
            )
            .expect("task state");
        assert_eq!(sync_state, "pending");
    }

    #[test]
    fn stale_workspace_task_deletes_are_requeued_without_bypassing_resource_conflicts() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        write_setting(&connection, "sync.base_revision", "10799").expect("write revision");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status, last_error)
                 VALUES ('stale-delete', 'task.delete', ?1, '2026-07-20T06:57:52Z', 10788, 'conflict',
                   'XINMO_REVISION_CONFLICT: 服务端状态已更新，请合并最新快照后重试'),
                        ('resource-delete', 'task.delete', ?2, '2026-07-20T06:57:53Z', 10788, 'conflict',
                   'XINMO_REVISION_CONFLICT: 任务已被其他客户端更新，请刷新后重试')",
                params![
                    json!({ "taskId": "task-stale", "expectedRevision": 3, "confirmed": true }).to_string(),
                    json!({ "taskId": "task-edited", "expectedRevision": 4, "confirmed": true }).to_string(),
                ],
            )
            .expect("insert delete conflicts");

        assert_eq!(
            requeue_stale_workspace_task_delete_conflicts(&mut connection)
                .expect("requeue stale delete"),
            1,
        );
        let (event_id, base_revision, status): (String, i64, String) = connection
            .query_row(
                "SELECT event_id, base_revision, status FROM outbox
                 WHERE json_extract(payload, '$.taskId') = 'task-stale'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("pending stale delete");
        assert_ne!(event_id, "stale-delete");
        assert_eq!(base_revision, 0);
        assert_eq!(status, "pending");
        let resource_status: String = connection
            .query_row(
                "SELECT status FROM outbox WHERE event_id = 'resource-delete'",
                [],
                |row| row.get(0),
            )
            .expect("resource conflict remains");
        assert_eq!(resource_status, "conflict");
    }

    #[test]
    fn legacy_local_delete_provider_conflicts_are_requeued_narrowly() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        let legacy_error =
            "XINMO_CLI_FAILED: Invalid Param 'task_guid'. Correct format: a valid uuid format.";
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status, last_error)
                 VALUES ('local-delete', 'task.delete', ?1, '2026-07-22T03:15:00Z', 11439, 'conflict', ?4),
                        ('remote-delete', 'task.delete', ?2, '2026-07-22T03:15:01Z', 11439, 'conflict', ?4),
                        ('unconfirmed-delete', 'task.delete', ?3, '2026-07-22T03:15:02Z', 11439, 'conflict', ?4)",
                params![
                    json!({ "taskId": "task_local", "expectedRevision": 7, "confirmed": true }).to_string(),
                    json!({ "taskId": "feishu-uuid", "expectedRevision": 7, "confirmed": true }).to_string(),
                    json!({ "taskId": "task_unconfirmed", "expectedRevision": 7, "confirmed": false }).to_string(),
                    legacy_error,
                ],
            )
            .expect("insert legacy provider conflicts");

        assert_eq!(
            requeue_legacy_local_task_delete_provider_conflicts(&mut connection)
                .expect("requeue local provider conflict"),
            1,
        );
        let (event_id, payload, base_revision, status): (String, String, i64, String) = connection
            .query_row(
                "SELECT event_id, payload, base_revision, status FROM outbox
                 WHERE json_extract(payload, '$.taskId') = 'task_local'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("pending local delete");
        assert_ne!(event_id, "local-delete");
        assert_eq!(base_revision, 0);
        assert_eq!(status, "pending");
        assert_eq!(
            serde_json::from_str::<Value>(&payload).expect("delete payload")["expectedRevision"],
            7,
        );
        let untouched: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox
                 WHERE event_id IN ('remote-delete', 'unconfirmed-delete') AND status = 'conflict'",
                [],
                |row| row.get(0),
            )
            .expect("untouched conflicts");
        assert_eq!(untouched, 2);
    }

    #[test]
    fn stale_workspace_time_starts_restore_the_original_timestamp() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("seeded task");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        write_setting(&connection, "sync.base_revision", "10799").expect("write revision");
        connection
            .execute(
                "INSERT INTO time_entries
                 (id, task_id, description, project, started_at, provider, sync_state)
                 VALUES ('time-legacy', ?1, '离线专注', 'Xinmo', '2026-07-20T06:58:29Z', 'local', 'pending')",
                params![task_id],
            )
            .expect("insert time entry");
        connection
            .execute(
                "UPDATE tasks SET sync_state = 'conflict' WHERE id = ?1",
                params![task_id],
            )
            .expect("seed legacy task conflict");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status, last_error)
                 VALUES ('stale-start', 'time.start', ?1, '2026-07-20T06:58:29Z', 10789, 'conflict',
                   'XINMO_REVISION_CONFLICT: 服务端状态已更新，请合并最新快照后重试')",
                params![json!({
                    "timeEntryId": "time-legacy",
                    "taskId": task_id,
                    "description": "离线专注",
                    "project": "Xinmo"
                }).to_string()],
            )
            .expect("insert start conflict");

        assert_eq!(
            requeue_stale_workspace_time_start_conflicts(&mut connection)
                .expect("requeue stale start"),
            1,
        );
        let (event_id, base_revision, payload): (String, i64, String) = connection
            .query_row(
                "SELECT event_id, base_revision, payload FROM outbox WHERE event_type = 'time.start'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("pending start");
        assert_ne!(event_id, "stale-start");
        assert_eq!(base_revision, 0);
        assert_eq!(
            serde_json::from_str::<Value>(&payload).expect("start payload")["startedAt"],
            "2026-07-20T06:58:29Z",
        );
        let task_sync_state: String = connection
            .query_row(
                "SELECT sync_state FROM tasks WHERE id = ?1",
                params![task_id],
                |row| row.get(0),
            )
            .expect("task state");
        assert_eq!(task_sync_state, "synced");
    }

    #[test]
    fn rejected_time_events_do_not_mark_their_tasks_as_conflicted() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("seeded task");
        connection
            .execute(
                "UPDATE tasks SET sync_state = 'synced' WHERE id = ?1",
                params![task_id],
            )
            .expect("mark seeded task synced");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                 VALUES ('rejected-start', 'time.start', ?1, '2026-07-20T06:58:29Z', 10789, 'pending')",
                params![json!({
                    "timeEntryId": "time-rejected",
                    "taskId": task_id,
                    "description": "离线专注",
                    "project": "Xinmo"
                }).to_string()],
            )
            .expect("insert start event");

        apply_acknowledgements(
            &mut connection,
            &[EventAcknowledgement {
                event_id: "rejected-start".into(),
                status: "conflict".into(),
                client_task_id: None,
                task: None,
                task_aliases: Vec::new(),
                error: Some(EventError {
                    code: "XINMO_REVISION_CONFLICT".into(),
                    message: "服务端状态已更新，请合并最新快照后重试".into(),
                }),
            }],
        )
        .expect("apply rejection");

        let task_sync_state: String = connection
            .query_row(
                "SELECT sync_state FROM tasks WHERE id = ?1",
                params![task_id],
                |row| row.get(0),
            )
            .expect("task state");
        assert_eq!(task_sync_state, "synced");
    }

    #[test]
    fn revision_conflicted_time_stops_are_requeued_with_the_latest_revision() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.base_revision", "5433").expect("write revision");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status, last_error)
                 VALUES ('old-stop', 'time.stop', ?1, '2026-07-17T23:44:55Z', 5136, 'conflict',
                   'XINMO_REVISION_CONFLICT: 服务端状态已更新，请合并最新快照后重试')",
                params![json!({
                    "timeEntryId": "time-legacy",
                    "stoppedAt": "2026-07-17T23:44:55Z"
                }).to_string()],
            )
            .expect("insert conflicted stop");

        assert_eq!(
            requeue_retryable_time_stop_conflicts(&mut connection).expect("requeue stop"),
            1,
        );
        let (event_id, base_revision, status): (String, i64, String) = connection
            .query_row(
                "SELECT event_id, base_revision, status FROM outbox WHERE event_type = 'time.stop'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("pending stop");
        assert_ne!(event_id, "old-stop");
        assert_eq!(base_revision, 0);
        assert_eq!(status, "pending");
        assert!(has_time_stop_intent(&connection, "time-legacy").expect("stop intent"));
    }

    #[test]
    fn stale_workspace_candidate_accepts_keep_plan_revision_and_bypass_global_churn() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status, last_error)
                 VALUES ('old-candidate', 'daily_candidates.accept', ?1, '2026-07-22T00:30:38Z', 11404, 'conflict',
                   'XINMO_REVISION_CONFLICT: 服务端状态已更新，请合并最新快照后重试')",
                params![json!({
                    "candidateIds": ["candidate-one"],
                    "expectedPlanRevision": 2
                })
                .to_string()],
            )
            .expect("insert candidate conflict");

        assert_eq!(
            requeue_stale_workspace_candidate_accept_conflicts(&mut connection)
                .expect("requeue candidate acceptance"),
            1,
        );
        let (event_id, payload, base_revision, status): (String, String, i64, String) = connection
            .query_row(
                "SELECT event_id, payload, base_revision, status FROM outbox
                 WHERE event_type = 'daily_candidates.accept'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("pending candidate acceptance");
        assert_ne!(event_id, "old-candidate");
        assert_eq!(base_revision, 0);
        assert_eq!(status, "pending");
        assert_eq!(
            serde_json::from_str::<Value>(&payload).expect("candidate payload")
                ["expectedPlanRevision"],
            2,
        );
    }

    #[test]
    fn gateway_http_errors_are_actionable_without_echoing_response_bodies() {
        assert_eq!(
            gateway_http_error(StatusCode::UNAUTHORIZED, None),
            "Gateway 认证失败（401）：请重新保存正确的 Gateway Token"
        );
        assert_eq!(
            gateway_http_error(StatusCode::NOT_FOUND, None),
            "Gateway 未找到心魔同步接口（404）：请确认 ClawMate 插件已启用"
        );
        assert!(actionable_stored_error(
            "XINMO_OBSERVER_PROTOCOL_MISMATCH: Observer protocol version is not supported".into()
        )
        .contains("重新运行 npx @clawmate/clawmate"));
        assert_eq!(
            actionable_gateway_error(
                "INVALID_REQUEST",
                "Unsupported Xinmo observer method",
            ),
            "远端 OpenClaw Gateway 仍在运行旧版 ClawMate 插件，不支持随机问候测试；请在 Gateway 所在服务器更新插件并重启 Gateway",
        );
    }

    fn snapshot_json() -> Value {
        json!({
            "revision": 7,
            "workspaceRevision": 7,
            "deviceRevision": 1,
            "effectiveDate": "2026-07-10",
            "coverage": {
                "objectives": { "status": "complete" },
                "keyResults": { "status": "complete" },
                "projects": { "status": "complete" },
                "tasks": { "status": "complete" },
                "dailyCandidates": { "status": "complete" },
                "classificationJobs": { "status": "complete" },
                "recommendations": { "status": "complete" },
                "currentTimeEntry": { "status": "complete" }
            },
            "workspaceId": "personal",
            "planningAgentId": "main",
            "objectives": [{
                "id": "objective-1",
                "title": "发布心魔",
                "description": "完成可用闭环",
                "status": "active",
                "weight": 1,
                "revision": 3,
                "updatedAt": "2026-07-10T10:00:00Z",
                "providerRef": { "provider": "feishu", "externalUrl": "https://applink.feishu.cn/client/okr/objective?objective_id=objective-1" }
            }],
            "keyResults": [{
                "id": "kr-1",
                "objectiveId": "objective-1",
                "title": "完成桌面 MVP",
                "status": "active",
                "progress": 0.6,
                "weight": 1,
                "dueAt": "2026-07-31T23:59:59Z",
                "revision": 4,
                "updatedAt": "2026-07-10T10:00:00Z",
                "providerRef": { "provider": "feishu", "externalUrl": "https://applink.feishu.cn/client/okr/key-result?key_result_id=kr-1" }
            }],
            "projects": [{
                "id": "project-1", "title": "桌面项目", "status": "active", "primaryKeyResultId": "kr-1",
                "supportingKeyResultIds": [], "feishuTaskListId": "list-1", "revision": 1, "updatedAt": "2026-07-10T10:00:00Z"
            }],
            "tasks": [{
                "id": "task-1",
                "title": "验证 OKR 同步",
                "status": "todo",
                "priority": 3,
                "tier": "frog",
                "dueAt": "2026-07-11T10:00:00Z",
                "estimatedPomodoros": 2,
                "completedPomodoros": 1,
                "objectiveId": "objective-1",
                "keyResultId": "kr-1",
                "projectId": "project-1",
                "classification": { "status": "classified", "confidence": 0.9, "reason": "匹配项目", "locked": false },
                "origin": { "type": "feishu", "channel": "task" },
                "codexThreadId": "019f7487-788d-71c1-b883-2a65c3c78274",
                "workflowState": "awaiting_acceptance",
                "acceptanceCriteria": ["从心魔返回原 Codex 主任务"],
                "acceptanceEvidence": ["深链回归通过"],
                "revision": 5,
                "updatedAt": "2026-07-10T10:00:00Z",
                "providerRef": { "provider": "feishu", "externalUrl": "https://applink.feishu.cn/client/todo/detail?guid=task-1" }
            }],
            "dailyCandidates": [{
                "id": "candidate-1", "date": "2026-07-10", "kind": "existing_task", "status": "pending",
                "taskId": "task-1", "keyResultId": "kr-1", "projectId": "project-1", "reason": "优先完成", "score": 90,
                "estimatedPomodoros": 2, "generatedByAgentId": "main", "revision": 1, "updatedAt": "2026-07-10T10:00:00Z"
            }],
            "classificationJobs": [],
            "recommendations": [],
            "currentTimeEntry": null,
            "dailyPlan": {
                "id": "daily-1",
                "date": "2026-07-10",
                "taskIds": ["task-1"],
                "note": "完成同步验证",
                "revision": 2,
                "createdAt": "2026-07-10T08:00:00Z",
                "updatedAt": "2026-07-10T10:00:00Z"
            },
            "dailySummary": {
                "date": "2026-07-10",
                "planned": 1,
                "completed": 0,
                "completionRate": 0,
                "overdue": 0,
                "unfinished": 1,
                "trackedSeconds": 1500,
                "plannedTaskIds": ["task-1"],
                "completedTaskIds": []
            },
            "activitySummaries": [{
                "id": "activity-1",
                "revision": 1,
                "createdAt": "2026-07-10T09:30:00Z",
                "updatedAt": "2026-07-10T09:30:00Z",
                "taskId": "task-1",
                "capturedAt": "2026-07-10T09:30:00Z",
                "category": "development",
                "applications": ["Code"],
                "alignment": "aligned",
                "confidence": 0.9,
                "note": "正在执行今日计划"
            }],
            "supervisionSchedule": {
                "id": "supervision-schedule",
                "revision": 3,
                "createdAt": "2026-07-10T08:00:00Z",
                "updatedAt": "2026-07-10T10:00:00Z",
                "timezone": "Asia/Shanghai",
                "agentId": "main",
                "delivery": { "channel": "last", "to": "chat-42" },
                "slots": [{
                    "id": "morning",
                    "enabled": true,
                    "cron": "30 8 * * *",
                    "jobId": "cron-morning",
                    "status": "idle",
                    "nextRunAt": "2026-07-11T00:30:00Z"
                }],
                "scheduler": { "available": true, "enabled": true },
                "lastAppliedAt": "2026-07-10T10:00:00Z",
                "lastRefreshedAt": "2026-07-10T10:00:00Z"
            },
            "gamification": {
                "affinity": 12,
                "level": "初识",
                "currentStreak": 2,
                "longestStreak": 5,
                "totalCompletedTasks": 8,
                "totalFocusSeconds": 7200,
                "achievements": [{
                    "id": "first-frog",
                    "title": "第一只青蛙",
                    "unlockedAt": "2026-07-10T09:00:00Z"
                }]
            },
            "companion": {
                "stage": "破冰",
                "willpowerLevel": "初识",
                "mode": "neutral",
                "moodLine": "今天也一起往前走。",
                "message": "先挑最重要的三件。",
                "messages": [{
                    "id": "presence-1",
                    "source": "break",
                    "text": "刚才那轮很扎实，起来走走吧。",
                    "createdAt": "2026-07-10T10:00:00Z"
                }],
                "selfiePath": "/tmp/xinmo-selfie.png",
                "overdueFrogs": 1
            },
            "supervision": {
                "enabled": true,
                "captureIntervalMinutes": 20,
                "snoozedUntil": null
            }
        })
    }

    #[test]
    fn legacy_gateway_tasks_default_missing_planning_metadata() {
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize legacy snapshot");
        let task = snapshot.tasks.first().expect("snapshot task");
        assert_eq!(task.planned_start_at, None);
        assert_eq!(task.planned_end_at, None);
        assert!(task.blocked_by_task_ids.is_empty());
        assert!(task.related_task_ids.is_empty());
        assert_eq!(task.codex_project_id, None);
    }

    #[test]
    fn snapshot_persists_task_planning_metadata() {
        let mut value = snapshot_json();
        let task = value["tasks"][0].as_object_mut().expect("task object");
        task.insert("plannedStartAt".into(), json!("2026-08-24T00:00:00.000Z"));
        task.insert("plannedEndAt".into(), json!("2026-08-26T23:59:59.000Z"));
        task.insert("blockedByTaskIds".into(), json!(["task-dependency"]));
        task.insert("relatedTaskIds".into(), json!(["task-related"]));
        task.insert("codexProjectId".into(), json!("codex-project-clawmate"));
        let snapshot: GatewaySnapshot =
            serde_json::from_value(value).expect("deserialize snapshot");
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");
        let task = load_task(&connection, "task-1")
            .expect("load task")
            .expect("persisted task");
        assert_eq!(
            task.planned_start_at.as_deref(),
            Some("2026-08-24T00:00:00.000Z")
        );
        assert_eq!(task.blocked_by_task_ids, vec!["task-dependency"]);
        assert_eq!(task.related_task_ids, vec!["task-related"]);
        assert_eq!(
            task.codex_project_id.as_deref(),
            Some("codex-project-clawmate")
        );
    }

    #[test]
    fn snapshot_preserves_the_local_project_of_an_existing_codex_session() {
        let mut initial_value = snapshot_json();
        initial_value["tasks"][0]["codexProjectId"] = json!("codex-project-original");
        let initial: GatewaySnapshot =
            serde_json::from_value(initial_value).expect("deserialize initial snapshot");
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        apply_snapshot(&mut connection, &initial).expect("apply initial snapshot");

        connection
            .execute(
                "UPDATE tasks SET codex_project_id = 'codex-project-local' WHERE id = 'task-1'",
                [],
            )
            .expect("record local project binding");

        let mut changed_value = snapshot_json();
        changed_value["tasks"][0]["codexProjectId"] = json!("codex-project-other-device");
        changed_value["tasks"][0]["revision"] = json!(6);
        let changed: GatewaySnapshot =
            serde_json::from_value(changed_value).expect("deserialize changed snapshot");
        apply_snapshot(&mut connection, &changed).expect("apply changed snapshot");

        let task = load_task(&connection, "task-1")
            .expect("load task")
            .expect("persisted task");
        assert_eq!(
            task.codex_project_id.as_deref(),
            Some("codex-project-local")
        );
    }

    #[test]
    fn snapshot_persists_goals_and_task_links() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");

        apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");

        let objective_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM objectives", [], |row| row.get(0))
            .expect("count objectives");
        let key_result_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM key_results", [], |row| row.get(0))
            .expect("count key results");
        let links: (Option<String>, Option<String>, Option<String>, Option<String>, String, String) = connection
            .query_row(
                "SELECT objective_id, key_result_id, project_id, external_url, classification_status, tier FROM tasks WHERE id = 'task-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
            )
            .expect("load task links");
        let codex_workflow: (Option<String>, Option<String>, String, String) = connection
            .query_row(
                "SELECT codex_thread_id, workflow_state, acceptance_criteria, acceptance_evidence FROM tasks WHERE id = 'task-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("load Codex workflow");
        let objective_url: Option<String> = connection
            .query_row(
                "SELECT external_url FROM objectives WHERE id = 'objective-1'",
                [],
                |row| row.get(0),
            )
            .expect("load objective url");
        let key_result_url: Option<String> = connection
            .query_row(
                "SELECT external_url FROM key_results WHERE id = 'kr-1'",
                [],
                |row| row.get(0),
            )
            .expect("load key result url");
        let daily_plan_tasks: String = connection
            .query_row(
                "SELECT task_ids FROM daily_plans WHERE date = '2026-07-10'",
                [],
                |row| row.get(0),
            )
            .expect("load daily plan");
        let activity_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM activity_summaries", [], |row| {
                row.get(0)
            })
            .expect("count activity summaries");
        let schedule_payload: String = connection
            .query_row(
                "SELECT payload FROM supervision_schedules WHERE id = 'default'",
                [],
                |row| row.get(0),
            )
            .expect("load supervision schedule");
        let schedule: DesktopSupervisionSchedule =
            serde_json::from_str(&schedule_payload).expect("parse supervision schedule");

        assert_eq!(objective_count, 1);
        assert_eq!(key_result_count, 1);
        assert_eq!(links.0.as_deref(), Some("objective-1"));
        assert_eq!(links.1.as_deref(), Some("kr-1"));
        assert_eq!(links.2.as_deref(), Some("project-1"));
        assert_eq!(links.4, "classified");
        assert_eq!(links.5, "frog");
        assert_eq!(
            codex_workflow.0.as_deref(),
            Some("019f7487-788d-71c1-b883-2a65c3c78274")
        );
        assert_eq!(codex_workflow.1.as_deref(), Some("awaiting_acceptance"));
        assert_eq!(codex_workflow.2, "[\"从心魔返回原 Codex 主任务\"]");
        assert_eq!(codex_workflow.3, "[\"深链回归通过\"]");
        assert_eq!(
            links.3.as_deref(),
            Some("https://applink.feishu.cn/client/todo/detail?guid=task-1")
        );
        assert_eq!(
            objective_url.as_deref(),
            Some("https://applink.feishu.cn/client/okr/objective?objective_id=objective-1")
        );
        assert_eq!(
            key_result_url.as_deref(),
            Some("https://applink.feishu.cn/client/okr/key-result?key_result_id=kr-1")
        );
        assert_eq!(daily_plan_tasks, "[\"task-1\"]");
        assert_eq!(activity_count, 1);
        assert_eq!(schedule.revision, 3);
        assert_eq!(schedule.slots[0].job_id.as_deref(), Some("cron-morning"));
        assert_eq!(schedule.to.as_deref(), Some("chat-42"));
        let gamification: DesktopGamification = serde_json::from_str(
            &connection
                .query_row(
                    "SELECT payload FROM gamification_state WHERE id = 'default'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .expect("load gamification payload"),
        )
        .expect("parse gamification payload");
        let companion: DesktopCompanion = serde_json::from_str(
            &connection
                .query_row(
                    "SELECT payload FROM companion_state WHERE id = 'default'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .expect("load companion payload"),
        )
        .expect("parse companion payload");
        assert_eq!(gamification.affinity, 12);
        assert_eq!(gamification.achievements.len(), 1);
        assert_eq!(companion.stage, "破冰");
        assert_eq!(companion.overdue_frogs, 1);
        assert_eq!(companion.messages.len(), 1);
        assert_eq!(companion.messages[0].source, "break");
        assert_eq!(
            connection
                .query_row("SELECT COUNT(*) FROM projects", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            connection
                .query_row("SELECT COUNT(*) FROM daily_candidates", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            setting(&connection, "sync.workspace_id")
                .unwrap()
                .as_deref(),
            Some("personal")
        );
    }

    #[test]
    fn snapshot_preserves_task_origin_created_at() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let mut value = snapshot_json();
        value["tasks"][0]["createdAt"] = json!("2026-07-10T08:00:00Z");
        value["tasks"][0]["updatedAt"] = json!("2026-07-11T10:00:00Z");
        value["tasks"][0]["origin"]["createdAt"] = json!("2026-07-09T23:30:00Z");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(value).expect("deserialize snapshot");

        apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");

        let origin_created_at: String = connection
            .query_row(
                "SELECT origin_created_at FROM tasks WHERE id = 'task-1'",
                [],
                |row| row.get(0),
            )
            .expect("load task origin timestamp");
        assert_eq!(origin_created_at, "2026-07-09T23:30:00Z");
    }

    #[test]
    fn gateway_snapshot_defaults_legacy_tasks_without_priority() {
        let mut value = snapshot_json();
        value["tasks"][0]
            .as_object_mut()
            .expect("task object")
            .remove("priority");

        let snapshot: GatewaySnapshot =
            serde_json::from_value(value).expect("deserialize legacy task");

        assert_eq!(snapshot.tasks[0].priority, 1);
    }

    #[test]
    fn snapshot_collapses_unambiguous_local_and_feishu_task_duplicates() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let mut value = snapshot_json();
        let local_id = "task_salary_local";
        let remote_id = "9197f159-47f4-4dd9-8372-73c9aafc6506";
        let mut local = value["tasks"][0].clone();
        local["id"] = json!(local_id);
        local["title"] = json!("把薪资个税计算口径搞清楚");
        local["description"] = json!("写清工资薪金累计预扣法的输入项与计算顺序，并用一张脱敏工资样例复算到工资单。若有差异，明确缺失的是社保、公积金、专项附加扣除、奖金计税方式还是历史累计数据。");
        local["createdAt"] = json!("2026-07-22T01:42:13Z");
        local["updatedAt"] = json!("2026-07-22T01:42:13Z");
        local["priority"] = json!(2);
        local["providerRef"] = json!({ "provider": "local", "externalId": local_id });
        let mut remote = local.clone();
        remote["id"] = json!(remote_id);
        remote["description"] = json!("写清工资薪金累计预扣法，并用一张脱敏工资样例复算到工资单；差异需定位到社保、公积金、专项附加扣除、奖金计税或历史累计数据。");
        remote["createdAt"] = json!("2026-07-22T01:43:01Z");
        remote["updatedAt"] = json!("2026-07-22T01:43:01Z");
        remote["priority"] = json!(1);
        remote["providerRef"] = json!({
            "provider": "feishu",
            "externalId": remote_id,
            "externalUrl": format!("https://applink.feishu.cn/client/todo/detail?guid={remote_id}")
        });
        value["tasks"] = json!([local, remote]);
        value["recommendations"] = json!([]);
        value["dailyPlan"]["taskIds"] = json!([local_id, remote_id]);
        value["dailySummary"]["plannedTaskIds"] = json!([local_id, remote_id]);
        let snapshot: GatewaySnapshot =
            serde_json::from_value(value).expect("deserialize duplicate snapshot");

        let aliases = apply_snapshot(&mut connection, &snapshot).expect("apply duplicate snapshot");

        let (count, id, priority, provider, external_url, linked_provider): (
            i64,
            String,
            i64,
            String,
            String,
            Option<String>,
        ) = connection
            .query_row(
                "SELECT COUNT(*), id, priority, provider, external_url, linked_provider FROM tasks
                     WHERE title = '把薪资个税计算口径搞清楚'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .expect("load merged task");
        assert_eq!(count, 1);
        assert_eq!(id, local_id);
        assert_eq!(priority, 2);
        assert_eq!(provider, "local");
        assert_eq!(linked_provider.as_deref(), Some("feishu"));
        assert!(external_url.ends_with(remote_id));
        assert_eq!(
            connection
                .query_row(
                    "SELECT task_ids FROM daily_plans WHERE date = '2026-07-10'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .expect("load remapped plan"),
            format!("[\"{local_id}\"]"),
        );
        assert!(aliases
            .iter()
            .any(|alias| { alias.local_id == remote_id && alias.provider_id == local_id }));
    }

    #[test]
    fn snapshot_keeps_same_title_tasks_when_duplicate_evidence_is_weak() {
        let value = snapshot_json();
        let mut local = value["tasks"][0].clone();
        local["id"] = json!("task_weekly_local");
        local["title"] = json!("每周复盘");
        local["description"] = json!("复盘本周项目交付、风险和下周计划。");
        local["createdAt"] = json!("2026-07-22T01:00:00Z");
        local["providerRef"] = json!({ "provider": "local", "externalId": "task_weekly_local" });
        let mut remote = local.clone();
        remote["id"] = json!("remote_weekly");
        remote["description"] = json!("复盘另一条业务线的销售数据。");
        remote["createdAt"] = json!("2026-07-22T01:20:00Z");
        remote["providerRef"] = json!({ "provider": "feishu", "externalId": "remote_weekly" });
        let tasks = vec![
            serde_json::from_value(local).expect("local task"),
            serde_json::from_value(remote).expect("remote task"),
        ];

        assert_eq!(merge_logical_gateway_tasks(&tasks).0.len(), 2);
    }

    #[test]
    fn snapshot_recovers_acknowledged_task_with_orphan_pending_flag() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let initial: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("initial snapshot");
        apply_snapshot(&mut connection, &initial).expect("seed snapshot");
        connection.execute(
            "UPDATE tasks SET status = 'todo', workflow_state = NULL, codex_thread_id = NULL,
             revision = 3, sync_state = 'pending' WHERE id = 'task-1'", [],
        ).expect("seed acknowledged task with stale pending flag");
        let mut value = snapshot_json();
        value["tasks"][0]["revision"] = json!(8);
        value["tasks"][0]["status"] = json!("in_progress");
        value["tasks"][0]["workflowState"] = json!("executing");
        value["tasks"][0]["codexThreadId"] = json!("external-codex-thread");
        let snapshot = serde_json::from_value(value).expect("updated snapshot");
        apply_snapshot(&mut connection, &snapshot).expect("receive remote execution");
        let task = load_task(&connection, "task-1").unwrap().unwrap();
        assert_eq!(task.revision, 8);
        assert_eq!(task.status, "in_progress");
        assert_eq!(task.workflow_state.as_deref(), Some("executing"));
        assert_eq!(task.codex_thread_id.as_deref(), Some("external-codex-thread"));
        assert_eq!(task.sync_state, "synced");
    }

    #[test]
    fn snapshot_preserves_tasks_with_pending_local_intents() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
        apply_snapshot(&mut connection, &snapshot).expect("apply initial snapshot");
        let timestamp = now_iso();
        connection
            .execute(
                "UPDATE tasks SET title = '本地刚修改的标题', sync_state = 'pending'
                 WHERE id = 'task-1'",
                [],
            )
            .expect("edit existing task");
        connection
            .execute(
                "INSERT INTO tasks
                 (id, title, status, priority, completed_pomodoros, provider, revision, updated_at, sync_state)
                 VALUES ('local-new', '本地刚创建的任务', 'todo', 1, 0, 'local', 1, ?1, 'pending'),
                        ('candidate-task-candidate-1', '刚接受的 AI 候选', 'todo', 1, 0, 'local', 1, ?1, 'pending')",
                params![timestamp],
            )
            .expect("create local tasks");
        connection
            .execute(
                "INSERT INTO outbox
                 (event_id, event_type, payload, created_at, base_revision, status)
                 VALUES ('pending-update', 'task.update', ?1, ?3, 7, 'pending'),
                        ('pending-create', 'task.create', ?2, ?3, 7, 'pending'),
                        ('pending-candidate', 'daily_candidates.accept', ?4, ?3, 7, 'pending')",
                params![
                    json!({ "taskId": "task-1", "title": "本地刚修改的标题" }).to_string(),
                    json!({ "taskId": "local-new", "title": "本地刚创建的任务" }).to_string(),
                    timestamp,
                    json!({ "candidateIds": ["candidate-1"] }).to_string(),
                ],
            )
            .expect("insert task intents");

        apply_snapshot(&mut connection, &snapshot).expect("apply stale task data");

        let existing = load_task(&connection, "task-1")
            .expect("query edited task")
            .expect("edited task remains");
        let created = load_task(&connection, "local-new")
            .expect("query created task")
            .expect("created task remains");
        let candidate = load_task(&connection, "candidate-task-candidate-1")
            .expect("query accepted candidate task")
            .expect("accepted candidate task remains");
        assert_eq!(existing.title, "本地刚修改的标题");
        assert_eq!(existing.sync_state, "pending");
        assert_eq!(created.title, "本地刚创建的任务");
        assert_eq!(created.sync_state, "pending");
        assert_eq!(candidate.title, "刚接受的 AI 候选");
        assert_eq!(candidate.sync_state, "pending");
    }

    #[test]
    fn partial_task_snapshot_preserves_the_complete_cached_collection() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
        apply_snapshot(&mut connection, &snapshot).expect("apply complete snapshot");
        let mut partial_value = snapshot_json();
        partial_value["revision"] = json!(8);
        partial_value["workspaceRevision"] = json!(8);
        partial_value["coverage"]["tasks"] = json!({
            "status": "partial",
            "providerErrors": [{
                "provider": "feishu",
                "code": "FEISHU_TIMEOUT",
                "message": "飞书读取超时"
            }]
        });
        partial_value["tasks"] = json!([]);
        let partial: GatewaySnapshot =
            serde_json::from_value(partial_value).expect("deserialize partial snapshot");

        apply_snapshot(&mut connection, &partial).expect("apply partial snapshot");

        assert!(load_task(&connection, "task-1")
            .expect("query cached task")
            .is_some());
        let coverage = setting(&connection, "sync.coverage")
            .expect("read coverage")
            .expect("coverage setting");
        assert!(coverage.contains("FEISHU_TIMEOUT"));
    }

    #[test]
    fn older_snapshot_cannot_roll_back_a_newer_local_revision() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
        apply_snapshot(&mut connection, &snapshot).expect("apply initial snapshot");
        connection
            .execute(
                "UPDATE tasks SET title = '来自较新快照的标题' WHERE id = 'task-1'",
                [],
            )
            .expect("seed newer task state");
        write_setting(&connection, "sync.base_revision", "8").expect("seed newer revision");

        let aliases = apply_snapshot(&mut connection, &snapshot).expect("ignore older snapshot");

        let task = load_task(&connection, "task-1")
            .expect("query task")
            .expect("task remains");
        assert!(aliases.is_empty());
        assert_eq!(task.title, "来自较新快照的标题");
        assert_eq!(
            setting(&connection, "sync.base_revision")
                .expect("read revision")
                .as_deref(),
            Some("8"),
        );
    }

    #[test]
    fn snapshot_does_not_restore_a_timer_with_a_pending_stop_intent() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                 VALUES ('stop-intent', 'time.stop', ?1, '2026-07-18T00:00:00Z', 7, 'pending')",
                params![json!({
                    "timeEntryId": "time-legacy",
                    "stoppedAt": "2026-07-18T00:00:00Z"
                }).to_string()],
            )
            .expect("insert stop intent");
        let mut value = snapshot_json();
        value["currentTimeEntry"] = json!({
            "id": "time-legacy",
            "taskId": "task-1",
            "description": "制定OKR并梳理WordRhyme项目",
            "project": null,
            "startedAt": "2026-07-17T09:08:56Z",
            "stoppedAt": null,
            "durationSeconds": null,
            "revision": 1,
            "createdAt": "2026-07-17T09:08:56Z",
            "updatedAt": "2026-07-17T09:08:56Z",
            "providerRef": { "provider": "local" }
        });
        let snapshot: GatewaySnapshot =
            serde_json::from_value(value).expect("deserialize snapshot");

        apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");

        let active_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM time_entries WHERE stopped_at IS NULL",
                [],
                |row| row.get(0),
            )
            .expect("count active timers");
        assert_eq!(active_count, 0);
        assert!(has_time_stop_intent(&connection, "time-legacy").expect("stop intent"));
    }

    #[test]
    fn snapshot_does_not_restore_a_hidden_remote_task() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute(
                "INSERT INTO hidden_tasks (task_id, provider, hidden_at)
                 VALUES ('task-1', 'feishu', ?1)",
                params![now_iso()],
            )
            .expect("hide remote task");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");

        apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");

        assert!(load_task(&connection, "task-1")
            .expect("query hidden task")
            .is_none());
    }

    #[test]
    fn snapshot_does_not_restore_a_task_with_a_local_delete_intent() {
        for status in ["pending", "conflict"] {
            let mut connection = Connection::open_in_memory().expect("open database");
            init_database(&connection).expect("initialize database");
            let snapshot: GatewaySnapshot =
                serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
            apply_snapshot(&mut connection, &snapshot).expect("apply initial snapshot");
            assert!(load_task(&connection, "task-1")
                .expect("query initial task")
                .is_some());
            connection
                .execute(
                    "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                     VALUES (?1, 'task.delete', ?2, '2026-07-19T00:00:00Z', 7, ?3)",
                    params![
                        format!("delete-intent-{status}"),
                        json!({ "taskId": "task-1", "expectedRevision": 4, "confirmed": true }).to_string(),
                        status,
                    ],
                )
                .expect("insert task delete intent");

            apply_snapshot(&mut connection, &snapshot).expect("apply stale snapshot");

            assert!(load_task(&connection, "task-1")
                .expect("query deleted task")
                .is_none());
            assert_eq!(
                connection
                    .query_row(
                        "SELECT COUNT(*) FROM recommendations WHERE task_id = 'task-1'",
                        [],
                        |row| row.get::<_, i64>(0),
                    )
                    .expect("count deleted task recommendations"),
                0,
            );
        }
    }

    #[test]
    fn stale_snapshot_does_not_replace_a_daily_plan_with_local_intent() {
        for status in ["pending", "conflict"] {
            let mut connection = Connection::open_in_memory().expect("open database");
            init_database(&connection).expect("initialize database");
            let mut value = snapshot_json();
            let mut second_task = value["tasks"][0].clone();
            second_task["id"] = json!("task-2");
            second_task["title"] = json!("完成心魔应用");
            value["tasks"]
                .as_array_mut()
                .expect("snapshot tasks")
                .push(second_task);
            let snapshot: GatewaySnapshot =
                serde_json::from_value(value).expect("deserialize snapshot");
            apply_snapshot(&mut connection, &snapshot).expect("apply initial snapshot");
            connection
                .execute(
                    "UPDATE daily_plans SET task_ids = '[\"task-1\",\"task-2\"]',
                       note = '本地刚保存的计划', revision = 3, sync_state = ?1
                     WHERE date = '2026-07-10'",
                    params![status],
                )
                .expect("save local daily plan");
            connection
                .execute(
                    "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                     VALUES (?1, 'daily_plan.update', ?2, '2026-07-10T10:01:00Z', 0, ?3)",
                    params![
                        format!("local-plan-{status}"),
                        json!({
                            "date": "2026-07-10",
                            "taskIds": ["task-1", "task-2"],
                            "note": "本地刚保存的计划"
                        })
                        .to_string(),
                        status,
                    ],
                )
                .expect("insert local daily plan intent");

            apply_snapshot(&mut connection, &snapshot).expect("apply stale snapshot");

            let (task_ids, note, revision, sync_state): (String, String, i64, String) = connection
                .query_row(
                    "SELECT task_ids, note, revision, sync_state FROM daily_plans
                     WHERE date = '2026-07-10'",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .expect("load preserved plan");
            assert_eq!(task_ids, "[\"task-1\",\"task-2\"]");
            assert_eq!(note, "本地刚保存的计划");
            assert_eq!(revision, 3);
            assert_eq!(sync_state, status);
        }
    }

    #[test]
    fn pending_candidate_acceptance_protects_its_local_plan_for_new_and_legacy_payloads() {
        for payload in [
            json!({ "candidateIds": ["candidate-1"], "date": "2026-07-10" }),
            json!({ "candidateIds": ["candidate-1"] }),
        ] {
            let mut connection = Connection::open_in_memory().expect("open database");
            init_database(&connection).expect("initialize database");
            let snapshot: GatewaySnapshot =
                serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
            apply_snapshot(&mut connection, &snapshot).expect("apply initial snapshot");
            connection
                .execute(
                    "UPDATE daily_plans SET task_ids = '[\"task-1\",\"candidate-task-candidate-1\"]',
                       revision = 2, sync_state = 'pending'
                     WHERE date = '2026-07-10'",
                    [],
                )
                .expect("save optimistic candidate plan");
            connection
                .execute(
                    "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                     VALUES ('candidate-plan', 'daily_candidates.accept', ?1,
                       '2026-07-10T10:01:00Z', 0, 'pending')",
                    params![payload.to_string()],
                )
                .expect("insert candidate acceptance");

            apply_snapshot(&mut connection, &snapshot).expect("apply stale snapshot");

            let (task_ids, revision, sync_state): (String, i64, String) = connection
                .query_row(
                    "SELECT task_ids, revision, sync_state FROM daily_plans WHERE date = '2026-07-10'",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .expect("load protected candidate plan");
            assert_eq!(task_ids, "[\"task-1\",\"candidate-task-candidate-1\"]");
            assert_eq!(revision, 2);
            assert_eq!(sync_state, "pending");
        }
    }

    #[test]
    fn matching_gateway_schedule_repairs_a_revision_conflict_after_timeout() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");
        let remote = snapshot
            .supervision_schedule
            .as_ref()
            .expect("gateway schedule");
        let local = DesktopSupervisionSchedule {
            revision: 2,
            timezone: remote.timezone.clone(),
            agent_id: remote.agent_id.clone(),
            channel: remote.delivery.channel.clone(),
            to: remote.delivery.to.clone(),
            account: remote.delivery.account.clone(),
            slots: remote
                .slots
                .iter()
                .map(|slot| DesktopSupervisionScheduleSlot {
                    id: slot.id.clone(),
                    enabled: slot.enabled,
                    cron: slot.cron.clone(),
                    job_id: None,
                    status: "not_deployed".into(),
                    next_run_at: None,
                    last_run_at: None,
                    last_error: None,
                })
                .collect(),
            scheduler: DesktopSupervisionScheduler {
                available: false,
                enabled: None,
                next_wake_at: None,
            },
            last_applied_at: None,
            last_refreshed_at: None,
            last_error: Some("连接 OpenClaw Gateway 超时".into()),
            sync_state: "conflict".into(),
        };
        connection
            .execute(
                "INSERT INTO supervision_schedules (id, payload, revision, updated_at, sync_state)
                 VALUES ('default', ?1, 2, ?2, 'conflict')
                 ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, revision = excluded.revision,
                   updated_at = excluded.updated_at, sync_state = 'conflict'",
                params![serde_json::to_string(&local).unwrap(), now_iso()],
            )
            .expect("insert conflicted schedule");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, attempts, last_error, status)
                 VALUES ('schedule-timeout-retry', 'supervision_schedule.apply', '{}', ?1, 1,
                   'XINMO_REVISION_CONFLICT: 监督日程已更新，请刷新后重试', 'conflict')",
                params![now_iso()],
            )
            .expect("insert schedule conflict");

        apply_snapshot(&mut connection, &snapshot).expect("apply matching snapshot");

        let (payload, sync_state): (String, String) = connection
            .query_row(
                "SELECT payload, sync_state FROM supervision_schedules WHERE id = 'default'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("load repaired schedule");
        let repaired: DesktopSupervisionSchedule =
            serde_json::from_str(&payload).expect("parse repaired schedule");
        assert_eq!(sync_state, "synced");
        assert_eq!(repaired.revision, remote.revision);
        assert_eq!(repaired.slots[0].job_id.as_deref(), Some("cron-morning"));
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_id = 'schedule-timeout-retry'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0,
        );
    }

    #[test]
    fn task_create_ack_remaps_focus_and_pending_local_references() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM tasks", [])
            .expect("clear tasks");
        let timestamp = now_iso();
        connection.execute(
            "INSERT INTO tasks
             (id, title, status, priority, completed_pomodoros, provider, revision, updated_at, sync_state)
             VALUES ('local-task', '验证 OKR 同步', 'todo', 1, 0, 'local', 1, ?1, 'pending')",
            params![timestamp],
        ).expect("insert local task");
        connection
            .execute(
                "INSERT INTO focus_sessions
             (id, task_id, task_title, started_at, status, updated_at)
             VALUES ('focus-local', 'local-task', '验证 OKR 同步', ?1, 'paused', ?1)",
                params![timestamp],
            )
            .expect("insert focus session");
        connection
            .execute(
                "INSERT INTO daily_plans (date, task_ids, revision, updated_at, sync_state)
             VALUES ('2026-07-13', '[\"local-task\"]', 1, ?1, 'pending')",
                params![timestamp],
            )
            .expect("insert daily plan");
        connection
            .execute(
                "INSERT INTO outbox (event_id, event_type, payload, created_at, status)
             VALUES ('create-local', 'task.create', '{\"taskId\":\"local-task\"}', ?1, 'pending')",
                params![timestamp],
            )
            .expect("insert create event");
        connection.execute(
            "INSERT INTO outbox (event_id, event_type, payload, created_at, status)
             VALUES ('complete-local', 'task.complete', '{\"taskId\":\"local-task\"}', ?1, 'pending')",
            params![timestamp],
        ).expect("insert follow-up event");
        crate::persist_pomodoro_runtime(
            &connection,
            &crate::PomodoroRuntime {
                session_id: Some("focus-local".into()),
                phase: "focus".into(),
                status: "paused".into(),
                remaining_seconds: 1491,
                total_seconds: 1500,
                task_id: Some("local-task".into()),
                completed_focus_sessions: 0,
                last_tick_at: None,
            },
        )
        .expect("persist focus runtime");

        let mut task = snapshot_json()["tasks"][0].clone();
        task["id"] = Value::String("provider-task".into());
        let acknowledgement: EventAcknowledgement = serde_json::from_value(json!({
            "eventId": "create-local",
            "status": "applied",
            "clientTaskId": "local-task",
            "task": task
        }))
        .expect("deserialize acknowledgement");

        let aliases = apply_acknowledgements(&mut connection, &[acknowledgement])
            .expect("apply acknowledgement");

        assert_eq!(
            aliases,
            vec![TaskIdAlias {
                local_id: "local-task".into(),
                provider_id: "provider-task".into(),
            }]
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT task_id FROM focus_sessions WHERE id = 'focus-local'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "provider-task"
        );
        assert_eq!(
            crate::load_pomodoro_runtime(&connection)
                .unwrap()
                .task_id
                .as_deref(),
            Some("provider-task")
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT payload FROM outbox WHERE event_id = 'complete-local'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "{\"taskId\":\"provider-task\"}"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT task_ids FROM daily_plans WHERE date = '2026-07-13'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "[\"provider-task\"]"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM tasks WHERE id = 'local-task'",
                    [],
                    |row| row.get::<_, i64>(0)
                )
                .unwrap(),
            0
        );
    }

    #[test]
    fn candidate_accept_ack_remaps_multiple_tasks_and_follow_up_intents() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM tasks", [])
            .expect("clear tasks");
        let timestamp = now_iso();
        connection.execute(
            "INSERT INTO tasks
             (id, title, status, priority, completed_pomodoros, provider, revision, updated_at, sync_state)
             VALUES ('candidate-task-one', '候选一', 'todo', 1, 0, 'local', 1, ?1, 'pending'),
                    ('candidate-task-two', '候选二', 'todo', 1, 0, 'local', 1, ?1, 'pending')",
            params![timestamp],
        ).expect("insert candidate tasks");
        connection.execute(
            "INSERT INTO daily_plans (date, task_ids, revision, updated_at, sync_state)
             VALUES ('2026-07-22', '[\"candidate-task-one\",\"candidate-task-two\"]', 1, ?1, 'pending')",
            params![timestamp],
        ).expect("insert candidate plan");
        connection.execute(
            "INSERT INTO outbox (event_id, event_type, payload, created_at, status)
             VALUES ('candidate-accept', 'daily_candidates.accept', '{}', ?1, 'pending'),
                    ('follow-one', 'task.update', '{\"taskId\":\"candidate-task-one\"}', ?1, 'pending'),
                    ('follow-two', 'task.complete', '{\"taskId\":\"candidate-task-two\"}', ?1, 'pending')",
            params![timestamp],
        ).expect("insert candidate events");
        let mut first = snapshot_json()["tasks"][0].clone();
        first["id"] = Value::String("provider-one".into());
        let mut second = snapshot_json()["tasks"][0].clone();
        second["id"] = Value::String("provider-two".into());
        let acknowledgement: EventAcknowledgement = serde_json::from_value(json!({
            "eventId": "candidate-accept",
            "status": "applied",
            "taskAliases": [
                { "clientTaskId": "candidate-task-one", "task": first },
                { "clientTaskId": "candidate-task-two", "task": second }
            ]
        }))
        .expect("deserialize candidate acknowledgement");

        let aliases = apply_acknowledgements(&mut connection, &[acknowledgement])
            .expect("apply candidate aliases");

        assert_eq!(aliases.len(), 2);
        assert_eq!(
            connection
                .query_row(
                    "SELECT task_ids FROM daily_plans WHERE date = '2026-07-22'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "[\"provider-one\",\"provider-two\"]",
        );
        assert_eq!(
            connection.query_row(
                "SELECT json_extract(payload, '$.taskId') FROM outbox WHERE event_id = 'follow-one'",
                [],
                |row| row.get::<_, String>(0),
            ).unwrap(),
            "provider-one",
        );
        assert_eq!(
            connection.query_row(
                "SELECT json_extract(payload, '$.taskId') FROM outbox WHERE event_id = 'follow-two'",
                [],
                |row| row.get::<_, String>(0),
            ).unwrap(),
            "provider-two",
        );
    }

    #[test]
    fn snapshot_repairs_an_orphaned_paused_focus_by_unique_task_title() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute("DELETE FROM tasks", [])
            .expect("clear tasks");
        let timestamp = now_iso();
        connection
            .execute(
                "INSERT INTO focus_sessions
             (id, task_id, task_title, started_at, status, updated_at)
             VALUES ('focus-orphan', 'deleted-local-task', '验证 OKR 同步', ?1, 'paused', ?1)",
                params![timestamp],
            )
            .expect("insert orphaned focus");
        crate::persist_pomodoro_runtime(
            &connection,
            &crate::PomodoroRuntime {
                session_id: Some("focus-orphan".into()),
                phase: "focus".into(),
                status: "paused".into(),
                remaining_seconds: 1491,
                total_seconds: 1500,
                task_id: Some("deleted-local-task".into()),
                completed_focus_sessions: 0,
                last_tick_at: None,
            },
        )
        .expect("persist orphaned runtime");
        let snapshot: GatewaySnapshot =
            serde_json::from_value(snapshot_json()).expect("deserialize snapshot");

        let aliases = apply_snapshot(&mut connection, &snapshot).expect("apply snapshot");

        assert_eq!(
            aliases,
            vec![TaskIdAlias {
                local_id: "deleted-local-task".into(),
                provider_id: "task-1".into(),
            }]
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT task_id FROM focus_sessions WHERE id = 'focus-orphan'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .unwrap(),
            "task-1"
        );
        assert_eq!(
            crate::load_pomodoro_runtime(&connection)
                .unwrap()
                .task_id
                .as_deref(),
            Some("task-1")
        );
    }

    #[test]
    fn legacy_snapshot_defaults_new_goal_arrays() {
        let mut payload = snapshot_json();
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("objectives");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("keyResults");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("projects");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("dailyCandidates");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("classificationJobs");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("dailyPlan");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("dailySummary");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("activitySummaries");
        payload
            .as_object_mut()
            .expect("snapshot object")
            .remove("supervisionSchedule");
        payload["tasks"][0]
            .as_object_mut()
            .expect("snapshot task")
            .remove("completedPomodoros");

        let snapshot: GatewaySnapshot =
            serde_json::from_value(payload).expect("deserialize legacy snapshot");

        assert!(snapshot.objectives.is_empty());
        assert!(snapshot.key_results.is_empty());
        assert!(snapshot.projects.is_empty());
        assert!(snapshot.daily_candidates.is_empty());
        assert!(snapshot.classification_jobs.is_empty());
        assert!(snapshot.daily_plan.is_none());
        assert!(snapshot.daily_summary.is_none());
        assert!(snapshot.activity_summaries.is_empty());
        assert!(snapshot.supervision_schedule.is_none());
        assert_eq!(snapshot.tasks[0].completed_pomodoros, 0);
    }

    #[test]
    fn task_edit_events_are_forwarded_to_observer() {
        let update = OutboxEvent {
            event_id: "update-1".into(),
            event_type: "task.update".into(),
            payload: json!({
                "taskId": "task-1",
                "title": "更新后的任务",
                "description": null,
                "priority": 3,
                "dueAt": null,
                "objectiveId": null,
                "keyResultId": null,
                "estimatedPomodoros": 2,
                "expectedRevision": 4,
            }),
            created_at: "2026-07-10T10:00:00Z".into(),
            base_revision: 7,
        };
        let delete = OutboxEvent {
            event_id: "delete-1".into(),
            event_type: "task.delete".into(),
            payload: json!({ "taskId": "task-1", "expectedRevision": 5, "confirmed": true }),
            created_at: "2026-07-10T10:01:00Z".into(),
            base_revision: 8,
        };
        let daily_plan = OutboxEvent {
            event_id: "plan-1".into(),
            event_type: "daily_plan.update".into(),
            payload: json!({
                "date": "2026-07-10",
                "taskIds": ["task-1"],
                "note": "完成同步",
                "expectedRevision": 0
            }),
            created_at: "2026-07-10T10:02:00Z".into(),
            base_revision: 8,
        };

        assert_eq!(
            action_event(&update, "device-1")
                .and_then(|event| event.pointer("/action/type").cloned()),
            Some(json!("task.update")),
        );
        assert_eq!(
            action_event(&delete, "device-1")
                .and_then(|event| event.pointer("/action/type").cloned()),
            Some(json!("task.delete")),
        );
        assert_eq!(
            action_event(&daily_plan, "device-1")
                .and_then(|event| event.pointer("/action/type").cloned()),
            Some(json!("daily_plan.update")),
        );
    }
}

/// Fallback tick for snapshot pulls and for retries that outlive a wake signal.
/// Local mutations no longer wait for it — they signal `SYNC_WAKE` directly.
const SYNC_FALLBACK_TICK: StdDuration = StdDuration::from_secs(15);

/// Delay applied after a wake signal so a burst of local edits — accepting five
/// candidates, reordering a plan — leaves as one batch instead of five sends.
const SYNC_WAKE_COALESCE: StdDuration = StdDuration::from_secs(1);

/// Persists a scheduled-sync failure so the dashboard can report a stalled
/// queue. Best-effort: if the database itself is unavailable there is nowhere
/// left to record the fact, and the next attempt will fail the same way.
fn record_scheduler_error(app: &AppHandle, error: &str) {
    let state = app.state::<AppState>();
    let Ok(connection) = state.db.lock() else {
        return;
    };
    let _ = write_setting(&connection, "sync.last_error", error);
}

pub(crate) fn spawn_sync_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            // Sync before waiting, so launching the app still pulls a snapshot
            // immediately instead of sitting out a fallback tick first.
            if let Err(error) = sync_once(&app, false).await {
                // `record_failure` and `record_preflight_failure` already persist
                // the common cases. Writing here too covers the paths that return
                // early — a scheduled failure must never be invisible, because
                // the header chip is the only place the user learns about it.
                record_scheduler_error(&app, &error);
            }
            // A signal raised while the sync above was running is not lost:
            // `Notify` holds one permit, so `notified()` returns immediately and
            // the coalescing delay batches whatever else the user just did.
            tokio::select! {
                _ = super::SYNC_WAKE.notified() => {
                    tokio::time::sleep(SYNC_WAKE_COALESCE).await;
                }
                _ = tokio::time::sleep(SYNC_FALLBACK_TICK) => {}
            }
        }
    });
}

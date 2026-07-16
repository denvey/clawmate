use std::collections::HashSet;
use std::time::Duration as StdDuration;

use chrono::{Duration, Utc};
use keyring::Entry;
use reqwest::{Client, StatusCode};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use super::{
    normalize_capture_interval_minutes, now_iso, remap_task_references, setting, write_setting,
    AppState, DesktopGamification, DesktopGamificationAchievement, DesktopSupervisionSchedule,
    DesktopSupervisionScheduleSlot, DesktopSupervisionScheduler, TaskIdAlias,
};

const KEYRING_SERVICE: &str = "ai.xinmo.desktop.gateway";
const TOKEN_SAVED_SETTING: &str = "sync.token_saved";
const TOKEN_PREVIEW_SETTING: &str = "sync.token_preview";
const OBSERVER_PROTOCOL_VERSION: &str = "2";
const MAX_OUTBOX_BATCH: usize = 100;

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

#[derive(Clone)]
struct OutboxEvent {
    event_id: String,
    event_type: String,
    payload: Value,
    created_at: String,
    base_revision: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayProviderRef {
    provider: String,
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTask {
    id: String,
    title: String,
    description: Option<String>,
    status: String,
    priority: i64,
    due_at: Option<String>,
    estimated_pomodoros: Option<i64>,
    completed_pomodoros: i64,
    objective_id: Option<String>,
    key_result_id: Option<String>,
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    classification: Option<GatewayTaskClassification>,
    #[serde(default)]
    origin: Option<GatewayTaskOrigin>,
    revision: i64,
    updated_at: String,
    provider_ref: Option<GatewayProviderRef>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTaskClassification {
    status: String,
    confidence: Option<f64>,
    reason: Option<String>,
    #[serde(default)]
    locked: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayTaskOrigin {
    #[serde(rename = "type")]
    kind: String,
    agent_id: Option<String>,
    channel: Option<String>,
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
struct GatewaySnapshot {
    revision: i64,
    #[serde(default)]
    workspace_id: Option<String>,
    #[serde(default)]
    planning_agent_id: Option<String>,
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
struct EventAcknowledgement {
    event_id: String,
    status: String,
    #[serde(default)]
    client_task_id: Option<String>,
    #[serde(default)]
    task: Option<GatewayTask>,
    error: Option<EventError>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PushActionsPayload {
    acknowledgements: Vec<EventAcknowledgement>,
    snapshot: GatewaySnapshot,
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
    })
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
                    if let Some(task_id) = payload.get("taskId").and_then(Value::as_str) {
                        transaction
                            .execute(
                                "UPDATE tasks SET sync_state = 'conflict' WHERE id = ?1",
                                params![task_id],
                            )
                            .map_err(|error| error.to_string())?;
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

fn apply_snapshot(
    connection: &mut Connection,
    snapshot: &GatewaySnapshot,
) -> Result<Vec<TaskIdAlias>, String> {
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;

    transaction
        .execute("DELETE FROM key_results", [])
        .map_err(|error| error.to_string())?;
    transaction
        .execute("DELETE FROM objectives", [])
        .map_err(|error| error.to_string())?;
    for objective in &snapshot.objectives {
        let provider = objective
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        transaction.execute(
            "INSERT INTO objectives (id, title, description, status, weight, provider, external_url, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![objective.id, objective.title, objective.description, objective.status,
                objective.weight, provider, objective.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), objective.revision, objective.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    for key_result in &snapshot.key_results {
        let provider = key_result
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        transaction.execute(
            "INSERT INTO key_results (id, objective_id, title, status, progress, weight, due_at, provider, external_url, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![key_result.id, key_result.objective_id, key_result.title, key_result.status,
                key_result.progress, key_result.weight, key_result.due_at, provider,
                key_result.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), key_result.revision, key_result.updated_at],
        ).map_err(|error| error.to_string())?;
    }

    transaction
        .execute("DELETE FROM projects", [])
        .map_err(|error| error.to_string())?;
    for project in &snapshot.projects {
        transaction.execute(
            "INSERT INTO projects (id, title, description, status, primary_key_result_id, supporting_key_result_ids, due_at, feishu_task_list_id, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'synced')",
            params![project.id, project.title, project.description, project.status, project.primary_key_result_id,
                serde_json::to_string(&project.supporting_key_result_ids).unwrap_or_else(|_| "[]".into()),
                project.due_at, project.feishu_task_list_id, project.revision, project.updated_at],
        ).map_err(|error| error.to_string())?;
    }

    let aliases = reconcile_active_focus_task_aliases(&transaction, snapshot)?;

    let conflict_ids = {
        let mut statement = transaction
            .prepare("SELECT id FROM tasks WHERE sync_state = 'conflict'")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<HashSet<_>, _>>()
            .map_err(|error| error.to_string())?
    };
    let mut server_ids = HashSet::new();
    for task in &snapshot.tasks {
        server_ids.insert(task.id.clone());
        if conflict_ids.contains(&task.id) {
            continue;
        }
        let provider = task
            .provider_ref
            .as_ref()
            .map(|item| item.provider.as_str())
            .unwrap_or("gateway");
        transaction.execute(
            "INSERT INTO tasks (id, title, description, status, priority, due_at, estimated_pomodoros, completed_pomodoros, objective_id, key_result_id, project_id, classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_agent_id, origin_channel, origin_created_at, provider, external_url, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, 'synced')
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
               status = excluded.status, priority = excluded.priority,
               due_at = excluded.due_at, estimated_pomodoros = excluded.estimated_pomodoros,
               completed_pomodoros = excluded.completed_pomodoros, objective_id = excluded.objective_id,
               key_result_id = excluded.key_result_id, project_id = excluded.project_id,
               classification_status = excluded.classification_status,
               classification_confidence = excluded.classification_confidence,
               classification_reason = excluded.classification_reason,
               classification_locked = excluded.classification_locked,
               origin_type = excluded.origin_type, origin_agent_id = excluded.origin_agent_id,
               origin_channel = excluded.origin_channel, origin_created_at = excluded.origin_created_at,
               provider = excluded.provider,
               external_url = excluded.external_url,
               revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'synced'",
            params![task.id, task.title, task.description, task.status, task.priority, task.due_at,
                task.estimated_pomodoros, task.completed_pomodoros, task.objective_id,
                task.key_result_id, task.project_id,
                task.classification.as_ref().map(|item| item.status.as_str()).unwrap_or(if task.key_result_id.is_some() { "classified" } else { "unclassified" }),
                task.classification.as_ref().and_then(|item| item.confidence),
                task.classification.as_ref().and_then(|item| item.reason.as_deref()),
                task.classification.as_ref().is_some_and(|item| item.locked),
                task.origin.as_ref().map(|item| item.kind.as_str()).unwrap_or("migration"),
                task.origin.as_ref().and_then(|item| item.agent_id.as_deref()),
                task.origin.as_ref().and_then(|item| item.channel.as_deref()),
                task.updated_at, provider, task.provider_ref.as_ref().and_then(|item| item.external_url.as_deref()), task.revision, task.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    let local_ids = {
        let mut statement = transaction
            .prepare("SELECT id FROM tasks WHERE sync_state != 'conflict'")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?
    };
    for id in local_ids.into_iter().filter(|id| !server_ids.contains(id)) {
        transaction
            .execute("DELETE FROM tasks WHERE id = ?1", params![id])
            .map_err(|error| error.to_string())?;
    }

    transaction
        .execute("DELETE FROM daily_candidates", [])
        .map_err(|error| error.to_string())?;
    for candidate in &snapshot.daily_candidates {
        transaction.execute(
            "INSERT INTO daily_candidates (id, date, kind, status, task_id, proposed_title, objective_id, key_result_id, project_id, reason, score, estimated_pomodoros, generated_by_agent_id, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![candidate.id, candidate.date, candidate.kind, candidate.status, candidate.task_id, candidate.proposed_title,
                candidate.objective_id, candidate.key_result_id, candidate.project_id, candidate.reason, candidate.score,
                candidate.estimated_pomodoros, candidate.generated_by_agent_id, candidate.revision, candidate.updated_at],
        ).map_err(|error| error.to_string())?;
    }
    transaction
        .execute("DELETE FROM classification_jobs", [])
        .map_err(|error| error.to_string())?;
    for job in &snapshot.classification_jobs {
        transaction.execute(
            "INSERT INTO classification_jobs (id, task_id, status, attempts, next_attempt_at, last_error, revision, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![job.id, job.task_id, job.status, job.attempts, job.next_attempt_at, job.last_error, job.revision, job.updated_at],
        ).map_err(|error| error.to_string())?;
    }

    transaction
        .execute("DELETE FROM recommendations", [])
        .map_err(|error| error.to_string())?;
    for recommendation in &snapshot.recommendations {
        transaction.execute(
            "INSERT INTO recommendations (task_id, score, reasons, suggested_pomodoros, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![recommendation.task.id, recommendation.score.total, serde_json::to_string(&recommendation.reasons).unwrap_or_else(|_| "[]".into()), recommendation.suggested_pomodoros, now_iso()],
        ).map_err(|error| error.to_string())?;
    }

    if let Some(summary) = &snapshot.daily_summary {
        if let Some(plan) = &snapshot.daily_plan {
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
    if !schedule_conflict {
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
    if !has_local_focus_session {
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
    write_setting(
        &transaction,
        "sync.base_revision",
        &snapshot.revision.to_string(),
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
    let delay_seconds = (2_i64.pow(max_attempts.min(8) as u32)).min(300);
    write_setting(connection, "sync.last_error", error)?;
    write_setting(
        connection,
        "sync.next_retry_at",
        &(Utc::now() + Duration::seconds(delay_seconds)).to_rfc3339(),
    )
}

pub(crate) async fn sync_once(app: &AppHandle, force: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let (config, events, next_retry_at) = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        (
            read_config(&connection)?,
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
    let token = read_token_with_timeout(config.device_id.clone()).await?;
    {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_token_metadata(&connection, token.as_deref())?;
    }
    let client = Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?;
    let base_params = json!({ "agentId": config.agent_id, "workspaceId": config.workspace_id, "device": device_payload(&config) });
    let action_events = events
        .iter()
        .filter_map(|event| action_event(event, &config.device_id))
        .collect::<Vec<_>>();
    let mut activity_events = events
        .iter()
        .filter_map(|event| activity_event(event, &config.device_id))
        .collect::<Vec<_>>();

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
            let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
            let mut aliases = apply_acknowledgements(&mut connection, &response.acknowledgements)?;
            aliases.extend(apply_snapshot(&mut connection, &response.snapshot)?);
            drop(connection);
            remap_activity_events(&mut activity_events, &aliases);
            remap_in_memory_focus(&state, &aliases);
            received_snapshot = true;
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
    result
}

#[tauri::command]
pub(crate) async fn sync_now(app: AppHandle) -> Result<(), String> {
    sync_once(&app, true).await
}

#[tauri::command]
pub(crate) async fn discard_sync_conflicts(app: AppHandle) -> Result<(), String> {
    {
        let state = app.state::<AppState>();
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        if !read_config(&connection)?.enabled {
            return Err("请先启用 Gateway 同步".into());
        }
        connection
            .execute("DELETE FROM outbox WHERE status = 'conflict'", [])
            .map_err(|error| error.to_string())?;
        connection
            .execute(
                "UPDATE tasks SET sync_state = 'synced' WHERE sync_state = 'conflict'",
                [],
            )
            .map_err(|error| error.to_string())?;
        connection
            .execute(
                "UPDATE daily_plans SET sync_state = 'synced' WHERE sync_state = 'conflict'",
                [],
            )
            .map_err(|error| error.to_string())?;
        connection
            .execute(
                "UPDATE supervision_schedules SET sync_state = 'synced' WHERE sync_state = 'conflict'",
                [],
            )
            .map_err(|error| error.to_string())?;
    }
    sync_once(&app, true).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::init_database;

    #[test]
    fn token_preview_exposes_only_a_small_fixed_summary() {
        assert_eq!(token_preview("abcd1234567890wxyz"), "abcd••••••••wxyz");
        assert_eq!(token_preview("short"), "••••••••");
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
    }

    fn snapshot_json() -> Value {
        json!({
            "revision": 7,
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
                "dueAt": "2026-07-11T10:00:00Z",
                "estimatedPomodoros": 2,
                "completedPomodoros": 1,
                "objectiveId": "objective-1",
                "keyResultId": "kr-1",
                "projectId": "project-1",
                "classification": { "status": "classified", "confidence": 0.9, "reason": "匹配项目", "locked": false },
                "origin": { "type": "feishu", "channel": "task" },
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
            "supervision": {
                "enabled": true,
                "captureIntervalMinutes": 20,
                "snoozedUntil": null
            }
        })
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
        let links: (Option<String>, Option<String>, Option<String>, Option<String>, String) = connection
            .query_row(
                "SELECT objective_id, key_result_id, project_id, external_url, classification_status FROM tasks WHERE id = 'task-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .expect("load task links");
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
            payload: json!({ "taskId": "task-1", "expectedRevision": 5 }),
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

pub(crate) fn spawn_sync_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            for _ in 0..30 {
                super::tokio_sleep().await;
            }
            let _ = sync_once(&app, false).await;
        }
    });
}

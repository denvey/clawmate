mod codex_controller;
mod ai_observation;
use ai_observation::{AiSession, AiSessionRuntime, AiTaskRuntime};
mod sync;
mod vision;

use std::{
    collections::{HashMap, HashSet},
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::Duration,
};

use chrono::{DateTime, Local, TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Rect, State,
};
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;

use codex_controller::{
    CodexController, CodexControllerSnapshot, CodexProjectWorkspace,
};

#[cfg(target_os = "macos")]
use core_graphics::access::ScreenCaptureAccess;
#[cfg(target_os = "macos")]
use std::os::unix::fs::PermissionsExt;
#[cfg(target_os = "macos")]
use tauri_nspanel::{
    tauri_panel, CollectionBehavior, ManagerExt as PanelManagerExt, PanelLevel, StyleMask,
    WebviewWindowExt,
};

#[cfg(target_os = "macos")]
tauri_panel! {
    panel!(PetPanel {
        config: {
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

/// Wakes the sync scheduler as soon as a local mutation lands in the outbox, so
/// a queued action does not wait out the fallback tick. There is exactly one
/// scheduler per process, so a process-global signal keeps `enqueue` free of an
/// `AppState` parameter it would otherwise have to thread through 26 call sites.
/// Signalling while a write transaction is still open is safe: `AppState::db`
/// is a single mutex-guarded connection, so a woken sync blocks on that mutex
/// until the transaction commits and can never observe a partial batch.
pub(crate) static SYNC_WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();

pub(crate) struct AppState {
    pub(crate) db: Mutex<Connection>,
    pub(crate) sync_gate: tokio::sync::Mutex<()>,
    codex: CodexController,
    pomodoro: Mutex<PomodoroRuntime>,
    capture_generation: AtomicU64,
    capture_active: AtomicBool,
    capture_countdown_seconds: AtomicI64,
    capture_permission_requested: AtomicBool,
    capture_failure_notified: AtomicBool,
}

const MIN_CAPTURE_INTERVAL_MINUTES: i64 = 1;
const MAX_CAPTURE_INTERVAL_MINUTES: i64 = 60;
const MAX_TASK_IMAGE_BYTES: usize = 15 * 1024 * 1024;
const MAX_TASK_IMAGE_DIMENSION: u32 = 12_000;
const MAX_TASK_IMAGE_PIXELS: u64 = 40_000_000;
const MAX_TASK_IMAGE_ATTACHMENTS: i64 = 4;

pub(crate) fn normalize_capture_interval_minutes(value: i64) -> i64 {
    value.clamp(MIN_CAPTURE_INTERVAL_MINUTES, MAX_CAPTURE_INTERVAL_MINUTES)
}

fn capture_countdown_snapshot(active: bool, seconds: i64) -> Option<i64> {
    active.then(|| seconds.max(0))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopTask {
    id: String,
    title: String,
    lifecycle_stage: String,
    captured_text: Option<String>,
    captured_at: Option<String>,
    archived_at: Option<String>,
    description: Option<String>,
    status: String,
    priority: i64,
    tier: String,
    due_at: Option<String>,
    planned_start_at: Option<String>,
    planned_end_at: Option<String>,
    blocked_by_task_ids: Vec<String>,
    related_task_ids: Vec<String>,
    completed_at: Option<String>,
    estimated_pomodoros: Option<i64>,
    completed_pomodoros: i64,
    objective_id: Option<String>,
    key_result_id: Option<String>,
    project_id: Option<String>,
    classification_status: String,
    classification_confidence: Option<f64>,
    classification_reason: Option<String>,
    classification_locked: bool,
    origin_type: String,
    origin_agent_id: Option<String>,
    origin_channel: Option<String>,
    codex_thread_id: Option<String>,
    ai_session: Option<AiSession>,
    codex_project_id: Option<String>,
    workflow_state: Option<String>,
    acceptance_criteria: Vec<String>,
    acceptance_evidence: Vec<String>,
    review_note: Option<String>,
    accepted_at: Option<String>,
    accepted_by: Option<String>,
    acceptance_source: Option<String>,
    acceptance_note: Option<String>,
    acceptance_history: Vec<Value>,
    attachments: Vec<TaskAttachment>,
    provider: String,
    external_url: Option<String>,
    linked_provider: Option<String>,
    revision: i64,
    sync_state: String,
}

impl DesktopTask {
    fn ai_binding(&self) -> Option<AiSession> {
        self.ai_session.clone().or_else(|| self.codex_thread_id.as_ref().map(|session_id| AiSession { provider: "codex".into(), session_id: session_id.clone() }))
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskAttachment {
    id: String,
    task_id: String,
    kind: String,
    mime_type: String,
    file_name: Option<String>,
    local_path: String,
    sha256: String,
    width: u32,
    height: u32,
    source: String,
    created_at: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopTaskUpdate {
    expected_revision: i64,
    title: String,
    description: Option<String>,
    priority: i64,
    due_at: Option<String>,
    #[serde(default)]
    planned_start_at: Option<Option<String>>,
    #[serde(default)]
    planned_end_at: Option<Option<String>>,
    #[serde(default)]
    blocked_by_task_ids: Option<Vec<String>>,
    #[serde(default)]
    related_task_ids: Option<Vec<String>>,
    estimated_pomodoros: Option<i64>,
    objective_id: Option<String>,
    key_result_id: Option<String>,
    project_id: Option<String>,
    #[serde(default)]
    codex_project_id: Option<Option<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InboxPromotionInput {
    expected_revision: i64,
    title: String,
    description: Option<String>,
    #[serde(default)]
    acceptance_criteria: Vec<String>,
    #[serde(default)]
    add_to_today: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CodexProject {
    id: String,
    name: String,
    workspace_path: String,
    created_at: String,
    updated_at: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopProject {
    id: String,
    title: String,
    description: Option<String>,
    status: String,
    primary_key_result_id: String,
    supporting_key_result_ids: Vec<String>,
    due_at: Option<String>,
    feishu_task_list_id: Option<String>,
    revision: i64,
    sync_state: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopDailyCandidate {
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
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopKeyResult {
    id: String,
    objective_id: String,
    title: String,
    status: String,
    progress: f64,
    weight: f64,
    due_at: Option<String>,
    provider: String,
    external_url: Option<String>,
    revision: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopObjective {
    id: String,
    title: String,
    description: Option<String>,
    status: String,
    weight: f64,
    provider: String,
    external_url: Option<String>,
    revision: i64,
    key_results: Vec<DesktopKeyResult>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopTimeEntry {
    id: String,
    focus_session_id: Option<String>,
    task_id: Option<String>,
    description: String,
    project: Option<String>,
    started_at: String,
    elapsed_seconds: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopDailyPlan {
    date: String,
    task_ids: Vec<String>,
    note: Option<String>,
    revision: i64,
    sync_state: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopDailySummary {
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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopActivitySummary {
    id: String,
    focus_session_id: Option<String>,
    task_id: Option<String>,
    captured_at: String,
    category: String,
    applications: Vec<String>,
    alignment: String,
    confidence: f64,
    note: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SupervisionDeviationAlert {
    activity_id: String,
    focus_session_id: String,
    task_id: Option<String>,
    task_title: String,
    detected_at: String,
    note: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopFocusSegment {
    id: String,
    started_at: String,
    stopped_at: Option<String>,
    duration_seconds: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopFocusSession {
    id: String,
    task_id: String,
    task_title: String,
    started_at: String,
    ended_at: Option<String>,
    status: String,
    outcome: Option<String>,
    accumulated_seconds: i64,
    segments: Vec<DesktopFocusSegment>,
    activity_summaries: Vec<DesktopActivitySummary>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Recommendation {
    task_id: String,
    score: f64,
    reasons: Vec<String>,
    suggested_pomodoros: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PomodoroSnapshot {
    session_id: Option<String>,
    phase: String,
    status: String,
    remaining_seconds: i64,
    total_seconds: i64,
    task_id: Option<String>,
    completed_focus_sessions: i64,
}

#[derive(Clone, Serialize, Deserialize)]
struct PomodoroRuntime {
    session_id: Option<String>,
    phase: String,
    status: String,
    remaining_seconds: i64,
    total_seconds: i64,
    task_id: Option<String>,
    completed_focus_sessions: i64,
    last_tick_at: Option<i64>,
}

impl Default for PomodoroRuntime {
    fn default() -> Self {
        Self {
            session_id: None,
            phase: "focus".into(),
            status: "idle".into(),
            remaining_seconds: 25 * 60,
            total_seconds: 25 * 60,
            task_id: None,
            completed_focus_sessions: 0,
            last_tick_at: None,
        }
    }
}

impl PomodoroRuntime {
    fn refresh(&mut self, now: i64) -> Option<String> {
        if self.status != "running" {
            return None;
        }
        let last = self.last_tick_at.unwrap_or(now);
        let elapsed = (now - last).max(0);
        self.last_tick_at = Some(now);
        self.remaining_seconds = (self.remaining_seconds - elapsed).max(0);
        if self.remaining_seconds > 0 {
            return None;
        }

        let finished_phase = self.phase.clone();
        let finished_focus = self.phase == "focus";
        if finished_focus {
            self.completed_focus_sessions += 1;
            let long_break = self.completed_focus_sessions % 4 == 0;
            self.phase = if long_break {
                "long_break"
            } else {
                "short_break"
            }
            .into();
            self.total_seconds = if long_break { 15 * 60 } else { 5 * 60 };
        } else {
            self.phase = "focus".into();
            self.total_seconds = 25 * 60;
        }
        self.remaining_seconds = self.total_seconds;
        self.status = "idle".into();
        self.last_tick_at = None;
        if finished_focus {
            self.session_id = None;
            self.task_id = None;
        }
        Some(finished_phase)
    }

    fn snapshot(&self) -> PomodoroSnapshot {
        PomodoroSnapshot {
            session_id: self.session_id.clone(),
            phase: self.phase.clone(),
            status: self.status.clone(),
            remaining_seconds: self.remaining_seconds,
            total_seconds: self.total_seconds,
            task_id: self.task_id.clone(),
            completed_focus_sessions: self.completed_focus_sessions,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FocusSessionState {
    id: Option<String>,
    phase: String,
    status: String,
    remaining_seconds: i64,
    total_seconds: i64,
    task_id: Option<String>,
    task_title: Option<String>,
    elapsed_seconds: i64,
    completed_focus_sessions: i64,
    supervision_status: String,
    next_capture_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SupervisionState {
    enabled: bool,
    capture_interval_minutes: i64,
    next_capture_at: Option<String>,
    countdown_seconds: Option<i64>,
    last_summary: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSupervisionScheduleSlot {
    id: String,
    enabled: bool,
    cron: String,
    job_id: Option<String>,
    status: String,
    next_run_at: Option<String>,
    last_run_at: Option<String>,
    last_error: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSupervisionScheduler {
    available: bool,
    enabled: Option<bool>,
    next_wake_at: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSupervisionSchedule {
    revision: i64,
    timezone: String,
    agent_id: String,
    channel: String,
    to: Option<String>,
    account: Option<String>,
    slots: Vec<DesktopSupervisionScheduleSlot>,
    scheduler: DesktopSupervisionScheduler,
    last_applied_at: Option<String>,
    last_refreshed_at: Option<String>,
    last_error: Option<String>,
    sync_state: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopGamificationAchievement {
    id: String,
    title: String,
    unlocked_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopGamification {
    affinity: i64,
    level: String,
    current_streak: i64,
    longest_streak: i64,
    total_completed_tasks: i64,
    total_focus_seconds: i64,
    achievements: Vec<DesktopGamificationAchievement>,
}

/// 心魔角色在桌面的露面状态（沿 gamification 快照通道下发，只读缓存）。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopCompanionMessage {
    id: String,
    source: String,
    text: String,
    created_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopCompanion {
    stage: String,
    willpower_level: String,
    mode: String,
    mood_line: String,
    message: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    messages: Vec<DesktopCompanionMessage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    selfie_path: Option<String>,
    overdue_frogs: i64,
    /// Task the companion's line points at, so the card can open it. Optional:
    /// neutral moods anchor to nothing, and older snapshots omit it entirely.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    anchor_task_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SupervisionScheduleSlotInput {
    id: String,
    enabled: bool,
    cron: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SupervisionScheduleUpdate {
    timezone: String,
    agent_id: String,
    channel: String,
    to: Option<String>,
    account: Option<String>,
    slots: Vec<SupervisionScheduleSlotInput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncState {
    provider: String,
    pending_events: i64,
    conflict_events: i64,
    last_synced_at: Option<String>,
    /// Last automatic-sync failure, so Today can report a stalled queue instead
    /// of showing a pending count that never moves.
    last_error: Option<String>,
    /// When automatic retries resume. Present only while backoff is active.
    next_retry_at: Option<String>,
    coverage: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProductivityDataSources {
    revision: i64,
    updated_at: String,
    okr_mode: String,
    task_mode: String,
    task_scope: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardState {
    workspace_id: String,
    planning_agent_id: String,
    data_sources: ProductivityDataSources,
    tasks: Vec<DesktopTask>,
    inbox_items: Vec<DesktopTask>,
    archived_inbox_items: Vec<DesktopTask>,
    task_runtimes: Vec<AiTaskRuntime>,
    ai_sessions: Vec<AiSessionRuntime>,
    codex_controller: CodexControllerSnapshot,
    codex_projects: Vec<CodexProject>,
    projects: Vec<DesktopProject>,
    daily_candidates: Vec<DesktopDailyCandidate>,
    goals: Vec<DesktopObjective>,
    daily_plan: Option<DesktopDailyPlan>,
    daily_summary: DesktopDailySummary,
    activity_summaries: Vec<DesktopActivitySummary>,
    focus_session: FocusSessionState,
    recent_focus_sessions: Vec<DesktopFocusSession>,
    legacy_time_entry: Option<DesktopTimeEntry>,
    recommendations: Vec<Recommendation>,
    recovery_notice: Option<String>,
    supervision: SupervisionState,
    supervision_schedule: DesktopSupervisionSchedule,
    gamification: Option<DesktopGamification>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    companion: Option<DesktopCompanion>,
    sync: SyncState,
}

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn unix_seconds() -> i64 {
    Utc::now().timestamp()
}

fn allowed_feishu_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    ["feishu.cn", "larksuite.com", "larkoffice.com"]
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !allowed_feishu_url(&url) {
        return Err("这个飞书链接无效，无法安全打开".into());
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("open")
            .arg(&url)
            .status()
            .map_err(|error| format!("无法打开飞书链接: {error}"))?;
        if !status.success() {
            return Err("无法打开飞书链接，请检查飞书或默认浏览器".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("当前版本暂不支持打开外部链接".into())
    }
}

fn codex_thread_url(value: &str) -> Result<String, String> {
    let thread_id =
        Uuid::parse_str(value.trim()).map_err(|_| "Codex 任务 ID 无效，请重新绑定".to_string())?;
    Ok(format!("codex://threads/{thread_id}"))
}

fn codex_new_thread_url(prompt: &str, workspace: &Path) -> Result<String, String> {
    let workspace = workspace
        .to_str()
        .ok_or_else(|| "Codex 项目路径不是有效文本".to_string())?;
    let mut url = reqwest::Url::parse("codex://new")
        .map_err(|error| format!("无法创建 Codex 新会话链接: {error}"))?;
    url.query_pairs_mut()
        .append_pair("prompt", prompt)
        .append_pair("path", workspace);
    Ok(url.to_string())
}

fn open_codex_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg(url)
            .status()
            .map_err(|error| format!("无法打开 Codex: {error}"))?;
        if !status.success() {
            return Err("无法打开 Codex，请确认本机已安装 Codex App".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = url;
        Err("当前版本暂不支持在此系统打开 Codex 任务".into())
    }
}

#[tauri::command]
fn open_codex_thread(thread_id: String) -> Result<(), String> {
    let url = codex_thread_url(&thread_id)?;
    open_codex_url(&url)
}

#[tauri::command]
fn confirm_ai_session(app: AppHandle, provider: String, session_id: String, expected_updated_at: String, state: State<'_, AppState>) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    ai_observation::consume(&connection, &app.path().app_data_dir().map_err(|error| error.to_string())?)?;
    ai_observation::confirm_session(&connection, &AiSession { provider, session_id },
        &load_tasks(&connection)?, &state.codex.snapshot(), &expected_updated_at)
}

fn ai_hook_helper(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|error| error.to_string())?;
    let helper = root.join("ai-events/xinmo-ai-hooks.cjs");
    fs::create_dir_all(helper.parent().unwrap()).map_err(|error| error.to_string())?;
    let content = include_str!("../../../../bin/xinmo-ai-hooks.cjs");
    if fs::read(&helper).ok().as_deref() != Some(content.as_bytes()) {
        let temporary = helper.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        fs::write(&temporary, content).map_err(|error| error.to_string())?;
        if let Ok(metadata) = fs::metadata(&helper) {
            fs::set_permissions(&temporary, metadata.permissions()).map_err(|error| error.to_string())?;
        }
        fs::rename(&temporary, &helper).map_err(|error| error.to_string())?;
    }
    Ok(helper)
}

#[tauri::command]
fn install_ai_hooks(app: AppHandle, provider: String) -> Result<Value, String> {
    if !matches!(provider.as_str(), "codex" | "claude-code") { return Err("AI 来源无效".into()); }
    let helper = ai_hook_helper(&app)?;
    let node = ["node", "/opt/homebrew/bin/node", "/usr/local/bin/node"]
        .into_iter().find(|binary| Command::new(binary).arg("--version").output().is_ok_and(|output| output.status.success()))
        .ok_or_else(|| "安装 AI 钩子需要本机 Node.js；请安装后重试".to_string())?;
    let output = Command::new(node).arg(helper).arg("install").arg(provider)
        .arg(app.path().app_data_dir().map_err(|error| error.to_string())?)
        .output().map_err(|error| error.to_string())?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).chars().take(1000).collect()); }
    serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())
}

fn quote_shell(value: &str) -> String { format!("'{}'", value.replace('\'', "'\\''")) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiLaunchResult { task: DesktopTask, command: String, opened: bool, directory_known: bool }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiSessionLaunchResult { command: String, opened: bool, directory_known: bool }

fn claude_session_command(connection: &Connection, session_id: String) -> Result<(String, bool), String> {
    let binding = AiSession { provider: "claude-code".into(), session_id };
    let workspace = ai_observation::observed_session_cwd(connection, &binding)?
        .map(PathBuf::from).filter(|path| path.is_dir());
    let command = format!("claude --resume {}", quote_shell(&binding.session_id));
    Ok((workspace.as_ref().map(|path| format!("cd {} && {command}", quote_shell(&path.to_string_lossy()))).unwrap_or(command), workspace.is_some()))
}

#[tauri::command]
fn open_claude_session(app: AppHandle, session_id: String, state: State<'_, AppState>) -> Result<AiSessionLaunchResult, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    ai_observation::consume(&connection, &app.path().app_data_dir().map_err(|error| error.to_string())?)?;
    let (command, directory_known) = claude_session_command(&connection, session_id)?;
    drop(connection);
    let opened = launch_claude_terminal(&app, &command, directory_known);
    Ok(AiSessionLaunchResult { command, opened, directory_known })
}

#[tauri::command]
fn open_claude_task(app: AppHandle, task_id: String, expected_revision: i64, intent: String, state: State<'_, AppState>) -> Result<AiLaunchResult, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let planning = intent == "planning";
    if !matches!(intent.as_str(), "open" | "planning" | "execution") { return Err("AI 会话动作无效".into()); }
    let mut task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.revision != expected_revision { return Err("任务已更新，请刷新后重试".into()); }
    if intent != "open" && (task.status == "completed" || task.status == "cancelled" || task.sync_state == "conflict") { return Err("请先处理已结束的任务或同步冲突".into()); }
    let (command, workspace) = if let Some(binding) = task.ai_binding() {
        if binding.provider != "claude-code" { return Err("这个任务已绑定其他 AI，请继续原会话".into()); }
        binding.validate()?;
        ai_observation::consume(&connection, &app.path().app_data_dir().map_err(|error| error.to_string())?)?;
        let cwd = ai_observation::session_cwd(&connection, &binding)?.map(PathBuf::from).filter(|path| path.is_dir());
        let command = if intent == "open" { format!("claude --resume {}", quote_shell(&binding.session_id)) } else {
            if planning && task.workflow_state.as_deref().is_some_and(|state| matches!(state, "executing" | "awaiting_acceptance" | "accepted")) { return Err("当前任务阶段不能重新规划".into()); }
            if !planning && (task.acceptance_criteria.is_empty() || !matches!(task.workflow_state.as_deref(), Some("ready" | "changes_requested"))) { return Err("请先确认验收标准并保存为待执行".into()); }
            let prompt = if planning { codex_planning_prompt(&task) } else { format!("{}\n\n心魔 taskId：{}。请先调用 clawmate_task.start_execution，完成后附证据 submit_for_acceptance。", codex_task_prompt(&task), task.id) };
            format!("claude --resume {} --permission-mode {} {}", quote_shell(&binding.session_id), "default", quote_shell(&prompt))
        };
        (command, cwd)
    } else {
        if planning && task.workflow_state.as_deref().is_some_and(|state| matches!(state, "executing" | "awaiting_acceptance" | "accepted")) { return Err("当前任务阶段不能重新规划".into()); }
        if !planning && (task.acceptance_criteria.is_empty() || !matches!(task.workflow_state.as_deref(), Some("ready" | "changes_requested"))) { return Err("请先确认验收标准并保存为待执行".into()); }
        let workspace = codex_project_workspace(&connection, &task)?;
        let binding = AiSession { provider: "claude-code".into(), session_id: Uuid::new_v4().to_string() };
        let mut prompt = if planning { codex_planning_prompt(&task) } else { codex_task_prompt(&task) };
        prompt.push_str(&format!("\n\n心魔 taskId：{}。当前主会话来源 claude-code，sessionId：{}。请使用 clawmate_task.bind_ai 绑定原任务；通过同一个心魔 MCP 更新任务。{}", task.id, binding.session_id, if planning { "用户确认后使用 set_ready，等待明确执行。" } else { "先使用 start_execution；交付后附真实证据 submit_for_acceptance，等待人工验收。" }));
        let command = format!("claude --session-id {} {} {}", quote_shell(&binding.session_id), "--permission-mode default", quote_shell(&prompt));
        let workflow = task.workflow_state.clone().unwrap_or_else(|| "defining".into());
        let status = task.status.clone();
        task = update_ai_workflow_task(&mut connection, &task_id, expected_revision, Some(&binding), &status, &workflow, None)?;
        (command, Some(workspace))
    };
    let directory_known = workspace.is_some();
    let command = workspace.as_ref().map(|path| format!("cd {} && {command}", quote_shell(&path.to_string_lossy()))).unwrap_or(command);
    drop(connection);
    let opened = launch_claude_terminal(&app, &command, directory_known);
    Ok(AiLaunchResult { task, command, opened, directory_known })
}

fn launch_claude_terminal(app: &AppHandle, command: &str, directory_known: bool) -> bool {
    let mut opened = false;
    #[cfg(target_os = "macos")]
    if directory_known {
        // A launcher failure must still return the persisted binding and a usable command.
        opened = (|| -> Result<bool, String> {
            let file = app.path().app_data_dir().map_err(|error| error.to_string())?.join(format!("ai-events/launch-claude-{}.command", Uuid::new_v4()));
            fs::create_dir_all(file.parent().unwrap()).map_err(|error| error.to_string())?;
            let cleanup = format!("rm -f -- {}", quote_shell(&file.to_string_lossy()));
            fs::write(&file, format!("#!/bin/zsh -l\ntrap {} EXIT\n{command}\n", quote_shell(&cleanup))).map_err(|error| error.to_string())?;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o700)).map_err(|error| error.to_string())?;
            let opened = Command::new("/usr/bin/open").arg("-a").arg("Terminal").arg(&file).status().is_ok_and(|status| status.success());
            if !opened { let _ = fs::remove_file(file); }
            Ok(opened)
        })().unwrap_or(false);
    }
    opened
}

fn codex_project_workspace(connection: &Connection, task: &DesktopTask) -> Result<PathBuf, String> {
    let project_id = task
        .codex_project_id
        .as_deref()
        .ok_or_else(|| "请先在任务详情中选择 Codex 项目".to_string())?;
    let value = connection
        .query_row(
            "SELECT workspace_path FROM codex_projects WHERE id = ?1",
            params![project_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "这个任务绑定的 Codex 项目在本机不存在，请重新选择项目".to_string())?;
    let path = PathBuf::from(value);
    if !path.is_dir() {
        return Err("这个任务绑定的 Codex 项目目录不存在，请重新选择项目".into());
    }
    Ok(path)
}

fn codex_task_prompt(task: &DesktopTask) -> String {
    let mut sections = vec![format!("请执行心魔任务：{}", task.title), format!("心魔 taskId：{}", task.id)];
    if let Some(description) = task.description.as_deref() {
        sections.push(format!("任务说明：{description}"));
    }
    if !task.acceptance_criteria.is_empty() {
        sections.push(format!(
            "人工验收标准：\n- {}",
            task.acceptance_criteria.join("\n- ")
        ));
    }
    sections.push(
        "通过心魔 MCP 的 clawmate_task 更新原任务：先读取任务，尚未进入 executing 时使用 start_execution；真实交付后附验收证据调用 submit_for_acceptance，并清楚汇报结果等待人工验收。不要自行把心魔任务标记为验收通过。"
            .into(),
    );
    sections.join("\n\n")
}

fn codex_planning_prompt(task: &DesktopTask) -> String {
    let mut sections = vec![
        format!("请先规划这条心魔任务，不要开始实现：{}", task.title),
        format!("心魔 taskId：{}", task.id),
    ];
    if let Some(description) = task.description.as_deref() {
        sections.push(format!("当前任务说明：{description}"));
    }
    if !task.acceptance_criteria.is_empty() {
        sections.push(format!(
            "当前验收标准：\n- {}",
            task.acceptance_criteria.join("\n- ")
        ));
    }
    sections.push(format!(
        "进入会话后，使用 Hooks 提供的当前主会话来源和 session_id，调用 clawmate_task 的 bind_ai 动作绑定心魔 taskId {}。Codex 的旧客户端也可用 bind_codex。不要猜测 ID 或创建重复任务。",
        task.id
    ));
    sections.push(
        "请与用户澄清范围、约束和可观察的验收标准。规划阶段只讨论和整理，不修改代码、不执行实现。用户确认后，更新原心魔任务（不要创建重复任务），再通过 clawmate_task.set_ready 写入最终验收标准；只有用户随后明确要求执行时，才开始实现。"
            .into(),
    );
    sections.join("\n\n")
}

#[tauri::command]
fn open_codex_planning(task_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.ai_binding().is_some_and(|binding| binding.provider != "codex") { return Err("这个任务绑定其他 AI；请打开原会话".into()); }
    if task.status == "cancelled" || task.status == "completed" {
        return Err("已结束的任务不能进入 Codex 规划".into());
    }
    if task
        .workflow_state
        .as_deref()
        .is_some_and(|value| matches!(value, "executing" | "awaiting_acceptance" | "accepted"))
    {
        return Err("当前阶段不能进入规划；请先处理正在执行或待验收的任务".into());
    }
    if codex_runtime_is_active(&state.codex.snapshot(), &task_id) {
        return Err("这个任务正由心魔控制 Codex，请先中断或等待当前 turn 结束".into());
    }
    let url = if let Some(thread_id) = task.codex_thread_id.as_deref() {
        codex_thread_url(thread_id)?
    } else {
        let workspace = codex_project_workspace(&connection, &task)?;
        codex_new_thread_url(&codex_planning_prompt(&task), &workspace)?
    };
    drop(connection);
    open_codex_url(&url)
}

fn codex_runtime_is_active(snapshot: &CodexControllerSnapshot, task_id: &str) -> bool {
    snapshot.runtimes.iter().any(|runtime| {
        runtime.task_id == task_id
            && matches!(
                runtime.state.as_str(),
                "queued" | "running" | "waiting_approval" | "waiting_input"
            )
    })
}

fn update_ai_workflow_task(
    connection: &mut Connection,
    task_id: &str,
    expected_revision: i64,
    ai_session: Option<&AiSession>,
    status: &str,
    workflow_state: &str,
    review_note: Option<&str>,
) -> Result<DesktopTask, String> {
    let existing = load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if existing.sync_state == "conflict" {
        return Err("该任务存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    if existing.revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    if existing.status == "cancelled" {
        return Err("已取消的任务不能启动 Codex；请先重开任务".into());
    }
    if existing.workflow_state.as_deref() == Some("accepted") || existing.status == "completed" {
        return Err("已完成或已验收的任务不能再次启动 Codex".into());
    }
    let binding = ai_session.cloned().or_else(|| existing.ai_binding());
    if let Some(binding) = &binding {
        binding.validate()?;
        if existing.ai_binding().is_some_and(|previous| previous != *binding) { return Err("任务已经绑定其他 AI 主会话，请在原任务中明确重新绑定".into()); }
        let collision = load_tasks(connection)?.iter().any(|task| task.id != task_id && task.status != "cancelled" && task.ai_binding().as_ref() == Some(binding));
        if collision { return Err("AI 主会话已经绑定其他任务".into()); }
    }
    let next_thread_id = binding.as_ref().filter(|binding| binding.provider == "codex").map(|binding| binding.session_id.clone());
    let next_project_id = if binding.as_ref().is_some_and(|binding| binding.provider == "claude-code") { None } else { existing.codex_project_id.clone() };
    let next_review_note = normalized_optional_text(review_note.map(str::to_string));
    let payload = json!({
        "taskId": task_id,
        "title": existing.title,
        "description": existing.description,
        "status": status,
        "priority": existing.priority,
        "tier": existing.tier,
        "dueAt": existing.due_at,
        "plannedStartAt": existing.planned_start_at,
        "plannedEndAt": existing.planned_end_at,
        "blockedByTaskIds": existing.blocked_by_task_ids,
        "relatedTaskIds": existing.related_task_ids,
        "estimatedPomodoros": existing.estimated_pomodoros,
        "objectiveId": existing.objective_id,
        "keyResultId": existing.key_result_id,
        "projectId": existing.project_id,
        "codexThreadId": next_thread_id,
        "aiSession": binding,
        "codexProjectId": next_project_id,
        "workflowState": workflow_state,
        "reviewNote": next_review_note,
        "expectedRevision": existing.revision,
    });
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let changed = transaction
        .execute(
            "UPDATE tasks SET status = ?1, codex_thread_id = ?2, workflow_state = ?3,
               review_note = ?4, completed_at = NULL, revision = revision + 1,
               updated_at = ?5, sync_state = 'pending', ai_session = ?8, codex_project_id = ?9 WHERE id = ?6 AND revision = ?7",
            params![
                status,
                next_thread_id,
                workflow_state,
                next_review_note,
                now_iso(),
                task_id,
                expected_revision,
                binding.as_ref().map(|value| serde_json::to_string(value).unwrap()),
                next_project_id,
            ],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("任务已更新，请刷新后重试".into());
    }
    enqueue(&transaction, "task.update", payload)?;
    transaction.commit().map_err(|error| error.to_string())?;
    load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())
}

fn normalized_acceptance_criteria(values: Vec<String>) -> Result<Vec<String>, String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for value in values {
        let value = value.trim().chars().take(500).collect::<String>();
        if value.is_empty() || !seen.insert(value.clone()) {
            continue;
        }
        normalized.push(value);
        if normalized.len() > 20 {
            return Err("验收标准不能超过 20 条".into());
        }
    }
    Ok(normalized)
}

fn save_codex_task_definition_record(
    connection: &mut Connection,
    task_id: &str,
    expected_revision: i64,
    acceptance_criteria: Vec<String>,
    ready: bool,
) -> Result<DesktopTask, String> {
    let existing = load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if existing.sync_state == "conflict" {
        return Err("该任务存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    if existing.revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    if existing.status == "completed" || existing.status == "cancelled" {
        return Err("已结束的任务不能修改执行定义".into());
    }
    if existing
        .workflow_state
        .as_deref()
        .is_some_and(|state| !matches!(state, "defining" | "ready" | "changes_requested"))
    {
        return Err("当前阶段不能重新定义验收标准".into());
    }
    let acceptance_criteria = normalized_acceptance_criteria(acceptance_criteria)?;
    if ready && acceptance_criteria.is_empty() {
        return Err("保存为待执行前，至少添加一条验收标准".into());
    }
    let workflow_state = if ready {
        Some("ready".to_string())
    } else if existing.workflow_state.as_deref() == Some("ready") && acceptance_criteria.is_empty()
    {
        Some("defining".to_string())
    } else {
        existing.workflow_state.clone()
    };
    let status = if ready {
        "todo"
    } else {
        existing.status.as_str()
    };
    let acceptance_evidence = if ready {
        Vec::new()
    } else {
        existing.acceptance_evidence.clone()
    };
    let review_note = if ready {
        None
    } else {
        existing.review_note.clone()
    };
    if existing.acceptance_criteria == acceptance_criteria
        && existing.workflow_state == workflow_state
        && existing.status == status
        && existing.acceptance_evidence == acceptance_evidence
        && existing.review_note == review_note
    {
        return Ok(existing);
    }
    let payload = json!({
        "taskId": task_id,
        "title": existing.title,
        "description": existing.description,
        "status": status,
        "priority": existing.priority,
        "tier": existing.tier,
        "dueAt": existing.due_at,
        "plannedStartAt": existing.planned_start_at,
        "plannedEndAt": existing.planned_end_at,
        "blockedByTaskIds": existing.blocked_by_task_ids,
        "relatedTaskIds": existing.related_task_ids,
        "estimatedPomodoros": existing.estimated_pomodoros,
        "objectiveId": existing.objective_id,
        "keyResultId": existing.key_result_id,
        "projectId": existing.project_id,
        "codexThreadId": existing.codex_thread_id,
        "aiSession": existing.ai_binding(),
        "codexProjectId": existing.codex_project_id,
        "workflowState": workflow_state,
        "acceptanceCriteria": acceptance_criteria,
        "acceptanceEvidence": acceptance_evidence,
        "reviewNote": review_note,
        "expectedRevision": existing.revision,
    });
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let changed = transaction
        .execute(
            "UPDATE tasks SET status = ?1, workflow_state = ?2, acceptance_criteria = ?3,
               acceptance_evidence = ?4, review_note = ?5, completed_at = NULL,
               revision = revision + 1, updated_at = ?6, sync_state = 'pending'
             WHERE id = ?7 AND revision = ?8",
            params![
                status,
                workflow_state,
                serde_json::to_string(&acceptance_criteria).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&acceptance_evidence).unwrap_or_else(|_| "[]".into()),
                review_note,
                now_iso(),
                task_id,
                expected_revision,
            ],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("任务已更新，请刷新后重试".into());
    }
    enqueue(&transaction, "task.update", payload)?;
    transaction.commit().map_err(|error| error.to_string())?;
    load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())
}

#[tauri::command]
fn save_codex_task_definition(
    task_id: String,
    expected_revision: i64,
    acceptance_criteria: Vec<String>,
    ready: bool,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    save_codex_task_definition_record(
        &mut connection,
        &task_id,
        expected_revision,
        acceptance_criteria,
        ready,
    )
}

#[tauri::command]
fn connect_codex_controller(state: State<'_, AppState>) -> Result<CodexControllerSnapshot, String> {
    state.codex.ensure_connected()?;
    let official_projects = state.codex.list_projects().unwrap_or_default();
    if let Ok(connection) = state.db.lock() {
        let _ = sync_codex_project_workspaces(&connection, official_projects);
        let _ = sync_legacy_codex_projects(&connection);
    }
    Ok(state.codex.snapshot())
}

#[tauri::command]
fn register_codex_project(
    path: String,
    state: State<'_, AppState>,
) -> Result<CodexProject, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    register_codex_project_record(&connection, &path)
}

fn register_codex_project_record(
    connection: &Connection,
    path: &str,
) -> Result<CodexProject, String> {
    register_codex_project_record_named(connection, path, None)
}

fn register_codex_project_record_named(
    connection: &Connection,
    path: &str,
    preferred_name: Option<&str>,
) -> Result<CodexProject, String> {
    let canonical =
        fs::canonicalize(path.trim()).map_err(|_| "选择的 Codex 项目目录不存在".to_string())?;
    if !canonical.is_dir() {
        return Err("Codex 项目必须是一个目录".into());
    }
    let workspace_path = canonical.to_string_lossy().into_owned();
    let name = preferred_name
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| {
            canonical
                .file_name()
                .and_then(|value| value.to_str())
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "Codex 项目".into());
    if let Some(mut project) = connection
        .query_row(
            "SELECT id, name, workspace_path, created_at, updated_at FROM codex_projects WHERE workspace_path = ?1",
            params![workspace_path],
            |row| Ok(CodexProject {
                id: row.get(0)?,
                name: row.get(1)?,
                workspace_path: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
            }),
        )
        .optional()
        .map_err(|error| error.to_string())?
    {
        if project.name != name {
            project.name = name;
            project.updated_at = now_iso();
            connection
                .execute(
                    "UPDATE codex_projects SET name = ?1, updated_at = ?2 WHERE id = ?3",
                    params![project.name, project.updated_at, project.id],
                )
                .map_err(|error| error.to_string())?;
        }
        return Ok(project);
    }
    let timestamp = now_iso();
    let project = CodexProject {
        id: Uuid::new_v4().to_string(),
        name,
        workspace_path,
        created_at: timestamp.clone(),
        updated_at: timestamp,
    };
    connection
        .execute(
            "INSERT INTO codex_projects (id, name, workspace_path, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![project.id, project.name, project.workspace_path, project.created_at, project.updated_at],
        )
        .map_err(|error| error.to_string())?;
    Ok(project)
}

fn codex_project_index_path() -> Option<PathBuf> {
    let codex_home = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".codex")))?;
    Some(codex_home.join(".codex-global-state.json"))
}

fn legacy_codex_project_workspaces(value: &Value) -> Vec<CodexProjectWorkspace> {
    let Some(projects) = value.get("local-projects").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut ordered_ids = value
        .get("project-order")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect::<Vec<_>>();
    for id in projects.keys() {
        if !ordered_ids.contains(id) {
            ordered_ids.push(id.clone());
        }
    }
    let mut seen_paths = HashSet::new();
    let mut workspaces = Vec::new();
    for id in ordered_ids {
        let Some(project) = projects.get(&id) else {
            continue;
        };
        let project_name = project
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .unwrap_or("Codex 项目");
        let roots = project
            .get("rootPaths")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let multiple_roots = roots.len() > 1;
        for root in roots {
            let Some(path) = root
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
            else {
                continue;
            };
            let workspace_path = PathBuf::from(path);
            if !seen_paths.insert(workspace_path.clone()) {
                continue;
            }
            let name = if multiple_roots {
                let root_name = workspace_path
                    .file_name()
                    .and_then(|value| value.to_str())
                    .unwrap_or(path);
                format!("{project_name} · {root_name}")
            } else {
                project_name.to_string()
            };
            workspaces.push(CodexProjectWorkspace {
                name,
                workspace_path,
            });
        }
    }
    workspaces
}

fn load_legacy_codex_projects() -> Result<Vec<CodexProjectWorkspace>, String> {
    let path = codex_project_index_path().ok_or_else(|| "无法定位 Codex 本地目录".to_string())?;
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let value =
        serde_json::from_slice::<Value>(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    Ok(legacy_codex_project_workspaces(&value))
}

fn sync_codex_project_workspaces(
    connection: &Connection,
    workspaces: Vec<CodexProjectWorkspace>,
) -> Result<usize, String> {
    let mut synced = 0;
    for workspace in workspaces {
        if !workspace.workspace_path.is_dir() {
            continue;
        }
        register_codex_project_record_named(
            connection,
            workspace.workspace_path.to_string_lossy().as_ref(),
            Some(&workspace.name),
        )?;
        synced += 1;
    }
    Ok(synced)
}

fn sync_legacy_codex_projects(connection: &Connection) -> Result<usize, String> {
    sync_codex_project_workspaces(connection, load_legacy_codex_projects()?)
}

#[tauri::command]
fn start_codex_task(
    task_id: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.ai_binding().is_some_and(|binding| binding.provider != "codex") { return Err("这个任务绑定其他 AI；请打开原会话".into()); }
    if task.revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    if task.sync_state == "conflict" {
        return Err("该任务存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    if task.status == "cancelled" || task.status == "completed" {
        return Err("已结束的任务不能启动 Codex；请先重开任务".into());
    }
    if codex_runtime_is_active(&state.codex.snapshot(), &task_id) {
        return Err("这个任务已有正在运行或等待处理的 Codex turn".into());
    }
    let workspace = codex_project_workspace(&connection, &task)?;
    if task.acceptance_criteria.is_empty() {
        return Err("开始执行前请先补齐验收标准，或去 Codex 规划".into());
    }
    let local_images = task
        .attachments
        .iter()
        .filter(|attachment| attachment.kind == "image")
        .map(|attachment| {
            let path = PathBuf::from(&attachment.local_path);
            if path.is_file() {
                Ok(path)
            } else {
                Err(format!(
                    "图片附件已丢失，请重新粘贴后再执行: {}",
                    attachment.file_name.as_deref().unwrap_or("未命名图片")
                ))
            }
        })
        .collect::<Result<Vec<_>, String>>()?;
    if task
        .workflow_state
        .as_deref()
        .is_some_and(|workflow| !matches!(workflow, "ready" | "changes_requested"))
    {
        let resumable = task.workflow_state.as_deref() == Some("executing") && state.codex.snapshot().runtimes.iter().any(|runtime| runtime.task_id == task.id && matches!(runtime.state.as_str(), "completed" | "idle" | "failed" | "interrupted"));
        if !resumable { return Err("只有待执行、待返工或已结束本轮的任务才能启动 Codex".into()); }
    }
    let thread_id = if let Some(thread_id) = task.codex_thread_id.as_deref() {
        Uuid::parse_str(thread_id).map_err(|_| "Codex 任务 ID 无效，请重新绑定".to_string())?;
        state
            .codex
            .register_binding_with_mode(&task.id, &task.title, thread_id, "execution");
        state.codex.set_runtime_mode(
            &task.id,
            Some(thread_id),
            None,
            "queued",
            Some("正在继续关联的 Codex 任务".into()),
            "execution",
        );
        if let Err(error) = state.codex.resume_thread(thread_id, &workspace) {
            state.codex.set_runtime_mode(
                &task.id,
                Some(thread_id),
                None,
                "failed",
                Some(error.clone()),
                "execution",
            );
            return Err(error);
        }
        thread_id.to_string()
    } else {
        state.codex.set_runtime_mode(
            &task.id,
            None,
            None,
            "queued",
            Some("正在创建 Codex 任务".into()),
            "execution",
        );
        match state.codex.start_thread(&workspace) {
            Ok(thread_id) => {
                state.codex.register_binding_with_mode(
                    &task.id,
                    &task.title,
                    &thread_id,
                    "execution",
                );
                thread_id
            }
            Err(error) => {
                state.codex.set_runtime_mode(
                    &task.id,
                    None,
                    None,
                    "failed",
                    Some(error.clone()),
                    "execution",
                );
                return Err(error);
            }
        }
    };
    let prompt = codex_task_prompt(&task);
    let turn_id = match state.codex.start_turn(&thread_id, &prompt, &local_images) {
        Ok(turn_id) => turn_id,
        Err(error) => {
            state.codex.set_runtime_mode(
                &task.id,
                Some(&thread_id),
                None,
                "failed",
                Some(error.clone()),
                "execution",
            );
            return Err(error);
        }
    };
    let updated = match update_ai_workflow_task(
        &mut connection,
        &task.id,
        expected_revision,
        Some(&AiSession { provider: "codex".into(), session_id: thread_id.clone() }),
        "in_progress",
        "executing",
        None,
    ) {
        Ok(task) => task,
        Err(error) => {
            let _ = state.codex.interrupt_turn(&thread_id, &turn_id);
            state.codex.set_runtime_mode(
                &task.id,
                Some(&thread_id),
                Some(&turn_id),
                "failed",
                Some("任务状态保存失败，已尝试中断 Codex".into()),
                "execution",
            );
            return Err(error);
        }
    };
    state.codex.set_runtime_mode(
        &task.id,
        Some(&thread_id),
        Some(&turn_id),
        "running",
        Some("Codex 正在执行".into()),
        "execution",
    );
    Ok(updated)
}

#[tauri::command]
fn start_codex_planning(
    task_id: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.ai_binding().is_some_and(|binding| binding.provider != "codex") { return Err("这个任务绑定其他 AI；请打开原会话".into()); }
    if task.revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    if task.sync_state == "conflict" {
        return Err("该任务存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    if task.status == "cancelled" || task.status == "completed" {
        return Err("已结束的任务不能进入 Codex 规划".into());
    }
    if task
        .workflow_state
        .as_deref()
        .is_some_and(|value| matches!(value, "executing" | "awaiting_acceptance" | "accepted"))
    {
        return Err("当前阶段不能进入规划；请先处理正在执行或待验收的任务".into());
    }
    if codex_runtime_is_active(&state.codex.snapshot(), &task_id) {
        return Err("这个任务已有正在运行或等待处理的 Codex turn".into());
    }
    let workspace = codex_project_workspace(&connection, &task)?;
    let thread_id = if let Some(thread_id) = task.codex_thread_id.as_deref() {
        Uuid::parse_str(thread_id).map_err(|_| "Codex 任务 ID 无效，请重新绑定".to_string())?;
        state
            .codex
            .register_binding_with_mode(&task.id, &task.title, thread_id, "planning");
        state.codex.set_runtime_mode(
            &task.id,
            Some(thread_id),
            None,
            "queued",
            Some("正在继续关联的 Codex 规划".into()),
            "planning",
        );
        if let Err(error) = state.codex.resume_thread(thread_id, &workspace) {
            state.codex.set_runtime_mode(
                &task.id,
                Some(thread_id),
                None,
                "failed",
                Some(error.clone()),
                "planning",
            );
            return Err(error);
        }
        thread_id.to_string()
    } else {
        state.codex.set_runtime_mode(
            &task.id,
            None,
            None,
            "queued",
            Some("正在创建 Codex 规划会话".into()),
            "planning",
        );
        match state.codex.start_thread(&workspace) {
            Ok(thread_id) => {
                state.codex.register_binding_with_mode(
                    &task.id,
                    &task.title,
                    &thread_id,
                    "planning",
                );
                thread_id
            }
            Err(error) => {
                state.codex.set_runtime_mode(
                    &task.id,
                    None,
                    None,
                    "failed",
                    Some(error.clone()),
                    "planning",
                );
                return Err(error);
            }
        }
    };
    let prompt = codex_planning_prompt(&task);
    let turn_id = match state.codex.start_turn(&thread_id, &prompt, &[]) {
        Ok(turn_id) => turn_id,
        Err(error) => {
            state.codex.set_runtime_mode(
                &task.id,
                Some(&thread_id),
                None,
                "failed",
                Some(error.clone()),
                "planning",
            );
            return Err(error);
        }
    };
    let updated = match update_ai_workflow_task(
        &mut connection,
        &task.id,
        expected_revision,
        Some(&AiSession { provider: "codex".into(), session_id: thread_id.clone() }),
        "todo",
        "defining",
        None,
    ) {
        Ok(task) => task,
        Err(error) => {
            let _ = state.codex.interrupt_turn(&thread_id, &turn_id);
            state.codex.set_runtime_mode(
                &task.id,
                Some(&thread_id),
                Some(&turn_id),
                "failed",
                Some("任务状态保存失败，已尝试中断 Codex 规划".into()),
                "planning",
            );
            return Err(error);
        }
    };
    state.codex.set_runtime_mode(
        &task.id,
        Some(&thread_id),
        Some(&turn_id),
        "running",
        Some("Codex 正在规划任务".into()),
        "planning",
    );
    Ok(updated)
}

#[tauri::command]
fn steer_codex_task(
    task_id: String,
    prompt: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err("请输入要追加给 Codex 的要求".into());
    }
    if prompt.chars().count() > 5_000 {
        return Err("追加要求不能超过 5000 个字符".into());
    }
    let (thread_id, turn_id) = state
        .codex
        .active_turn(&task_id)
        .ok_or_else(|| "这个任务当前没有可追加要求的 Codex turn".to_string())?;
    state.codex.steer_turn(&thread_id, &turn_id, prompt)?;
    state.codex.set_runtime(
        &task_id,
        Some(&thread_id),
        Some(&turn_id),
        "running",
        Some("已追加要求，Codex 继续执行".into()),
    );
    Ok(())
}

#[tauri::command]
fn interrupt_codex_task(
    task_id: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    let planning = state
        .codex
        .snapshot()
        .runtimes
        .iter()
        .find(|runtime| runtime.task_id == task_id)
        .and_then(|runtime| runtime.mode.as_deref())
        == Some("planning");
    let (thread_id, turn_id) = state
        .codex
        .active_turn(&task_id)
        .ok_or_else(|| "这个任务当前没有可中断的 Codex turn".to_string())?;
    state.codex.interrupt_turn(&thread_id, &turn_id)?;
    let updated = task;
    state.codex.set_runtime(
        &task_id,
        Some(&thread_id),
        Some(&turn_id),
        "interrupted",
        Some(if planning {
            "Codex 规划已由你中断，可稍后继续".into()
        } else {
            "Codex 已由你中断，可稍后继续".into()
        }),
    );
    Ok(updated)
}

#[tauri::command]
fn request_codex_changes(
    task_id: String,
    review_note: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let review_note = review_note.trim();
    if review_note.is_empty() {
        return Err("请说明需要 Codex 修改的内容".into());
    }
    if review_note.chars().count() > 5_000 {
        return Err("修改说明不能超过 5000 个字符".into());
    }
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.workflow_state.as_deref() != Some("awaiting_acceptance") {
        return Err("只有明确提交待验收的任务才能退回修改".into());
    }
    let updated = update_ai_workflow_task(
        &mut connection,
        &task_id,
        expected_revision,
        None,
        "in_progress",
        "changes_requested",
        Some(review_note),
    )?;
    state.codex.clear_runtime(&task_id);
    Ok(updated)
}

#[tauri::command]
fn respond_codex_request(
    request_id: String,
    decision: Option<String>,
    answers: HashMap<String, Vec<String>>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let snapshot = state.codex.snapshot();
    let request = snapshot.pending_requests.iter().find(|request| request.id == request_id)
        .ok_or_else(|| "这个请求已经失效，请刷新状态".to_string())?;
    let task = load_task(&connection, &request.task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    let binding = AiSession { provider: "codex".into(), session_id: request.thread_id.clone() };
    let owned = task.ai_binding().as_ref() == Some(&binding)
        && !matches!(task.status.as_str(), "completed" | "cancelled")
        && task.sync_state != "conflict"
        && load_tasks(&connection)?.iter().filter(|task| task.status != "cancelled" && task.ai_binding().as_ref() == Some(&binding)).count() == 1;
    let current = snapshot.status == "connected" && snapshot.runtimes.iter().any(|runtime| {
        runtime.task_id == request.task_id && runtime.thread_id.as_deref() == Some(&request.thread_id)
            && runtime.turn_id.as_deref() == Some(&request.turn_id)
            && matches!(runtime.state.as_str(), "waiting_input" | "waiting_approval")
    });
    if !owned || !current { return Err("请求与当前任务或轮次不匹配，请回原会话处理".into()); }
    state.codex.respond_pending(&request_id, decision.as_deref(), answers)
}

fn init_database(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(include_str!("../migrations/0001_init.sql"))
        .map_err(|error| error.to_string())?;
    ensure_outbox_column(connection, "base_revision", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_outbox_column(connection, "status", "TEXT NOT NULL DEFAULT 'pending'")?;
    ensure_table_column(connection, "tasks", "description", "TEXT")?;
    ensure_table_column(
        connection,
        "tasks",
        "lifecycle_stage",
        "TEXT NOT NULL DEFAULT 'task'",
    )?;
    ensure_table_column(connection, "tasks", "captured_text", "TEXT")?;
    ensure_table_column(connection, "tasks", "captured_at", "TEXT")?;
    ensure_table_column(connection, "tasks", "archived_at", "TEXT")?;
    ensure_table_column(connection, "tasks", "tier", "TEXT NOT NULL DEFAULT 'side'")?;
    ensure_table_column(connection, "tasks", "objective_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "key_result_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "project_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "planned_start_at", "TEXT")?;
    ensure_table_column(connection, "tasks", "planned_end_at", "TEXT")?;
    ensure_table_column(
        connection,
        "tasks",
        "blocked_by_task_ids",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    ensure_table_column(
        connection,
        "tasks",
        "related_task_ids",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    ensure_table_column(
        connection,
        "tasks",
        "classification_status",
        "TEXT NOT NULL DEFAULT 'unclassified'",
    )?;
    ensure_table_column(connection, "tasks", "classification_confidence", "REAL")?;
    ensure_table_column(connection, "tasks", "classification_reason", "TEXT")?;
    ensure_table_column(
        connection,
        "tasks",
        "classification_locked",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_table_column(
        connection,
        "tasks",
        "origin_type",
        "TEXT NOT NULL DEFAULT 'migration'",
    )?;
    ensure_table_column(connection, "tasks", "origin_agent_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "origin_channel", "TEXT")?;
    ensure_table_column(connection, "tasks", "origin_created_at", "TEXT")?;
    ensure_table_column(connection, "tasks", "codex_thread_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "ai_session", "TEXT")?;
    connection.execute_batch("CREATE TABLE IF NOT EXISTS ai_runtime_observations (session_key TEXT PRIMARY KEY, observation TEXT NOT NULL);").map_err(|error| error.to_string())?;
    ensure_table_column(connection, "tasks", "codex_project_id", "TEXT")?;
    ensure_table_column(connection, "tasks", "workflow_state", "TEXT")?;
    ensure_table_column(connection, "tasks", "completed_at", "TEXT")?;
    ensure_table_column(
        connection,
        "tasks",
        "acceptance_criteria",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    ensure_table_column(
        connection,
        "tasks",
        "acceptance_evidence",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    ensure_table_column(connection, "tasks", "review_note", "TEXT")?;
    ensure_table_column(connection, "tasks", "accepted_at", "TEXT")?;
    ensure_table_column(connection, "tasks", "accepted_by", "TEXT")?;
    ensure_table_column(connection, "tasks", "acceptance_source", "TEXT")?;
    ensure_table_column(connection, "tasks", "acceptance_note", "TEXT")?;
    ensure_table_column(
        connection,
        "tasks",
        "acceptance_history",
        "TEXT NOT NULL DEFAULT '[]'",
    )?;
    ensure_table_column(connection, "tasks", "external_url", "TEXT")?;
    ensure_table_column(connection, "tasks", "linked_provider", "TEXT")?;
    ensure_table_column(connection, "objectives", "external_url", "TEXT")?;
    ensure_table_column(connection, "key_results", "external_url", "TEXT")?;
    ensure_table_column(connection, "time_entries", "focus_session_id", "TEXT")?;
    ensure_table_column(connection, "activity_summaries", "focus_session_id", "TEXT")?;
    ensure_table_column(
        connection,
        "focus_sessions",
        "last_deviation_alert_elapsed_seconds",
        "INTEGER NOT NULL DEFAULT -1800",
    )?;
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS hidden_tasks (
               task_id TEXT PRIMARY KEY,
               provider TEXT NOT NULL,
               hidden_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS sync_recovery (
               id TEXT PRIMARY KEY,
               event_id TEXT,
               event_type TEXT NOT NULL,
               payload TEXT NOT NULL,
               error TEXT,
               resolution TEXT NOT NULL,
               archived_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS codex_projects (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               workspace_path TEXT NOT NULL,
               created_at TEXT NOT NULL,
               updated_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox(status, created_at);
             CREATE INDEX IF NOT EXISTS idx_sync_recovery_event ON sync_recovery(event_id, archived_at);
             CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
             CREATE INDEX IF NOT EXISTS idx_tasks_codex_project ON tasks(codex_project_id);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_codex_projects_workspace_path ON codex_projects(workspace_path);
             CREATE INDEX IF NOT EXISTS idx_tasks_classification ON tasks(classification_status);
             CREATE INDEX IF NOT EXISTS idx_projects_primary_kr ON projects(primary_key_result_id);
             CREATE INDEX IF NOT EXISTS idx_daily_candidates_date ON daily_candidates(date, status, score DESC);
             CREATE INDEX IF NOT EXISTS idx_classification_jobs_status ON classification_jobs(status, next_attempt_at);
             CREATE INDEX IF NOT EXISTS idx_time_entries_focus_session ON time_entries(focus_session_id, started_at);
             CREATE INDEX IF NOT EXISTS idx_activity_summaries_focus_session ON activity_summaries(focus_session_id, captured_at);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_time_entries_single_active
               ON time_entries((1)) WHERE stopped_at IS NULL;
             CREATE UNIQUE INDEX IF NOT EXISTS idx_focus_sessions_single_active
               ON focus_sessions((1)) WHERE ended_at IS NULL AND status IN ('running', 'paused');",
        )
        .map_err(|error| error.to_string())?;

    let task_count: i64 = connection
        .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if task_count == 0 {
        let timestamp = now_iso();
        connection
            .execute(
                "INSERT INTO tasks (id, title, status, priority, due_at, estimated_pomodoros, completed_pomodoros, provider, revision, updated_at, sync_state)
                 VALUES (?1, ?2, 'todo', 3, ?3, 3, 0, 'local', 1, ?4, 'pending')",
                params![Uuid::new_v4().to_string(), "完成心魔桌面端闭环", (Utc::now() + chrono::Duration::days(1)).to_rfc3339(), timestamp],
            )
            .map_err(|error| error.to_string())?;
    }

    set_setting_default(connection, "supervision.enabled", "true")?;
    set_setting_default(connection, "supervision.capture_interval_minutes", "20")?;
    set_setting_default(connection, "sync.provider", "Local")?;
    set_setting_default(connection, "data_sources.revision", "1")?;
    set_setting_default(
        connection,
        "data_sources.updated_at",
        "1970-01-01T00:00:00.000Z",
    )?;
    set_setting_default(connection, "data_sources.okr_mode", "local")?;
    set_setting_default(connection, "data_sources.task_mode", "local")?;
    set_setting_default(connection, "data_sources.task_scope", "related")?;
    set_setting_default(connection, "sync.enabled", "false")?;
    set_setting_default(connection, "sync.gateway_url", "http://127.0.0.1:18789")?;
    set_setting_default(connection, "sync.agent_id", "main")?;
    set_setting_default(connection, "sync.workspace_id", "personal")?;
    set_setting_default(connection, "sync.planning_agent_id", "main")?;
    set_setting_default(connection, "sync.device_id", &Uuid::new_v4().to_string())?;
    set_setting_default(connection, "sync.device_name", "Xinmo Desktop")?;
    set_setting_default(connection, "sync.base_revision", "0")?;
    set_setting_default(connection, "codex.workspace_path", "")?;
    set_setting_default(connection, "vision.provider", "app-only")?;
    set_setting_default(connection, "vision.remote_url", "")?;
    set_setting_default(connection, "vision.upload_screenshots", "false")?;
    migrate_v3_sync_recovery(connection)?;
    Ok(())
}

pub(crate) fn archive_sync_recovery(
    connection: &Connection,
    event_id: Option<&str>,
    event_type: &str,
    payload: &str,
    error: Option<&str>,
    resolution: &str,
) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO sync_recovery
               (id, event_id, event_type, payload, error, resolution, archived_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                Uuid::new_v4().to_string(),
                event_id,
                event_type,
                payload,
                error,
                resolution,
                now_iso(),
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn migrate_v3_sync_recovery(connection: &Connection) -> Result<(), String> {
    if setting(connection, "sync.enabled")?.as_deref() != Some("true")
        || setting(connection, "sync.v3_recovery_migrated")?.as_deref() == Some("true")
    {
        return Ok(());
    }
    let transaction = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    let conflicts = {
        let mut statement = transaction
            .prepare(
                "SELECT event_id, event_type, payload, last_error FROM outbox WHERE status = 'conflict'",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    for (event_id, event_type, payload, error) in conflicts {
        archive_sync_recovery(
            &transaction,
            Some(&event_id),
            &event_type,
            &payload,
            error.as_deref(),
            "v3_lossless_archive",
        )?;
    }
    transaction
        .execute("DELETE FROM outbox WHERE status = 'conflict'", [])
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE tasks SET sync_state = 'synced' WHERE sync_state = 'conflict'",
            [],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE supervision_schedules SET sync_state = 'synced' WHERE sync_state = 'conflict'",
            [],
        )
        .map_err(|error| error.to_string())?;

    let orphan_plans = {
        let mut statement = transaction
            .prepare(
                "SELECT date, task_ids, note, revision, updated_at FROM daily_plans
                 WHERE sync_state = 'pending'
                   AND NOT EXISTS (
                     SELECT 1 FROM outbox
                     WHERE event_type IN ('daily_plan.update', 'daily_candidates.accept')
                       AND status IN ('pending', 'conflict')
                       AND json_extract(payload, '$.date') = daily_plans.date
                   )",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok(json!({
                    "date": row.get::<_, String>(0)?,
                    "taskIds": serde_json::from_str::<Value>(&row.get::<_, String>(1)?).unwrap_or(Value::Array(Vec::new())),
                    "note": row.get::<_, Option<String>>(2)?,
                    "revision": row.get::<_, i64>(3)?,
                    "updatedAt": row.get::<_, String>(4)?,
                }))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    for payload in orphan_plans {
        archive_sync_recovery(
            &transaction,
            None,
            "daily_plan.orphan_pending",
            &payload.to_string(),
            None,
            "v3_orphan_reconciled",
        )?;
        if let Some(date) = payload.get("date").and_then(Value::as_str) {
            transaction
                .execute(
                    "UPDATE daily_plans SET sync_state = 'synced' WHERE date = ?1",
                    params![date],
                )
                .map_err(|error| error.to_string())?;
        }
    }
    write_setting(&transaction, "sync.v3_recovery_migrated", "true")?;
    transaction.commit().map_err(|error| error.to_string())
}

fn ensure_outbox_column(
    connection: &Connection,
    name: &str,
    definition: &str,
) -> Result<(), String> {
    ensure_table_column(connection, "outbox", name, definition)
}

fn ensure_table_column(
    connection: &Connection,
    table: &str,
    name: &str,
    definition: &str,
) -> Result<(), String> {
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|error| error.to_string())?;
    let columns = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    if columns.iter().any(|column| column == name) {
        return Ok(());
    }
    connection
        .execute_batch(&format!(
            "ALTER TABLE {table} ADD COLUMN {name} {definition}"
        ))
        .map_err(|error| error.to_string())
}

fn set_setting_default(connection: &Connection, key: &str, value: &str) -> Result<(), String> {
    connection
        .execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
            params![key, value, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(crate) fn setting(connection: &Connection, key: &str) -> Result<Option<String>, String> {
    connection
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())
}

pub(crate) fn write_setting(connection: &Connection, key: &str, value: &str) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn normalized_data_source_mode(value: &str) -> Option<&str> {
    matches!(value, "local" | "remote" | "merge").then_some(value)
}

fn normalized_task_scope(value: &str) -> Option<&str> {
    matches!(value, "assigned" | "related").then_some(value)
}

fn load_data_sources(connection: &Connection) -> Result<ProductivityDataSources, String> {
    Ok(ProductivityDataSources {
        revision: setting(connection, "data_sources.revision")?
            .and_then(|value| value.parse().ok())
            .unwrap_or(1),
        updated_at: setting(connection, "data_sources.updated_at")?
            .unwrap_or_else(|| "1970-01-01T00:00:00.000Z".into()),
        okr_mode: setting(connection, "data_sources.okr_mode")?
            .filter(|value| normalized_data_source_mode(value).is_some())
            .unwrap_or_else(|| "local".into()),
        task_mode: setting(connection, "data_sources.task_mode")?
            .filter(|value| normalized_data_source_mode(value).is_some())
            .unwrap_or_else(|| "local".into()),
        task_scope: setting(connection, "data_sources.task_scope")?
            .filter(|value| normalized_task_scope(value).is_some())
            .unwrap_or_else(|| "related".into()),
    })
}

#[tauri::command]
fn save_data_sources(
    okr_mode: String,
    task_mode: String,
    task_scope: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<ProductivityDataSources, String> {
    let okr_mode = normalized_data_source_mode(okr_mode.trim())
        .ok_or_else(|| "OKR 数据源设置无效".to_string())?;
    let task_mode = normalized_data_source_mode(task_mode.trim())
        .ok_or_else(|| "任务数据源设置无效".to_string())?;
    let task_scope = normalized_task_scope(task_scope.trim())
        .ok_or_else(|| "飞书任务范围设置无效".to_string())?;
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let current = load_data_sources(&connection)?;
    if current.revision != expected_revision {
        return Err("数据源设置已更新，请刷新后重试".into());
    }
    let next = ProductivityDataSources {
        revision: current.revision + 1,
        updated_at: now_iso(),
        okr_mode: okr_mode.into(),
        task_mode: task_mode.into(),
        task_scope: task_scope.into(),
    };
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    write_setting(
        &transaction,
        "data_sources.revision",
        &next.revision.to_string(),
    )?;
    write_setting(&transaction, "data_sources.updated_at", &next.updated_at)?;
    write_setting(&transaction, "data_sources.okr_mode", &next.okr_mode)?;
    write_setting(&transaction, "data_sources.task_mode", &next.task_mode)?;
    write_setting(&transaction, "data_sources.task_scope", &next.task_scope)?;
    enqueue(
        &transaction,
        "data_sources.update",
        json!({
            "okrMode": next.okr_mode,
            "taskMode": next.task_mode,
            "taskScope": next.task_scope,
            "expectedRevision": current.revision,
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(next)
}

fn enqueue(
    connection: &Connection,
    event_type: &str,
    payload: serde_json::Value,
) -> Result<(), String> {
    // These resource-level writes carry their own expectedRevision. Using the
    // global Observer revision as well would reject a valid edit whenever an
    // unrelated task, companion, or summary update advances the snapshot.
    let base_revision = if matches!(
        event_type,
        "supervision_schedule.apply" | "daily_plan.update" | "daily_candidates.accept"
    ) {
        0
    } else {
        setting(connection, "sync.base_revision")?
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0)
    };
    connection
        .execute(
            "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status) VALUES (?1, ?2, ?3, ?4, ?5, 'pending')",
            params![Uuid::new_v4().to_string(), event_type, payload.to_string(), now_iso(), base_revision],
        )
        .map_err(|error| error.to_string())?;
    // Every caller of `enqueue` is a user- or app-initiated mutation. The
    // conflict requeues inside `sync_once` write to the outbox directly and
    // deliberately do not signal, so a failing batch cannot spin the scheduler.
    SYNC_WAKE.notify_one();
    Ok(())
}

const FOCUS_RUNTIME_SETTING: &str = "focus.runtime";
const POMODORO_COMPLETED_OUTCOME: &str = "pomodoro_completed";
const TASK_COMPLETED_OUTCOME: &str = "task_completed";

/// Whether the companion slot is deployed and enabled in the cached schedule.
/// Pure over the schedule so the break-trigger decision is unit-testable.
fn companion_break_chat_ready(schedule: &DesktopSupervisionSchedule) -> bool {
    schedule.slots.iter().any(|slot| {
        slot.id == "companion" && slot.enabled && slot.job_id.is_some() && slot.status != "disabled"
    })
}

/// When the companion slot is deployed and enabled, enqueue a break-time
/// `supervision_schedule.run` so the character greets during the break. The
/// plugin-side presence gate still decides whether the greeting actually
/// happens, so this only requests, never forces, contact.
fn enqueue_companion_break_chat(state: &State<'_, AppState>) -> Result<bool, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    enqueue_companion_chat_run(&connection)
}

fn enqueue_companion_chat_run(connection: &Connection) -> Result<bool, String> {
    let schedule = load_supervision_schedule(connection)?;
    if !companion_break_chat_ready(&schedule) {
        return Ok(false);
    }
    enqueue(
        connection,
        "supervision_schedule.run",
        serde_json::json!({ "slot": "companion", "confirmed": true }),
    )?;
    Ok(true)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TaskIdAlias {
    pub(crate) local_id: String,
    pub(crate) provider_id: String,
}

fn replace_task_id_in_json(value: &mut Value, local_id: &str, provider_id: &str) -> bool {
    let mut changed = false;
    match value {
        Value::Object(object) => {
            for (key, item) in object.iter_mut() {
                if matches!(key.as_str(), "taskId" | "task_id") && item.as_str() == Some(local_id) {
                    *item = Value::String(provider_id.to_string());
                    changed = true;
                } else if matches!(key.as_str(), "taskIds" | "task_ids") {
                    if let Value::Array(ids) = item {
                        for id in ids {
                            if id.as_str() == Some(local_id) {
                                *id = Value::String(provider_id.to_string());
                                changed = true;
                            }
                        }
                    }
                } else if replace_task_id_in_json(item, local_id, provider_id) {
                    changed = true;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                if replace_task_id_in_json(item, local_id, provider_id) {
                    changed = true;
                }
            }
        }
        _ => {}
    }
    changed
}

fn remap_json_task_list(
    value: &str,
    local_id: &str,
    provider_id: &str,
) -> Result<Option<String>, String> {
    let mut ids = serde_json::from_str::<Vec<String>>(value).map_err(|error| error.to_string())?;
    let mut changed = false;
    for id in &mut ids {
        if id == local_id {
            *id = provider_id.to_string();
            changed = true;
        }
    }
    if changed {
        let mut seen = HashSet::new();
        ids.retain(|id| seen.insert(id.clone()));
        serde_json::to_string(&ids)
            .map(Some)
            .map_err(|error| error.to_string())
    } else {
        Ok(None)
    }
}

pub(crate) fn remap_task_references(
    connection: &Connection,
    local_id: &str,
    provider_id: &str,
) -> Result<(), String> {
    if local_id == provider_id {
        return Ok(());
    }
    for table in [
        "focus_sessions",
        "time_entries",
        "activity_summaries",
        "daily_candidates",
        "classification_jobs",
    ] {
        connection
            .execute(
                &format!("UPDATE {table} SET task_id = ?1 WHERE task_id = ?2"),
                params![provider_id, local_id],
            )
            .map_err(|error| error.to_string())?;
    }
    connection
        .execute(
            "DELETE FROM recommendations WHERE task_id = ?1",
            params![provider_id],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "UPDATE recommendations SET task_id = ?1 WHERE task_id = ?2",
            params![provider_id, local_id],
        )
        .map_err(|error| error.to_string())?;

    let plans = {
        let mut statement = connection
            .prepare("SELECT date, task_ids FROM daily_plans")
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
    for (date, task_ids) in plans {
        if let Some(updated) = remap_json_task_list(&task_ids, local_id, provider_id)? {
            connection
                .execute(
                    "UPDATE daily_plans SET task_ids = ?1 WHERE date = ?2",
                    params![updated, date],
                )
                .map_err(|error| error.to_string())?;
        }
    }

    let summaries = {
        let mut statement = connection
            .prepare("SELECT date, planned_task_ids, completed_task_ids FROM daily_summaries")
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
    for (date, planned, completed) in summaries {
        let next_planned =
            remap_json_task_list(&planned, local_id, provider_id)?.unwrap_or(planned);
        let next_completed =
            remap_json_task_list(&completed, local_id, provider_id)?.unwrap_or(completed);
        connection
            .execute(
                "UPDATE daily_summaries SET planned_task_ids = ?1, completed_task_ids = ?2 WHERE date = ?3",
                params![next_planned, next_completed, date],
            )
            .map_err(|error| error.to_string())?;
    }

    let outbox_rows = {
        let mut statement = connection
            .prepare("SELECT event_id, payload FROM outbox")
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
    for (event_id, payload) in outbox_rows {
        let mut value = serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null);
        if replace_task_id_in_json(&mut value, local_id, provider_id) {
            connection
                .execute(
                    "UPDATE outbox SET payload = ?1 WHERE event_id = ?2",
                    params![value.to_string(), event_id],
                )
                .map_err(|error| error.to_string())?;
        }
    }

    if let Some(value) = setting(connection, FOCUS_RUNTIME_SETTING)? {
        let mut runtime = serde_json::from_str::<Value>(&value).unwrap_or(Value::Null);
        if replace_task_id_in_json(&mut runtime, local_id, provider_id) {
            write_setting(connection, FOCUS_RUNTIME_SETTING, &runtime.to_string())?;
        }
    }

    let provider_exists = connection
        .query_row(
            "SELECT 1 FROM tasks WHERE id = ?1 LIMIT 1",
            params![provider_id],
            |_| Ok(()),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .is_some();
    if provider_exists {
        connection
            .execute("DELETE FROM tasks WHERE id = ?1", params![local_id])
            .map_err(|error| error.to_string())?;
    } else {
        connection
            .execute(
                "UPDATE tasks SET id = ?1 WHERE id = ?2",
                params![provider_id, local_id],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn unique_task_with_title(
    connection: &Connection,
    title: &str,
) -> Result<Option<DesktopTask>, String> {
    let ids = {
        let mut statement = connection
            .prepare(
                "SELECT id FROM tasks WHERE title = ?1 AND status NOT IN ('completed', 'cancelled') LIMIT 2",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![title], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };
    if ids.len() == 1 {
        load_task(connection, &ids[0])
    } else {
        Ok(None)
    }
}

fn persist_pomodoro_runtime(
    connection: &Connection,
    runtime: &PomodoroRuntime,
) -> Result<(), String> {
    let value = serde_json::to_string(runtime).map_err(|error| error.to_string())?;
    write_setting(connection, FOCUS_RUNTIME_SETTING, &value)
}

fn load_pomodoro_runtime(connection: &Connection) -> Result<PomodoroRuntime, String> {
    setting(connection, FOCUS_RUNTIME_SETTING)?
        .map(|value| serde_json::from_str(&value).map_err(|error| error.to_string()))
        .transpose()
        .map(|runtime| runtime.unwrap_or_default())
}

fn focus_session_accumulated(connection: &Connection, session_id: &str) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT accumulated_seconds FROM focus_sessions WHERE id = ?1",
            params![session_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())
        .map(|value| value.unwrap_or(0))
}

fn active_segment_elapsed(connection: &Connection, session_id: &str) -> Result<i64, String> {
    let started_at = connection
        .query_row(
            "SELECT started_at FROM time_entries
             WHERE focus_session_id = ?1 AND stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
            params![session_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(started_at
        .as_deref()
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .map(|value| {
            (Utc::now() - value.with_timezone(&Utc))
                .num_seconds()
                .max(0)
        })
        .unwrap_or(0))
}

fn focus_session_elapsed(connection: &Connection, session_id: &str) -> Result<i64, String> {
    Ok(focus_session_accumulated(connection, session_id)?
        + active_segment_elapsed(connection, session_id)?)
}

fn start_focus_segment(
    connection: &Connection,
    session_id: &str,
    task_id: &str,
    description: &str,
) -> Result<String, String> {
    if active_time_entry(connection)?.is_some() {
        return Err("另一条计时仍在运行，请先保存或结束它再继续".into());
    }
    let id = Uuid::new_v4().to_string();
    let started_at = now_iso();
    connection
        .execute(
            "INSERT INTO time_entries
             (id, focus_session_id, task_id, description, project, started_at, provider, sync_state)
             VALUES (?1, ?2, ?3, ?4, 'Xinmo', ?5, 'local', 'pending')",
            params![id, session_id, task_id, description, started_at],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        connection,
        "time.start",
        json!({
            "timeEntryId": id,
            "taskId": task_id,
            "description": description,
            "project": "Xinmo",
            "startedAt": started_at,
        }),
    )?;
    Ok(id)
}

fn stop_focus_segment_at(
    connection: &Connection,
    session_id: &str,
    stopped_at: &str,
) -> Result<i64, String> {
    let active = connection
        .query_row(
            "SELECT id, started_at FROM time_entries
             WHERE focus_session_id = ?1 AND stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
            params![session_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((id, started_at)) = active else {
        return Ok(0);
    };
    let started = DateTime::parse_from_rfc3339(&started_at)
        .map(|value| value.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    let stopped = DateTime::parse_from_rfc3339(stopped_at)
        .map(|value| value.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    let duration = (stopped - started).num_seconds().max(0);
    connection
        .execute(
            "UPDATE time_entries SET stopped_at = ?1, duration_seconds = ?2, sync_state = 'pending'
             WHERE id = ?3",
            params![stopped_at, duration, id],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "UPDATE focus_sessions SET accumulated_seconds = accumulated_seconds + ?1,
               updated_at = ?2 WHERE id = ?3",
            params![duration, now_iso(), session_id],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        connection,
        "time.stop",
        json!({ "timeEntryId": id, "stoppedAt": stopped_at }),
    )?;
    Ok(duration)
}

fn stop_legacy_time_entry_at(connection: &Connection, stopped_at: &str) -> Result<(), String> {
    let active = connection
        .query_row(
            "SELECT id, started_at FROM time_entries
             WHERE focus_session_id IS NULL AND stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((id, started_at)) = active else {
        return Ok(());
    };
    let started = DateTime::parse_from_rfc3339(&started_at)
        .map(|value| value.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    let stopped = DateTime::parse_from_rfc3339(stopped_at)
        .map(|value| value.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    let duration = (stopped - started).num_seconds().max(0);
    connection
        .execute(
            "UPDATE time_entries SET stopped_at = ?1, duration_seconds = ?2, sync_state = 'pending'
             WHERE id = ?3",
            params![stopped_at, duration, id],
        )
        .map_err(|error| error.to_string())?;
    if !sync::has_time_stop_intent(connection, &id)? {
        enqueue(
            connection,
            "time.stop",
            json!({ "timeEntryId": id, "stoppedAt": stopped_at }),
        )?;
    }
    Ok(())
}

fn stop_active_legacy_time_entry(
    connection: &Connection,
    stopped_at: &str,
) -> Result<bool, String> {
    let is_legacy = active_time_entry(connection)?
        .map(|entry| entry.focus_session_id.is_none())
        .unwrap_or(false);
    if is_legacy {
        stop_legacy_time_entry_at(connection, stopped_at)?;
    }
    Ok(is_legacy)
}

fn stop_duplicate_legacy_time_entry(
    connection: &Connection,
    focus: &PomodoroSnapshot,
    stopped_at: &str,
) -> Result<bool, String> {
    if focus.phase != "focus" || focus.status != "paused" {
        return Ok(false);
    }
    let Some(focus_task_id) = focus.task_id.as_deref() else {
        return Ok(false);
    };
    let is_duplicate = active_time_entry(connection)?.is_some_and(|entry| {
        entry.focus_session_id.is_none() && entry.task_id.as_deref() == Some(focus_task_id)
    });
    if is_duplicate {
        stop_legacy_time_entry_at(connection, stopped_at)?;
    }
    Ok(is_duplicate)
}

fn finish_focus_session_at(
    connection: &Connection,
    session_id: &str,
    outcome: &str,
    stopped_at: &str,
) -> Result<(), String> {
    stop_focus_segment_at(connection, session_id, stopped_at)?;
    connection
        .execute(
            "UPDATE focus_sessions SET status = 'completed', outcome = ?1, ended_at = ?2,
               updated_at = ?2 WHERE id = ?3",
            params![outcome, stopped_at, session_id],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn finished_focus_runtime(current: &PomodoroRuntime) -> PomodoroRuntime {
    PomodoroRuntime {
        completed_focus_sessions: current.completed_focus_sessions,
        ..PomodoroRuntime::default()
    }
}

fn finish_bound_focus_for_task(
    connection: &Connection,
    current: &PomodoroRuntime,
    task_id: &str,
    stopped_at: &str,
) -> Result<Option<PomodoroRuntime>, String> {
    if current.task_id.as_deref() != Some(task_id) || current.status == "idle" {
        return Ok(None);
    }
    if let Some(session_id) = current.session_id.as_deref() {
        finish_focus_session_at(connection, session_id, TASK_COMPLETED_OUTCOME, stopped_at)?;
    }
    let next = finished_focus_runtime(current);
    persist_pomodoro_runtime(connection, &next)?;
    Ok(Some(next))
}

fn record_completed_task_pomodoro(
    connection: &Connection,
    task_id: &str,
    completed_at: &str,
) -> Result<(), String> {
    let task_revision = connection
        .query_row(
            "SELECT revision FROM tasks WHERE id = ?1",
            params![task_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some(task_revision) = task_revision else {
        return Ok(());
    };
    connection
        .execute(
            "UPDATE tasks SET completed_pomodoros = completed_pomodoros + 1,
               revision = revision + 1, updated_at = ?1, sync_state = 'pending' WHERE id = ?2",
            params![completed_at, task_id],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        connection,
        "task.record_pomodoro",
        json!({
            "taskId": task_id,
            "completedAt": completed_at,
            "expectedRevision": task_revision,
        }),
    )
}

fn finish_natural_pomodoro(
    connection: &Connection,
    session_id: Option<&str>,
    task_id: Option<&str>,
    stopped_at: &str,
) -> Result<(), String> {
    if let Some(session_id) = session_id {
        finish_focus_session_at(
            connection,
            session_id,
            POMODORO_COMPLETED_OUTCOME,
            stopped_at,
        )?;
        if let Some(task_id) = task_id {
            record_completed_task_pomodoro(connection, task_id, stopped_at)?;
        }
    }
    Ok(())
}

fn restore_pomodoro_runtime(connection: &mut Connection) -> Result<PomodoroRuntime, String> {
    let mut runtime = load_pomodoro_runtime(connection)?;
    let now = unix_seconds();
    let session_id = runtime.session_id.clone();
    let task_id = runtime.task_id.clone();
    let mut stopped_at = None;
    if runtime.status == "running" {
        let planned_end = runtime.last_tick_at.unwrap_or(now) + runtime.remaining_seconds.max(0);
        let finished_phase = runtime.refresh(now);
        if finished_phase.as_deref() == Some("focus") {
            stopped_at = Some(
                Utc.timestamp_opt(planned_end.min(now), 0)
                    .single()
                    .unwrap_or_else(Utc::now)
                    .to_rfc3339(),
            );
        }
    }
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    if let (Some(session_id), Some(stopped_at)) = (session_id.as_deref(), stopped_at.as_deref()) {
        finish_natural_pomodoro(
            &transaction,
            Some(session_id),
            task_id.as_deref(),
            stopped_at,
        )?;
    }
    persist_pomodoro_runtime(&transaction, &runtime)?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(runtime)
}

fn default_supervision_schedule(
    connection: &Connection,
) -> Result<DesktopSupervisionSchedule, String> {
    Ok(DesktopSupervisionSchedule {
        revision: 0,
        timezone: "Asia/Shanghai".into(),
        agent_id: setting(connection, "sync.agent_id")?.unwrap_or_else(|| "main".into()),
        channel: "last".into(),
        to: None,
        account: None,
        slots: vec![
            DesktopSupervisionScheduleSlot {
                id: "morning".into(),
                enabled: true,
                cron: "30 8 * * *".into(),
                job_id: None,
                status: "not_deployed".into(),
                next_run_at: None,
                last_run_at: None,
                last_error: None,
            },
            DesktopSupervisionScheduleSlot {
                id: "checkin".into(),
                enabled: true,
                cron: "0 14 * * *".into(),
                job_id: None,
                status: "not_deployed".into(),
                next_run_at: None,
                last_run_at: None,
                last_error: None,
            },
            DesktopSupervisionScheduleSlot {
                id: "evening".into(),
                enabled: true,
                cron: "30 21 * * *".into(),
                job_id: None,
                status: "not_deployed".into(),
                next_run_at: None,
                last_run_at: None,
                last_error: None,
            },
            DesktopSupervisionScheduleSlot {
                id: "companion".into(),
                enabled: false,
                cron: "3 15 * * *".into(),
                job_id: None,
                status: "not_deployed".into(),
                next_run_at: None,
                last_run_at: None,
                last_error: None,
            },
        ],
        scheduler: DesktopSupervisionScheduler {
            available: false,
            enabled: None,
            next_wake_at: None,
        },
        last_applied_at: None,
        last_refreshed_at: None,
        last_error: None,
        sync_state: "synced".into(),
    })
}

fn load_supervision_schedule(
    connection: &Connection,
) -> Result<DesktopSupervisionSchedule, String> {
    let stored: Option<(String, i64, String)> = connection
        .query_row(
            "SELECT payload, revision, sync_state FROM supervision_schedules WHERE id = 'default'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((payload, revision, sync_state)) = stored else {
        return default_supervision_schedule(connection);
    };
    let mut schedule = serde_json::from_str::<DesktopSupervisionSchedule>(&payload)
        .map_err(|error| format!("监督日程缓存格式无效: {error}"))?;
    // 旧版本只存三条监督时段；升级后补齐默认关闭的陪伴问候，避免旧缓存无法重新部署。
    if !schedule.slots.iter().any(|slot| slot.id == "companion") {
        schedule.slots.push(DesktopSupervisionScheduleSlot {
            id: "companion".into(),
            enabled: false,
            cron: "3 15 * * *".into(),
            job_id: None,
            status: "not_deployed".into(),
            next_run_at: None,
            last_run_at: None,
            last_error: None,
        });
    }
    schedule.revision = revision;
    schedule.sync_state = sync_state;
    Ok(schedule)
}

fn load_gamification(connection: &Connection) -> Result<Option<DesktopGamification>, String> {
    let payload = connection
        .query_row(
            "SELECT payload FROM gamification_state WHERE id = 'default'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some(payload) = payload else {
        return Ok(None);
    };
    serde_json::from_str::<DesktopGamification>(&payload)
        .map(Some)
        .map_err(|error| format!("激励状态缓存格式无效: {error}"))
}

fn load_companion(connection: &Connection) -> Result<Option<DesktopCompanion>, String> {
    let payload = connection
        .query_row(
            "SELECT payload FROM companion_state WHERE id = 'default'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some(payload) = payload else {
        return Ok(None);
    };
    serde_json::from_str::<DesktopCompanion>(&payload)
        .map(Some)
        .map_err(|error| format!("角色露面缓存格式无效: {error}"))
}

fn valid_schedule_cron(value: &str) -> bool {
    let fields = value.split_whitespace().collect::<Vec<_>>();
    fields.len() == 5
        && fields.iter().all(|field| {
            !field.is_empty()
                && field
                    .chars()
                    .all(|ch| ch.is_ascii_digit() || "*/,-".contains(ch))
        })
}

fn valid_schedule_agent(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
}

fn load_synced_recommendations(connection: &Connection) -> Result<Vec<Recommendation>, String> {
    let mut statement = connection
        .prepare("SELECT task_id, score, reasons, suggested_pomodoros FROM recommendations ORDER BY score DESC")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let reasons: String = row.get(2)?;
            Ok(Recommendation {
                task_id: row.get(0)?,
                score: row.get(1)?,
                reasons: serde_json::from_str(&reasons).unwrap_or_default(),
                suggested_pomodoros: row.get(3)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn desktop_task_from_row(row: &Row<'_>) -> rusqlite::Result<DesktopTask> {
    let acceptance_criteria: String = row.get(23)?;
    let acceptance_evidence: String = row.get(24)?;
    let acceptance_history: String = row.get(30)?;
    let blocked_by_task_ids: String = row.get(33)?;
    let related_task_ids: String = row.get(34)?;
    let codex_thread_id: Option<String> = row.get(20)?;
    let invalid_binding = || rusqlite::Error::FromSqlConversionFailure(44, rusqlite::types::Type::Text,
        Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, "保存的 AI 会话无效或与旧 Codex 标识不一致，请修复绑定")));
    let ai_session = row.get::<_, Option<String>>(44)?.map(|value| serde_json::from_str::<AiSession>(&value))
        .transpose().map_err(|_| invalid_binding())?;
    if let Some(binding) = &ai_session {
        binding.validate().map_err(|_| invalid_binding())?;
        if codex_thread_id.as_ref().is_some_and(|legacy| binding.provider != "codex" || legacy != &binding.session_id) {
            return Err(invalid_binding());
        }
    }
    Ok(DesktopTask {
        id: row.get(0)?,
        title: row.get(1)?,
        lifecycle_stage: row.get(40)?,
        captured_text: row.get(41)?,
        captured_at: row.get(42)?,
        archived_at: row.get(43)?,
        description: row.get(2)?,
        status: row.get(3)?,
        priority: row.get(4)?,
        tier: row.get(5)?,
        due_at: row.get(6)?,
        planned_start_at: row.get(31)?,
        planned_end_at: row.get(32)?,
        blocked_by_task_ids: serde_json::from_str(&blocked_by_task_ids).unwrap_or_default(),
        related_task_ids: serde_json::from_str(&related_task_ids).unwrap_or_default(),
        completed_at: row.get(7)?,
        estimated_pomodoros: row.get(8)?,
        completed_pomodoros: row.get(9)?,
        objective_id: row.get(10)?,
        key_result_id: row.get(11)?,
        project_id: row.get(12)?,
        classification_status: row.get(13)?,
        classification_confidence: row.get(14)?,
        classification_reason: row.get(15)?,
        classification_locked: row.get(16)?,
        origin_type: row.get(17)?,
        origin_agent_id: row.get(18)?,
        origin_channel: row.get(19)?,
        codex_thread_id,
        ai_session,
        codex_project_id: row.get(21)?,
        workflow_state: row.get(22)?,
        acceptance_criteria: serde_json::from_str(&acceptance_criteria).unwrap_or_default(),
        acceptance_evidence: serde_json::from_str(&acceptance_evidence).unwrap_or_default(),
        review_note: row.get(25)?,
        accepted_at: row.get(26)?,
        accepted_by: row.get(27)?,
        acceptance_source: row.get(28)?,
        acceptance_note: row.get(29)?,
        acceptance_history: serde_json::from_str(&acceptance_history).unwrap_or_default(),
        attachments: Vec::new(),
        provider: row.get(35)?,
        external_url: row.get(36)?,
        linked_provider: row.get(37)?,
        revision: row.get(38)?,
        sync_state: row.get(39)?,
    })
}

fn task_attachment_from_row(row: &Row<'_>) -> rusqlite::Result<TaskAttachment> {
    let width = row.get::<_, i64>(7)?;
    let height = row.get::<_, i64>(8)?;
    Ok(TaskAttachment {
        id: row.get(0)?,
        task_id: row.get(1)?,
        kind: row.get(2)?,
        mime_type: row.get(3)?,
        file_name: row.get(4)?,
        local_path: row.get(5)?,
        sha256: row.get(6)?,
        width: width.max(0) as u32,
        height: height.max(0) as u32,
        source: row.get(9)?,
        created_at: row.get(10)?,
    })
}

fn load_task_attachments(
    connection: &Connection,
    task_id: &str,
) -> Result<Vec<TaskAttachment>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, task_id, kind, mime_type, file_name, local_path, sha256, width, height, source, created_at
             FROM task_attachments WHERE task_id = ?1 ORDER BY created_at, id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![task_id], task_attachment_from_row)
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn normalized_attachment_file_name(value: Option<String>) -> Option<String> {
    value.and_then(|value| {
        Path::new(value.trim())
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| name.chars().take(255).collect::<String>())
    })
}

fn task_image_format(
    bytes: &[u8],
) -> Result<(image::ImageFormat, &'static str, &'static str), String> {
    match image::guess_format(bytes)
        .map_err(|_| "无法识别图片格式，请粘贴 PNG 或 JPEG 图片".to_string())?
    {
        image::ImageFormat::Png => Ok((image::ImageFormat::Png, "image/png", "png")),
        image::ImageFormat::Jpeg => Ok((image::ImageFormat::Jpeg, "image/jpeg", "jpg")),
        _ => Err("暂时只支持 PNG 和 JPEG 图片".into()),
    }
}

#[tauri::command]
fn save_task_image_attachment(
    task_id: String,
    file_name: Option<String>,
    mime_type: String,
    bytes: Vec<u8>,
    source: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TaskAttachment, String> {
    if !mime_type.starts_with("image/") {
        return Err("只能添加图片附件".into());
    }
    if bytes.is_empty() {
        return Err("图片内容为空，请重新粘贴".into());
    }
    if bytes.len() > MAX_TASK_IMAGE_BYTES {
        return Err("单张图片不能超过 15 MB".into());
    }
    if !matches!(source.as_str(), "clipboard" | "drag" | "capture") {
        return Err("图片来源无效".into());
    }
    let (format, actual_mime_type, extension) = task_image_format(&bytes)?;
    let decoded = image::load_from_memory_with_format(&bytes, format)
        .map_err(|_| "图片内容已损坏，请重新粘贴".to_string())?;
    let width = decoded.width();
    let height = decoded.height();
    if width == 0
        || height == 0
        || width > MAX_TASK_IMAGE_DIMENSION
        || height > MAX_TASK_IMAGE_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_TASK_IMAGE_PIXELS
    {
        return Err("图片尺寸过大，请先缩小后再粘贴".into());
    }

    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, &task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.status == "cancelled" {
        return Err("已取消的任务不能添加附件".into());
    }
    let count = connection
        .query_row(
            "SELECT COUNT(*) FROM task_attachments WHERE task_id = ?1",
            params![task_id],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())?;
    if count >= MAX_TASK_IMAGE_ATTACHMENTS {
        return Err("单个任务最多添加 4 张截图".into());
    }

    let attachment_id = Uuid::new_v4().to_string();
    let attachment_root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位心魔数据目录: {error}"))?
        .join("task-attachments");
    fs::create_dir_all(&attachment_root).map_err(|error| format!("无法创建附件目录: {error}"))?;
    #[cfg(target_os = "macos")]
    fs::set_permissions(&attachment_root, fs::Permissions::from_mode(0o700))
        .map_err(|error| format!("无法保护附件目录权限: {error}"))?;
    let local_path = attachment_root.join(format!("{attachment_id}.{extension}"));
    fs::write(&local_path, &bytes).map_err(|error| format!("无法保存图片附件: {error}"))?;
    #[cfg(target_os = "macos")]
    fs::set_permissions(&local_path, fs::Permissions::from_mode(0o600))
        .map_err(|error| format!("无法保护图片附件权限: {error}"))?;

    let attachment = TaskAttachment {
        id: attachment_id,
        task_id,
        kind: "image".into(),
        mime_type: actual_mime_type.into(),
        file_name: normalized_attachment_file_name(file_name),
        local_path: local_path.to_string_lossy().into_owned(),
        sha256: format!("{:x}", Sha256::digest(&bytes)),
        width,
        height,
        source,
        created_at: now_iso(),
    };
    if let Err(error) = connection.execute(
        "INSERT INTO task_attachments
         (id, task_id, kind, mime_type, file_name, local_path, sha256, width, height, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            attachment.id,
            attachment.task_id,
            attachment.kind,
            attachment.mime_type,
            attachment.file_name,
            attachment.local_path,
            attachment.sha256,
            attachment.width,
            attachment.height,
            attachment.source,
            attachment.created_at,
        ],
    ) {
        let _ = fs::remove_file(&local_path);
        return Err(error.to_string());
    }
    Ok(attachment)
}

fn load_task(connection: &Connection, task_id: &str) -> Result<Option<DesktopTask>, String> {
    let mut task = connection
        .query_row(
            "SELECT id, title, description, status, priority, tier, due_at, completed_at, estimated_pomodoros, completed_pomodoros, objective_id, key_result_id, project_id, classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_agent_id, origin_channel, codex_thread_id, codex_project_id, workflow_state, acceptance_criteria, acceptance_evidence, review_note, accepted_at, accepted_by, acceptance_source, acceptance_note, acceptance_history, planned_start_at, planned_end_at, blocked_by_task_ids, related_task_ids, provider, external_url, linked_provider, revision, sync_state, lifecycle_stage, captured_text, captured_at, archived_at, ai_session
             FROM tasks WHERE id = ?1",
            params![task_id],
            desktop_task_from_row,
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if let Some(task) = task.as_mut() {
        task.attachments = load_task_attachments(connection, task_id)?;
    }
    Ok(task)
}

fn load_tasks(connection: &Connection) -> Result<Vec<DesktopTask>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, title, description, status, priority, tier, due_at, completed_at, estimated_pomodoros, completed_pomodoros, objective_id, key_result_id, project_id, classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_agent_id, origin_channel, codex_thread_id, codex_project_id, workflow_state, acceptance_criteria, acceptance_evidence, review_note, accepted_at, accepted_by, acceptance_source, acceptance_note, acceptance_history, planned_start_at, planned_end_at, blocked_by_task_ids, related_task_ids, provider, external_url, linked_provider, revision, sync_state, lifecycle_stage, captured_text, captured_at, archived_at, ai_session
             FROM tasks ORDER BY CASE workflow_state WHEN 'awaiting_acceptance' THEN 0 WHEN 'changes_requested' THEN 1 ELSE 2 END,
               COALESCE(project_id, key_result_id, ''), CASE status WHEN 'completed' THEN 1 ELSE 0 END,
               priority DESC, due_at IS NULL, due_at, updated_at",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], desktop_task_from_row)
        .map_err(|error| error.to_string())?;
    let mut tasks = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    for task in &mut tasks {
        task.attachments = load_task_attachments(connection, &task.id)?;
    }
    Ok(tasks)
}

fn load_codex_projects(connection: &Connection) -> Result<Vec<CodexProject>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, workspace_path, created_at, updated_at
             FROM codex_projects ORDER BY lower(name), workspace_path",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(CodexProject {
                id: row.get(0)?,
                name: row.get(1)?,
                workspace_path: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn load_goals(connection: &Connection) -> Result<Vec<DesktopObjective>, String> {
    let mut key_result_statement = connection
        .prepare(
            "SELECT id, objective_id, title, status, progress, weight, due_at, provider, external_url, revision
             FROM key_results ORDER BY objective_id, due_at IS NULL, due_at, title",
        )
        .map_err(|error| error.to_string())?;
    let key_result_rows = key_result_statement
        .query_map([], |row| {
            Ok(DesktopKeyResult {
                id: row.get(0)?,
                objective_id: row.get(1)?,
                title: row.get(2)?,
                status: row.get(3)?,
                progress: row.get(4)?,
                weight: row.get(5)?,
                due_at: row.get(6)?,
                provider: row.get(7)?,
                external_url: row.get(8)?,
                revision: row.get(9)?,
            })
        })
        .map_err(|error| error.to_string())?;
    let mut key_results_by_objective: HashMap<String, Vec<DesktopKeyResult>> = HashMap::new();
    for key_result in key_result_rows {
        let key_result = key_result.map_err(|error| error.to_string())?;
        key_results_by_objective
            .entry(key_result.objective_id.clone())
            .or_default()
            .push(key_result);
    }

    let mut objective_statement = connection
        .prepare(
            "SELECT id, title, description, status, weight, provider, external_url, revision
             FROM objectives ORDER BY status = 'completed', weight DESC, title",
        )
        .map_err(|error| error.to_string())?;
    let objective_rows = objective_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, f64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    objective_rows
        .map(|row| {
            let (id, title, description, status, weight, provider, external_url, revision) =
                row.map_err(|error| error.to_string())?;
            Ok(DesktopObjective {
                key_results: key_results_by_objective.remove(&id).unwrap_or_default(),
                id,
                title,
                description,
                status,
                weight,
                provider,
                external_url,
                revision,
            })
        })
        .collect()
}

fn today_key() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn parse_string_list(value: &str) -> Vec<String> {
    serde_json::from_str(value).unwrap_or_default()
}

fn load_projects(connection: &Connection) -> Result<Vec<DesktopProject>, String> {
    let mut statement = connection
        .prepare("SELECT id, title, description, status, primary_key_result_id, supporting_key_result_ids, due_at, feishu_task_list_id, revision, sync_state FROM projects ORDER BY status = 'completed', due_at IS NULL, due_at, title")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let supporting: String = row.get(5)?;
            Ok(DesktopProject {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                status: row.get(3)?,
                primary_key_result_id: row.get(4)?,
                supporting_key_result_ids: parse_string_list(&supporting),
                due_at: row.get(6)?,
                feishu_task_list_id: row.get(7)?,
                revision: row.get(8)?,
                sync_state: row.get(9)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn load_daily_candidates(connection: &Connection) -> Result<Vec<DesktopDailyCandidate>, String> {
    let mut statement = connection.prepare(
        "SELECT id, date, kind, status, task_id, proposed_title, objective_id, key_result_id, project_id, reason, score, estimated_pomodoros, generated_by_agent_id, revision
         FROM daily_candidates WHERE date = ?1 AND status = 'pending' ORDER BY score DESC, updated_at"
    ).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![today_key()], |row| {
            Ok(DesktopDailyCandidate {
                id: row.get(0)?,
                date: row.get(1)?,
                kind: row.get(2)?,
                status: row.get(3)?,
                task_id: row.get(4)?,
                proposed_title: row.get(5)?,
                objective_id: row.get(6)?,
                key_result_id: row.get(7)?,
                project_id: row.get(8)?,
                reason: row.get(9)?,
                score: row.get(10)?,
                estimated_pomodoros: row.get(11)?,
                generated_by_agent_id: row.get(12)?,
                revision: row.get(13)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn load_daily_plan(connection: &Connection) -> Result<Option<DesktopDailyPlan>, String> {
    connection
        .query_row(
            "SELECT date, task_ids, note, revision, sync_state FROM daily_plans WHERE date = ?1",
            params![today_key()],
            |row| {
                let task_ids: String = row.get(1)?;
                Ok(DesktopDailyPlan {
                    date: row.get(0)?,
                    task_ids: parse_string_list(&task_ids),
                    note: row.get(2)?,
                    revision: row.get(3)?,
                    sync_state: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())
}

fn local_day_bounds() -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    let date = Local::now().date_naive();
    let start = Local
        .from_local_datetime(
            &date
                .and_hms_opt(0, 0, 0)
                .ok_or_else(|| "无法计算本地日期".to_string())?,
        )
        .earliest()
        .ok_or_else(|| "无法计算本地日期".to_string())?;
    let end_date = date
        .succ_opt()
        .ok_or_else(|| "无法计算次日日期".to_string())?;
    let end = Local
        .from_local_datetime(
            &end_date
                .and_hms_opt(0, 0, 0)
                .ok_or_else(|| "无法计算次日日期".to_string())?,
        )
        .earliest()
        .ok_or_else(|| "无法计算次日日期".to_string())?;
    Ok((start.with_timezone(&Utc), end.with_timezone(&Utc)))
}

fn local_tracked_seconds(connection: &Connection) -> Result<i64, String> {
    let (since, until) = local_day_bounds()?;
    let mut statement = connection
        .prepare(
            "SELECT started_at, stopped_at FROM time_entries
             WHERE started_at < ?1 AND (stopped_at IS NULL OR stopped_at >= ?2)",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![until.to_rfc3339(), since.to_rfc3339()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .map_err(|error| error.to_string())?;
    let now = Utc::now();
    let mut total = 0_i64;
    for row in rows {
        let (started_at, stopped_at) = row.map_err(|error| error.to_string())?;
        let started_at = DateTime::parse_from_rfc3339(&started_at)
            .map(|value| value.with_timezone(&Utc))
            .unwrap_or(since)
            .max(since);
        let stopped_at = stopped_at
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .map(|value| value.with_timezone(&Utc))
            .unwrap_or(now)
            .min(until);
        total += (stopped_at - started_at).num_seconds().max(0);
    }
    Ok(total)
}

fn load_daily_summary(
    connection: &Connection,
    tasks: &[DesktopTask],
    plan: Option<&DesktopDailyPlan>,
) -> Result<DesktopDailySummary, String> {
    let date = today_key();
    let cached = connection
        .query_row(
            "SELECT planned, completed, completion_rate, overdue, unfinished, tracked_seconds,
                    planned_task_ids, completed_task_ids
             FROM daily_summaries WHERE date = ?1",
            params![date],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let cached_planned_ids = cached
        .as_ref()
        .map(|item| parse_string_list(&item.6))
        .unwrap_or_default();
    let existing_task_ids = tasks.iter().map(|task| &task.id).collect::<HashSet<_>>();
    let planned_task_ids = plan
        .map(|item| item.task_ids.clone())
        .unwrap_or(cached_planned_ids)
        .into_iter()
        .filter(|task_id| existing_task_ids.contains(task_id))
        .collect::<Vec<_>>();
    let planned_ids = planned_task_ids
        .iter()
        .collect::<std::collections::HashSet<_>>();
    let completed_task_ids = tasks
        .iter()
        .filter(|task| task.status == "completed" && planned_ids.contains(&task.id))
        .map(|task| task.id.clone())
        .collect::<Vec<_>>();
    let (since, _) = local_day_bounds()?;
    let overdue = tasks
        .iter()
        .filter(|task| {
            task.status != "completed"
                && task.status != "cancelled"
                && task
                    .due_at
                    .as_deref()
                    .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                    .is_some_and(|value| value.with_timezone(&Utc) < since)
        })
        .count() as i64;
    let unfinished = tasks
        .iter()
        .filter(|task| task.status != "completed" && task.status != "cancelled")
        .count() as i64;
    let planned = planned_task_ids.len() as i64;
    let completed = completed_task_ids.len() as i64;
    let cached_tracked = cached.as_ref().map(|item| item.5).unwrap_or(0);
    Ok(DesktopDailySummary {
        date,
        planned,
        completed,
        completion_rate: if planned > 0 {
            completed as f64 / planned as f64
        } else {
            0.0
        },
        overdue,
        unfinished,
        tracked_seconds: cached_tracked.max(local_tracked_seconds(connection)?),
        planned_task_ids,
        completed_task_ids,
    })
}

fn load_activity_summaries(connection: &Connection) -> Result<Vec<DesktopActivitySummary>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, focus_session_id, task_id, captured_at, category, applications, alignment, confidence, note
             FROM activity_summaries
             WHERE date(captured_at, 'localtime') = date('now', 'localtime')
             ORDER BY captured_at DESC LIMIT 20",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let applications: String = row.get(5)?;
            Ok(DesktopActivitySummary {
                id: row.get(0)?,
                focus_session_id: row.get(1)?,
                task_id: row.get(2)?,
                captured_at: row.get(3)?,
                category: row.get(4)?,
                applications: parse_string_list(&applications),
                alignment: row.get(6)?,
                confidence: row.get(7)?,
                note: row.get(8)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn active_time_entry(connection: &Connection) -> Result<Option<DesktopTimeEntry>, String> {
    connection
        .query_row(
            "SELECT id, focus_session_id, task_id, description, project, started_at
             FROM time_entries WHERE stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
            [],
            |row| {
                let started_at: String = row.get(5)?;
                let started = DateTime::parse_from_rfc3339(&started_at)
                    .map(|date| date.with_timezone(&Utc).timestamp())
                    .unwrap_or_else(|_| unix_seconds());
                Ok(DesktopTimeEntry {
                    id: row.get(0)?,
                    focus_session_id: row.get(1)?,
                    task_id: row.get(2)?,
                    description: row.get(3)?,
                    project: row.get(4)?,
                    started_at,
                    elapsed_seconds: (unix_seconds() - started).max(0),
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())
}

fn load_focus_segments(
    connection: &Connection,
    session_id: &str,
) -> Result<Vec<DesktopFocusSegment>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, started_at, stopped_at, duration_seconds
             FROM time_entries WHERE focus_session_id = ?1 ORDER BY started_at",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![session_id], |row| {
            let started_at: String = row.get(1)?;
            let stopped_at: Option<String> = row.get(2)?;
            let duration_seconds: Option<i64> = row.get(3)?;
            let running_seconds = DateTime::parse_from_rfc3339(&started_at)
                .map(|date| (Utc::now() - date.with_timezone(&Utc)).num_seconds().max(0))
                .unwrap_or(0);
            Ok(DesktopFocusSegment {
                id: row.get(0)?,
                started_at,
                stopped_at: stopped_at.clone(),
                duration_seconds: duration_seconds.unwrap_or_else(|| {
                    if stopped_at.is_none() {
                        running_seconds
                    } else {
                        0
                    }
                }),
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn load_recent_focus_sessions(
    connection: &Connection,
    activities: &[DesktopActivitySummary],
) -> Result<Vec<DesktopFocusSession>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, task_id, task_title, started_at, ended_at, status, outcome, accumulated_seconds
             FROM focus_sessions
             WHERE date(started_at, 'localtime') = date('now', 'localtime')
                OR date(ended_at, 'localtime') = date('now', 'localtime')
                OR ended_at IS NULL
             ORDER BY started_at DESC LIMIT 20",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    let mut sessions = Vec::new();
    for row in rows {
        let (id, task_id, task_title, started_at, ended_at, status, outcome, accumulated_seconds) =
            row.map_err(|error| error.to_string())?;
        let segments = load_focus_segments(connection, &id)?;
        let running_seconds = segments
            .iter()
            .filter(|segment| segment.stopped_at.is_none())
            .map(|segment| segment.duration_seconds)
            .sum::<i64>();
        sessions.push(DesktopFocusSession {
            id: id.clone(),
            task_id,
            task_title,
            started_at,
            ended_at,
            status,
            outcome,
            accumulated_seconds: accumulated_seconds + running_seconds,
            segments,
            activity_summaries: activities
                .iter()
                .filter(|activity| activity.focus_session_id.as_deref() == Some(id.as_str()))
                .cloned()
                .collect(),
        });
    }
    Ok(sessions)
}

fn completed_focus_sessions_today(connection: &Connection) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT COUNT(*) FROM focus_sessions
             WHERE (outcome = ?1 OR (outcome = 'completed' AND accumulated_seconds >= 1500))
               AND date(ended_at, 'localtime') = date('now', 'localtime')",
            params![POMODORO_COMPLETED_OUTCOME],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|error| error.to_string())
}

fn recommendations(tasks: &[DesktopTask]) -> Vec<Recommendation> {
    let now = Utc::now();
    let mut ranked = tasks
        .iter()
        .filter(|task| task.status != "completed" && task.status != "cancelled")
        .map(|task| {
            let urgency = task
                .due_at
                .as_deref()
                .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                .map(|due| {
                    let hours = (due.with_timezone(&Utc) - now).num_hours();
                    if hours <= 24 {
                        1.0
                    } else if hours <= 72 {
                        0.75
                    } else {
                        0.3
                    }
                })
                .unwrap_or(0.15);
            let continuity = if task.status == "in_progress" {
                1.0
            } else if task.completed_pomodoros > 0 {
                0.7
            } else {
                0.25
            };
            let impact = (task.priority as f64 / 3.0).clamp(0.15, 1.0);
            let score = impact * 0.45 + urgency * 0.35 + continuity * 0.2;
            let mut reasons = Vec::new();
            if task.priority >= 3 {
                reasons.push("当前优先级最高".into());
            }
            if urgency >= 0.75 {
                reasons.push("截止时间临近".into());
            }
            if continuity >= 0.7 {
                reasons.push("继续执行切换成本较低".into());
            }
            if reasons.is_empty() {
                reasons.push("适合当前执行窗口".into());
            }
            Recommendation {
                task_id: task.id.clone(),
                score,
                reasons,
                suggested_pomodoros: task.estimated_pomodoros.unwrap_or(1).clamp(1, 2),
            }
        })
        .collect::<Vec<_>>();
    ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
    ranked.truncate(3);
    ranked
}

fn tray_timer_title(remaining_seconds: i64) -> String {
    format!(
        "{:02}:{:02}",
        remaining_seconds / 60,
        remaining_seconds % 60
    )
}

#[cfg(target_os = "macos")]
fn tray_font() -> Option<&'static fontdue::Font> {
    static FONT: OnceLock<Option<fontdue::Font>> = OnceLock::new();
    FONT.get_or_init(|| {
        fs::read("/System/Library/Fonts/SFNS.ttf")
            .ok()
            .and_then(|bytes| {
                fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default()).ok()
            })
    })
    .as_ref()
}

#[cfg(target_os = "macos")]
struct TrayGlyph {
    width: usize,
    height: usize,
    ymin: i32,
    bitmap: Vec<u8>,
}

#[cfg(target_os = "macos")]
fn tray_glyphs() -> Option<&'static HashMap<char, TrayGlyph>> {
    static GLYPHS: OnceLock<Option<HashMap<char, TrayGlyph>>> = OnceLock::new();
    GLYPHS
        .get_or_init(|| {
            let font = tray_font()?;
            Some(
                "0123456789:"
                    .chars()
                    .map(|character| {
                        let (metrics, bitmap) = font.rasterize(character, 36.0);
                        (
                            character,
                            TrayGlyph {
                                width: metrics.width,
                                height: metrics.height,
                                ymin: metrics.ymin,
                                bitmap,
                            },
                        )
                    })
                    .collect(),
            )
        })
        .as_ref()
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct AlphaBounds {
    min_x: i32,
    min_y: i32,
    max_x: i32,
    max_y: i32,
}

#[cfg(target_os = "macos")]
fn alpha_bounds(
    pixels: &[u8],
    width: usize,
    height: usize,
    pixel_stride: usize,
    alpha_offset: usize,
    min_x: usize,
) -> Option<AlphaBounds> {
    let mut bounds: Option<AlphaBounds> = None;
    for y in 0..height {
        for x in min_x..width {
            let index = (y * width + x) * pixel_stride + alpha_offset;
            if pixels.get(index).copied().unwrap_or_default() == 0 {
                continue;
            }
            let x = x as i32;
            let y = y as i32;
            bounds = Some(match bounds {
                Some(current) => AlphaBounds {
                    min_x: current.min_x.min(x),
                    min_y: current.min_y.min(y),
                    max_x: current.max_x.max(x),
                    max_y: current.max_y.max(y),
                },
                None => AlphaBounds {
                    min_x: x,
                    min_y: y,
                    max_x: x,
                    max_y: y,
                },
            });
        }
    }
    bounds
}

#[cfg(target_os = "macos")]
fn tray_timer_slots() -> [(i32, i32); 5] {
    const TEXT_START: i32 = 52;
    const DIGIT_CELL_WIDTH: i32 = 23;
    const COLON_CELL_WIDTH: i32 = 12;
    [
        (TEXT_START, DIGIT_CELL_WIDTH),
        (TEXT_START + DIGIT_CELL_WIDTH, DIGIT_CELL_WIDTH),
        (TEXT_START + DIGIT_CELL_WIDTH * 2, COLON_CELL_WIDTH),
        (
            TEXT_START + DIGIT_CELL_WIDTH * 2 + COLON_CELL_WIDTH,
            DIGIT_CELL_WIDTH,
        ),
        (
            TEXT_START + DIGIT_CELL_WIDTH * 3 + COLON_CELL_WIDTH,
            DIGIT_CELL_WIDTH,
        ),
    ]
}

#[cfg(target_os = "macos")]
fn draw_tray_glyph(
    alpha: &mut [u8],
    width: usize,
    height: usize,
    glyph: &TrayGlyph,
    x: i32,
    y: i32,
) {
    for glyph_row in 0..glyph.height {
        for glyph_column in 0..glyph.width {
            let x = x + glyph_column as i32;
            let y = y + glyph_row as i32;
            if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
                continue;
            }
            let source_alpha = glyph.bitmap[glyph_row * glyph.width + glyph_column];
            let index = y as usize * width + x as usize;
            alpha[index] = alpha[index].max(source_alpha);
        }
    }
}

#[cfg(target_os = "macos")]
fn render_tray_image(remaining_seconds: i64) -> Option<tauri::image::Image<'static>> {
    const WIDTH: usize = 160;
    const HEIGHT: usize = 44;
    const BRAND_SIZE: usize = 44;
    const BASELINE: i32 = 39;
    const BRAND: &[u8] = include_bytes!("../icons/tray-brand.rgba");

    if BRAND.len() != BRAND_SIZE * BRAND_SIZE * 4 {
        return None;
    }

    let glyphs = tray_glyphs()?;
    let mut rgba = vec![0_u8; WIDTH * HEIGHT * 4];
    for y in 0..BRAND_SIZE {
        let source_start = y * BRAND_SIZE * 4;
        let target_start = y * WIDTH * 4;
        rgba[target_start..target_start + BRAND_SIZE * 4]
            .copy_from_slice(&BRAND[source_start..source_start + BRAND_SIZE * 4]);
    }

    let mut timer_alpha = vec![0_u8; WIDTH * HEIGHT];
    for (character, (cell_x, cell_width)) in tray_timer_title(remaining_seconds)
        .chars()
        .zip(tray_timer_slots())
    {
        let glyph = glyphs.get(&character)?;
        // Rasterized bitmaps already contain only visible glyph pixels. Centering the bitmap
        // itself keeps a narrow colon optically centered instead of applying its font bearing.
        let glyph_x = cell_x + (cell_width - glyph.width as i32) / 2;
        let glyph_y = BASELINE - glyph.height as i32 - glyph.ymin;
        draw_tray_glyph(&mut timer_alpha, WIDTH, HEIGHT, glyph, glyph_x, glyph_y);
    }

    let brand_bounds = alpha_bounds(BRAND, BRAND_SIZE, BRAND_SIZE, 4, 3, 0)?;
    let timer_bounds = alpha_bounds(&timer_alpha, WIDTH, HEIGHT, 1, 0, 0)?;
    let vertical_offset =
        (brand_bounds.min_y + brand_bounds.max_y - timer_bounds.min_y - timer_bounds.max_y) / 2;
    for (index, alpha) in timer_alpha.iter().copied().enumerate() {
        if alpha == 0 {
            continue;
        }
        let x = index % WIDTH;
        let y = index / WIDTH;
        let target_y = y as i32 + vertical_offset;
        if target_y < 0 || target_y >= HEIGHT as i32 {
            continue;
        }
        let target_index = (target_y as usize * WIDTH + x) * 4;
        rgba[target_index] = 255;
        rgba[target_index + 1] = 255;
        rgba[target_index + 2] = 255;
        rgba[target_index + 3] = rgba[target_index + 3].max(alpha);
    }

    Some(tauri::image::Image::new_owned(
        rgba,
        WIDTH as u32,
        HEIGHT as u32,
    ))
}

fn update_tray_title(app: &AppHandle, snapshot: &PomodoroSnapshot) {
    if let Some(tray) = app.tray_by_id("main") {
        let title = tray_timer_title(snapshot.remaining_seconds);
        #[cfg(target_os = "macos")]
        if let Some(image) = render_tray_image(snapshot.remaining_seconds) {
            let _ = tray.set_icon_with_as_template(Some(image), true);
            let _ = tray.set_title(None::<&str>);
        } else {
            let _ = tray.set_title(Some(&title));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = tray.set_title(Some(&title));

        let state = if snapshot.status == "running" {
            "专注中"
        } else {
            "已暂停"
        };
        let _ = tray.set_tooltip(Some(format!("心魔 · {state} · {title}")));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopTrendPoint {
    date: String,
    focus_seconds: i64,
    focus_sessions: i64,
    planned: Option<i64>,
    completed: Option<i64>,
}

fn local_date_key(value: &str) -> Option<String> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|parsed| parsed.with_timezone(&Local).format("%Y-%m-%d").to_string())
}

fn load_trend_stats(connection: &Connection, days: i64) -> Result<Vec<DesktopTrendPoint>, String> {
    let days = days.clamp(1, 90);
    let today = Local::now().date_naive();
    let first_date = today - chrono::Duration::days(days - 1);
    let first_key = first_date.format("%Y-%m-%d").to_string();
    let mut points: Vec<DesktopTrendPoint> = (0..days)
        .map(|offset| DesktopTrendPoint {
            date: (first_date + chrono::Duration::days(offset))
                .format("%Y-%m-%d")
                .to_string(),
            focus_seconds: 0,
            focus_sessions: 0,
            planned: None,
            completed: None,
        })
        .collect();
    let index_of = |date: &str, points: &[DesktopTrendPoint]| {
        points.iter().position(|point| point.date == date)
    };

    // Sessions spanning midnight are attributed to their local start day. The UTC
    // date prefix can differ from the local date by one day, so the SQL cutoff is
    // widened and exact bucketing happens on the converted local date below.
    let widened_key = (first_date - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    let mut statement = connection
        .prepare(
            "SELECT started_at, accumulated_seconds FROM focus_sessions
             WHERE substr(started_at, 1, 10) >= ?1",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![widened_key], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (started_at, accumulated) = row.map_err(|error| error.to_string())?;
        let Some(date) = local_date_key(&started_at) else {
            continue;
        };
        if let Some(index) = index_of(&date, &points) {
            points[index].focus_seconds += accumulated.max(0);
            points[index].focus_sessions += 1;
        }
    }

    let mut statement = connection
        .prepare("SELECT date, planned, completed FROM daily_summaries WHERE date >= ?1")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![first_key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(|error| error.to_string())?;
    for row in rows {
        let (date, planned, completed) = row.map_err(|error| error.to_string())?;
        if let Some(index) = index_of(&date, &points) {
            points[index].planned = Some(planned);
            points[index].completed = Some(completed);
        }
    }
    Ok(points)
}

#[tauri::command]
fn get_trend_stats(
    state: State<'_, AppState>,
    days: i64,
) -> Result<Vec<DesktopTrendPoint>, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    load_trend_stats(&connection, days)
}

#[tauri::command]
fn get_dashboard_state(app: AppHandle, state: State<'_, AppState>) -> Result<DashboardState, String> {
    let snapshot = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?
        .snapshot();
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let recovered_duplicate_timer =
        stop_duplicate_legacy_time_entry(&connection, &snapshot, &now_iso())?;
    let work_items = load_tasks(&connection)?;
    let tasks = work_items
        .iter()
        .filter(|task| task.lifecycle_stage == "task")
        .cloned()
        .collect::<Vec<_>>();
    let inbox_items = work_items
        .iter()
        .filter(|task| task.lifecycle_stage == "inbox")
        .cloned()
        .collect::<Vec<_>>();
    let archived_inbox_items = work_items
        .into_iter()
        .filter(|task| task.lifecycle_stage == "archived")
        .collect::<Vec<_>>();
    state
        .codex
        .register_bindings(tasks.iter().filter_map(|task| {
            task.codex_thread_id.as_ref().map(|thread_id| {
                (
                    task.id.clone(),
                    task.title.clone(),
                    thread_id.clone(),
                    if task.workflow_state.as_deref() == Some("defining") {
                        "planning".to_string()
                    } else {
                        "execution".to_string()
                    },
                )
            })
        }));
    let goals = load_goals(&connection)?;
    let projects = load_projects(&connection)?;
    let daily_candidates = load_daily_candidates(&connection)?;
    let daily_plan = load_daily_plan(&connection)?;
    let daily_summary = load_daily_summary(&connection, &tasks, daily_plan.as_ref())?;
    let activity_summaries = load_activity_summaries(&connection)?;
    let recent_focus_sessions = load_recent_focus_sessions(&connection, &activity_summaries)?;
    let completed_focus_sessions_today = completed_focus_sessions_today(&connection)?;
    let supervision_schedule = load_supervision_schedule(&connection)?;
    let gamification = load_gamification(&connection)?;
    let companion = load_companion(&connection)?;
    let legacy_time_entry =
        match active_time_entry(&connection)?.filter(|entry| entry.focus_session_id.is_none()) {
            Some(entry) if sync::has_time_stop_intent(&connection, &entry.id)? => None,
            entry => entry,
        };
    let enabled = setting(&connection, "supervision.enabled")?.as_deref() != Some("false");
    let capture_interval_minutes = normalize_capture_interval_minutes(
        setting(&connection, "supervision.capture_interval_minutes")?
            .and_then(|value| value.parse().ok())
            .unwrap_or(20),
    );
    let last_summary = connection
        .query_row(
            "SELECT note FROM activity_summaries ORDER BY captured_at DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let pending_events = connection
        .query_row(
            "SELECT COUNT(*) FROM outbox WHERE status = 'pending'",
            [],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    let conflict_events = connection
        .query_row(
            "SELECT COUNT(*) FROM outbox WHERE status = 'conflict'",
            [],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    let provider = setting(&connection, "sync.provider")?.unwrap_or_else(|| "Local".into());
    let data_sources = load_data_sources(&connection)?;
    let last_synced_at = setting(&connection, "sync.last_synced_at")?;
    // Both settings are cleared by writing an empty string, so treat blank as absent.
    let sync_last_error =
        setting(&connection, "sync.last_error")?.filter(|value| !value.is_empty());
    let sync_next_retry_at =
        setting(&connection, "sync.next_retry_at")?.filter(|value| !value.is_empty());
    let coverage = setting(&connection, "sync.coverage")?
        .and_then(|value| serde_json::from_str::<Value>(&value).ok());
    let workspace_id =
        setting(&connection, "sync.workspace_id")?.unwrap_or_else(|| "personal".into());
    let planning_agent_id =
        setting(&connection, "sync.planning_agent_id")?.unwrap_or_else(|| "main".into());
    let codex_projects = load_codex_projects(&connection)?;
    let synced_recommendations = load_synced_recommendations(&connection)?;
    let session_elapsed = snapshot
        .session_id
        .as_deref()
        .map(|session_id| focus_session_elapsed(&connection, session_id))
        .transpose()?
        .unwrap_or(0);
    let last_capture_elapsed = snapshot
        .session_id
        .as_deref()
        .map(|session_id| {
            connection
                .query_row(
                    "SELECT last_capture_elapsed_seconds FROM focus_sessions WHERE id = ?1",
                    params![session_id],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
                .map_err(|error| error.to_string())
                .map(|value| value.unwrap_or(0))
        })
        .transpose()?
        .unwrap_or(0);
    let supervision_status = if !enabled {
        "disabled"
    } else if snapshot.phase != "focus" || snapshot.session_id.is_none() {
        "waiting"
    } else if snapshot.status == "paused" {
        "paused"
    } else if snapshot.status == "running" {
        "active"
    } else {
        "waiting"
    }
    .to_string();
    let next_capture_at = (supervision_status == "active").then(|| {
        let interval_seconds = capture_interval_minutes * 60;
        let remaining = (interval_seconds - (session_elapsed - last_capture_elapsed)).max(0);
        (Utc::now() + chrono::Duration::seconds(remaining)).to_rfc3339()
    });
    let task_title = snapshot
        .task_id
        .as_deref()
        .and_then(|task_id| {
            tasks
                .iter()
                .find(|task| task.id == task_id)
                .map(|task| task.title.clone())
        })
        .or_else(|| {
            snapshot.session_id.as_deref().and_then(|session_id| {
                connection
                    .query_row(
                        "SELECT task_title FROM focus_sessions WHERE id = ?1",
                        params![session_id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten()
            })
        });
    drop(connection);
    let codex_controller = state.codex.snapshot();
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    ai_observation::consume(&connection, &app.path().app_data_dir().map_err(|e| e.to_string())?)?;
    let (task_runtimes, ai_sessions) = ai_observation::projection(&connection, &tasks, &codex_controller)?;
    drop(connection);

    Ok(DashboardState {
        workspace_id,
        planning_agent_id,
        data_sources,
        recommendations: if synced_recommendations.is_empty() {
            recommendations(&tasks)
        } else {
            synced_recommendations
        },
        recovery_notice: recovered_duplicate_timer
            .then(|| "已自动结束同一任务的重复计时；当前专注记录和已投入时间均已保留".into()),
        tasks,
        inbox_items,
        archived_inbox_items,
        task_runtimes,
        ai_sessions,
        codex_controller,
        codex_projects,
        projects,
        daily_candidates,
        goals,
        daily_plan,
        daily_summary,
        activity_summaries,
        focus_session: FocusSessionState {
            id: snapshot.session_id,
            phase: snapshot.phase,
            status: snapshot.status,
            remaining_seconds: snapshot.remaining_seconds,
            total_seconds: snapshot.total_seconds,
            task_id: snapshot.task_id,
            task_title,
            elapsed_seconds: session_elapsed,
            completed_focus_sessions: completed_focus_sessions_today,
            supervision_status,
            next_capture_at: next_capture_at.clone(),
        },
        recent_focus_sessions,
        legacy_time_entry,
        supervision: SupervisionState {
            enabled,
            capture_interval_minutes,
            next_capture_at,
            countdown_seconds: capture_countdown_snapshot(
                state.capture_active.load(Ordering::SeqCst),
                state.capture_countdown_seconds.load(Ordering::SeqCst),
            ),
            last_summary,
        },
        supervision_schedule,
        gamification,
        companion,
        sync: SyncState {
            provider,
            pending_events,
            conflict_events,
            last_synced_at,
            last_error: sync_last_error,
            next_retry_at: sync_next_retry_at,
            coverage,
        },
    })
}

#[tauri::command]
fn create_task(
    title: String,
    project_id: Option<String>,
    key_result_id: Option<String>,
    add_to_today: Option<bool>,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("任务标题不能为空".into());
    }
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let project_id = normalized_optional_text(project_id);
    let mut key_result_id = normalized_optional_text(key_result_id);
    if let Some(project_id) = &project_id {
        key_result_id = Some(
            connection
                .query_row(
                    "SELECT primary_key_result_id FROM projects WHERE id = ?1",
                    params![project_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "项目不存在".to_string())?,
        );
    }
    let objective_id = if let Some(key_result_id) = &key_result_id {
        Some(
            connection
                .query_row(
                    "SELECT objective_id FROM key_results WHERE id = ?1",
                    params![key_result_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "关键结果不存在".to_string())?,
        )
    } else {
        None
    };
    let has_context = key_result_id.is_some();
    let add_to_date = add_to_today.unwrap_or(false).then(today_key);
    let task = DesktopTask {
        id: Uuid::new_v4().to_string(),
        title: title.into(),
        lifecycle_stage: "task".into(),
        captured_text: None,
        captured_at: None,
        archived_at: None,
        description: None,
        status: "todo".into(),
        priority: 1,
        tier: if has_context { "frog" } else { "side" }.into(),
        due_at: None,
        planned_start_at: None,
        planned_end_at: None,
        blocked_by_task_ids: Vec::new(),
        related_task_ids: Vec::new(),
        completed_at: None,
        estimated_pomodoros: None,
        completed_pomodoros: 0,
        objective_id,
        key_result_id,
        project_id,
        classification_status: if has_context {
            "classified"
        } else {
            "unclassified"
        }
        .into(),
        classification_confidence: has_context.then_some(1.0),
        classification_reason: Some(
            if has_context {
                "从目标或项目内创建"
            } else {
                "等待 AI 归类"
            }
            .into(),
        ),
        classification_locked: has_context,
        origin_type: "desktop".into(),
        origin_agent_id: None,
        origin_channel: Some(
            if add_to_date.is_some() {
                "today_quick_add"
            } else if has_context {
                "goal_action"
            } else {
                "quick_add"
            }
            .into(),
        ),
        codex_thread_id: None,
        ai_session: None,
        codex_project_id: None,
        workflow_state: None,
        acceptance_criteria: Vec::new(),
        acceptance_evidence: Vec::new(),
        review_note: None,
        accepted_at: None,
        accepted_by: None,
        acceptance_source: None,
        acceptance_note: None,
        acceptance_history: Vec::new(),
        attachments: Vec::new(),
        provider: "local".into(),
        external_url: None,
        linked_provider: None,
        revision: 1,
        sync_state: "pending".into(),
    };
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO tasks (id, title, status, priority, tier, completed_pomodoros, objective_id, key_result_id, project_id, classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_channel, origin_created_at, provider, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
            params![task.id, task.title, task.status, task.priority, task.tier, task.completed_pomodoros,
                task.objective_id, task.key_result_id, task.project_id, task.classification_status,
                task.classification_confidence, task.classification_reason, task.classification_locked,
                task.origin_type, task.origin_channel, now_iso(), task.provider, task.revision, now_iso(), task.sync_state],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "task.create",
        json!({
            "taskId": task.id,
            "title": task.title,
            "priority": task.priority,
            "tier": task.tier,
            "plannedStartAt": task.planned_start_at,
            "plannedEndAt": task.planned_end_at,
            "blockedByTaskIds": task.blocked_by_task_ids,
            "relatedTaskIds": task.related_task_ids,
            "estimatedPomodoros": task.estimated_pomodoros,
            "objectiveId": task.objective_id,
            "keyResultId": task.key_result_id,
            "projectId": task.project_id,
            "addToDate": add_to_date.clone(),
        }),
    )?;
    if !has_context {
        transaction.execute(
            "INSERT OR REPLACE INTO classification_jobs (id, task_id, status, attempts, revision, updated_at) VALUES (?1, ?2, 'pending', 0, 1, ?3)",
            params![format!("classification:{}", task.id), task.id, now_iso()],
        ).map_err(|error| error.to_string())?;
    }
    if let Some(date) = &add_to_date {
        let current = load_daily_plan(&transaction)?;
        let mut task_ids = current
            .as_ref()
            .map(|plan| plan.task_ids.clone())
            .unwrap_or_default();
        if !task_ids.contains(&task.id) {
            task_ids.push(task.id.clone());
        }
        transaction.execute(
            "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending')
             ON CONFLICT(date) DO UPDATE SET task_ids = excluded.task_ids,
               revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'pending'",
            params![
                date,
                serde_json::to_string(&task_ids).map_err(|error| error.to_string())?,
                current.as_ref().and_then(|plan| plan.note.as_deref()),
                current.as_ref().map(|plan| plan.revision).unwrap_or(0) + 1,
                now_iso(),
            ],
        ).map_err(|error| error.to_string())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(task)
}

fn enqueue_full_task_update(
    connection: &Connection,
    task: &DesktopTask,
    expected_revision: i64,
) -> Result<(), String> {
    enqueue(
        connection,
        "task.update",
        json!({
            "taskId": task.id,
            "title": task.title,
            "description": task.description,
            "priority": task.priority,
            "tier": task.tier,
            "dueAt": task.due_at,
            "plannedStartAt": task.planned_start_at,
            "plannedEndAt": task.planned_end_at,
            "blockedByTaskIds": task.blocked_by_task_ids,
            "relatedTaskIds": task.related_task_ids,
            "estimatedPomodoros": task.estimated_pomodoros,
            "objectiveId": task.objective_id,
            "keyResultId": task.key_result_id,
            "projectId": task.project_id,
            "status": task.status,
            "codexThreadId": task.codex_thread_id,
            "aiSession": task.ai_binding(),
            "codexProjectId": task.codex_project_id,
            "workflowState": task.workflow_state,
            "reviewNote": task.review_note,
            "lifecycleStage": task.lifecycle_stage,
            "capturedText": task.captured_text,
            "capturedAt": task.captured_at,
            "archivedAt": task.archived_at,
            "acceptanceCriteria": task.acceptance_criteria,
            "expectedRevision": expected_revision,
        }),
    )
}

#[tauri::command]
fn capture_inbox_item(text: String, state: State<'_, AppState>) -> Result<DesktopTask, String> {
    let captured_text = text.trim().chars().take(2_000).collect::<String>();
    if captured_text.is_empty() {
        return Err("先记下一句话再保存".into());
    }
    let captured_at = now_iso();
    let task = DesktopTask {
        id: Uuid::new_v4().to_string(),
        title: captured_text.clone(),
        lifecycle_stage: "inbox".into(),
        captured_text: Some(captured_text.clone()),
        captured_at: Some(captured_at.clone()),
        archived_at: None,
        description: None,
        status: "todo".into(),
        priority: 1,
        tier: "side".into(),
        due_at: None,
        planned_start_at: None,
        planned_end_at: None,
        blocked_by_task_ids: Vec::new(),
        related_task_ids: Vec::new(),
        completed_at: None,
        estimated_pomodoros: None,
        completed_pomodoros: 0,
        objective_id: None,
        key_result_id: None,
        project_id: None,
        classification_status: "unclassified".into(),
        classification_confidence: None,
        classification_reason: Some("仍在收件箱，转为任务后再确认归属".into()),
        classification_locked: false,
        origin_type: "desktop".into(),
        origin_agent_id: None,
        origin_channel: Some("inbox_capture".into()),
        codex_thread_id: None,
        ai_session: None,
        codex_project_id: None,
        workflow_state: None,
        acceptance_criteria: Vec::new(),
        acceptance_evidence: Vec::new(),
        review_note: None,
        accepted_at: None,
        accepted_by: None,
        acceptance_source: None,
        acceptance_note: None,
        acceptance_history: Vec::new(),
        attachments: Vec::new(),
        provider: "local".into(),
        external_url: None,
        linked_provider: None,
        revision: 1,
        sync_state: "pending".into(),
    };
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction.execute(
        "INSERT INTO tasks (id, title, lifecycle_stage, captured_text, captured_at, status, priority, tier,
           completed_pomodoros, classification_status, classification_reason, classification_locked,
           origin_type, origin_channel, origin_created_at, provider, revision, updated_at, sync_state)
         VALUES (?1, ?2, 'inbox', ?3, ?4, 'todo', 1, 'side', 0, 'unclassified', ?5, 0,
           'desktop', 'inbox_capture', ?4, 'local', 1, ?4, 'pending')",
        params![task.id, task.title, captured_text, captured_at, task.classification_reason],
    ).map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "task.create",
        json!({
            "taskId": task.id,
            "title": task.title,
            "priority": 1,
            "tier": "side",
            "lifecycleStage": "inbox",
            "capturedText": task.captured_text,
            "capturedAt": task.captured_at,
            "classification": {
                "status": "unclassified",
                "reason": "仍在收件箱，转为任务后再确认归属",
                "locked": false,
            },
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(task)
}

#[tauri::command]
fn promote_inbox_item(
    item_id: String,
    input: InboxPromotionInput,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let title = input.title.trim().chars().take(500).collect::<String>();
    if title.is_empty() {
        return Err("转为任务前需要一个标题".into());
    }
    let description = normalized_optional_text(input.description)
        .map(|value| value.chars().take(5_000).collect::<String>());
    let acceptance_criteria = normalized_acceptance_criteria(input.acceptance_criteria)?;
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let existing = load_task(&connection, &item_id)?.ok_or_else(|| "这条想法不存在".to_string())?;
    if existing.lifecycle_stage != "inbox" {
        return Err("这条想法已不在收件箱中".into());
    }
    if existing.revision != input.expected_revision {
        return Err("这条想法已更新，请刷新后重试".into());
    }
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let changed = transaction.execute(
        "UPDATE tasks SET title = ?1, description = ?2, lifecycle_stage = 'task', archived_at = NULL,
           acceptance_criteria = ?3, classification_status = 'unclassified', classification_confidence = NULL,
           classification_reason = '从收件箱转为任务，等待确认目标路径', classification_locked = 0,
           revision = revision + 1, updated_at = ?4, sync_state = 'pending'
         WHERE id = ?5 AND revision = ?6 AND lifecycle_stage = 'inbox'",
        params![
            title,
            description,
            serde_json::to_string(&acceptance_criteria).map_err(|error| error.to_string())?,
            now_iso(),
            item_id,
            input.expected_revision,
        ],
    ).map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("这条想法已更新，请刷新后重试".into());
    }
    transaction.execute(
        "INSERT OR REPLACE INTO classification_jobs (id, task_id, status, attempts, revision, updated_at)
         VALUES (?1, ?2, 'pending', 0, 1, ?3)",
        params![format!("classification:{}", item_id), item_id, now_iso()],
    ).map_err(|error| error.to_string())?;
    let promoted =
        load_task(&transaction, &item_id)?.ok_or_else(|| "这条想法不存在".to_string())?;
    enqueue_full_task_update(&transaction, &promoted, input.expected_revision)?;
    transaction.commit().map_err(|error| error.to_string())?;
    if input.add_to_today {
        let current = load_daily_plan(&connection)?;
        let task_ids = [
            current
                .as_ref()
                .map(|plan| plan.task_ids.clone())
                .unwrap_or_default(),
            vec![item_id.clone()],
        ]
        .concat();
        update_daily_plan_record(
            &mut connection,
            task_ids,
            current.and_then(|plan| plan.note),
        )?;
    }
    load_task(&connection, &item_id)?.ok_or_else(|| "这条想法不存在".to_string())
}

fn transition_inbox_stage(
    connection: &mut Connection,
    item_id: &str,
    expected_revision: i64,
    from_stage: &str,
    to_stage: &str,
) -> Result<DesktopTask, String> {
    let existing = load_task(connection, item_id)?.ok_or_else(|| "这条想法不存在".to_string())?;
    if existing.lifecycle_stage != from_stage {
        return Err("这条想法的状态已经改变，请刷新后重试".into());
    }
    if existing.revision != expected_revision {
        return Err("这条想法已更新，请刷新后重试".into());
    }
    let archived_at = (to_stage == "archived").then(now_iso);
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let changed = transaction.execute(
        "UPDATE tasks SET lifecycle_stage = ?1, archived_at = ?2, revision = revision + 1,
           updated_at = ?3, sync_state = 'pending' WHERE id = ?4 AND revision = ?5 AND lifecycle_stage = ?6",
        params![to_stage, archived_at, now_iso(), item_id, expected_revision, from_stage],
    ).map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("这条想法已更新，请刷新后重试".into());
    }
    let updated = load_task(&transaction, item_id)?.ok_or_else(|| "这条想法不存在".to_string())?;
    enqueue_full_task_update(&transaction, &updated, expected_revision)?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(updated)
}

#[tauri::command]
fn archive_inbox_item(
    item_id: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    transition_inbox_stage(
        &mut connection,
        &item_id,
        expected_revision,
        "inbox",
        "archived",
    )
}

#[tauri::command]
fn restore_inbox_item(
    item_id: String,
    expected_revision: i64,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    transition_inbox_stage(
        &mut connection,
        &item_id,
        expected_revision,
        "archived",
        "inbox",
    )
}

fn update_daily_plan_record(
    connection: &mut Connection,
    task_ids: Vec<String>,
    note: Option<String>,
) -> Result<DesktopDailyPlan, String> {
    let mut seen = HashSet::new();
    let task_ids = task_ids
        .into_iter()
        .map(|task_id| task_id.trim().to_string())
        .filter(|task_id| !task_id.is_empty() && seen.insert(task_id.clone()))
        .collect::<Vec<_>>();
    if task_ids.len() > 100 {
        return Err("每日计划最多包含 100 个任务".into());
    }
    for task_id in &task_ids {
        if load_task(connection, task_id)?.is_none() {
            return Err(format!("任务不存在: {task_id}"));
        }
    }
    let date = today_key();
    let current = load_daily_plan(connection)?;
    let note = normalized_optional_text(note);
    if current.as_ref().is_some_and(|plan| {
        plan.sync_state != "conflict" && plan.task_ids == task_ids && plan.note == note
    }) {
        return Ok(current.expect("daily plan exists"));
    }
    let expected_revision = current.as_ref().map(|plan| plan.revision).unwrap_or(0);
    let revision = expected_revision + 1;
    let task_ids_json = serde_json::to_string(&task_ids).map_err(|error| error.to_string())?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    remove_daily_plan_outbox_events(&transaction, &date)?;
    transaction
        .execute(
            "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state)
             VALUES (?1, ?2, ?3, ?4, ?5, 'pending')
             ON CONFLICT(date) DO UPDATE SET task_ids = excluded.task_ids, note = excluded.note,
               revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'pending'",
            params![date, task_ids_json, note, revision, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "daily_plan.update",
        json!({
            "date": date,
            "taskIds": task_ids,
            "note": note,
            "expectedRevision": expected_revision,
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    load_daily_plan(connection)?.ok_or_else(|| "每日计划不存在".to_string())
}

fn remove_daily_plan_outbox_events(connection: &Connection, date: &str) -> Result<(), String> {
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, payload FROM outbox
                 WHERE event_type = 'daily_plan.update' AND status IN ('pending', 'conflict')",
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
    for (event_id, raw_payload) in rows {
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        if payload.get("date").and_then(Value::as_str) == Some(date) {
            connection
                .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn update_daily_plan(
    task_ids: Vec<String>,
    note: Option<String>,
    state: State<'_, AppState>,
) -> Result<DesktopDailyPlan, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    update_daily_plan_record(&mut connection, task_ids, note)
}

#[tauri::command]
fn accept_daily_candidates(
    candidate_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if candidate_ids.is_empty() {
        return Ok(());
    }
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let date = today_key();
    let current_plan = load_daily_plan(&connection)?;
    let expected_plan_revision = current_plan.as_ref().map(|plan| plan.revision).unwrap_or(0);
    let mut planned_task_ids = current_plan
        .as_ref()
        .map(|plan| plan.task_ids.clone())
        .unwrap_or_default();
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    for candidate_id in &candidate_ids {
        let candidate = transaction.query_row(
            "SELECT kind, task_id, proposed_title, objective_id, key_result_id, project_id, estimated_pomodoros, generated_by_agent_id
             FROM daily_candidates WHERE id = ?1 AND status = 'pending'",
            params![candidate_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?, row.get::<_, Option<String>>(4)?, row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<i64>>(6)?, row.get::<_, String>(7)?)),
        ).optional().map_err(|error| error.to_string())?.ok_or_else(|| "候选已更新，请刷新后重试".to_string())?;
        let task_id = if candidate.0 == "existing_task" {
            candidate.1.ok_or_else(|| "候选任务不存在".to_string())?
        } else {
            let task_id = format!("candidate-task-{candidate_id}");
            transaction.execute(
                "INSERT OR IGNORE INTO tasks (id, title, status, priority, estimated_pomodoros, completed_pomodoros, objective_id, key_result_id, project_id,
                   classification_status, classification_confidence, classification_reason, classification_locked, origin_type, origin_agent_id, origin_channel,
                   origin_created_at, provider, revision, updated_at, sync_state)
                 VALUES (?1, ?2, 'todo', 1, ?3, 0, ?4, ?5, ?6, ?7, ?8, '来自今日 AI 候选', 0, 'agent', ?9, 'daily_candidate', ?10, 'local', 1, ?10, 'pending')",
                params![task_id, candidate.2.ok_or_else(|| "新行动标题为空".to_string())?, candidate.6,
                    candidate.3, candidate.4, candidate.5,
                    if candidate.4.is_some() { "classified" } else { "needs_confirmation" },
                    if candidate.4.is_some() { Some(1.0_f64) } else { None }, candidate.7, now_iso()],
            ).map_err(|error| error.to_string())?;
            task_id
        };
        if !planned_task_ids.contains(&task_id) {
            planned_task_ids.push(task_id);
        }
        transaction.execute("UPDATE daily_candidates SET status = 'accepted', revision = revision + 1, updated_at = ?1 WHERE id = ?2",
            params![now_iso(), candidate_id]).map_err(|error| error.to_string())?;
    }
    transaction.execute(
        "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state) VALUES (?1, ?2, ?3, ?4, ?5, 'pending')
         ON CONFLICT(date) DO UPDATE SET task_ids = excluded.task_ids, revision = excluded.revision, updated_at = excluded.updated_at, sync_state = 'pending'",
        params![today_key(), serde_json::to_string(&planned_task_ids).map_err(|error| error.to_string())?,
            current_plan.as_ref().and_then(|plan| plan.note.as_deref()), expected_plan_revision + 1, now_iso()],
    ).map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "daily_candidates.accept",
        json!({
            "candidateIds": candidate_ids,
            "expectedPlanRevision": expected_plan_revision,
            "date": date,
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn dismiss_daily_candidates(
    candidate_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    for id in &candidate_ids {
        connection.execute("UPDATE daily_candidates SET status = 'dismissed', revision = revision + 1, updated_at = ?1 WHERE id = ?2 AND status = 'pending'",
            params![now_iso(), id]).map_err(|error| error.to_string())?;
    }
    enqueue(
        &connection,
        "daily_candidates.dismiss",
        json!({ "candidateIds": candidate_ids }),
    )
}

#[tauri::command]
fn refresh_daily_candidates(state: State<'_, AppState>) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    connection.execute("DELETE FROM outbox WHERE event_type = 'daily_candidates.refresh' AND status = 'pending'", [])
        .map_err(|error| error.to_string())?;
    enqueue(&connection, "daily_candidates.refresh", json!({}))
}

#[tauri::command]
fn create_objective(title: String, state: State<'_, AppState>) -> Result<DesktopObjective, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("目标标题不能为空".into());
    }
    if title.chars().count() > 500 {
        return Err("目标标题不能超过 500 个字符".into());
    }
    let objective = DesktopObjective {
        id: format!("objective_{}", Uuid::new_v4()),
        title: title.into(),
        description: None,
        status: "active".into(),
        weight: 100.0,
        provider: "local".into(),
        external_url: None,
        revision: 1,
        key_results: Vec::new(),
    };
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let transaction = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO objectives (id, title, status, weight, provider, revision, updated_at)
         VALUES (?1, ?2, 'active', 100, 'local', 1, ?3)",
            params![objective.id, objective.title, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "objective.create",
        json!({ "clientObjectiveId": objective.id, "title": objective.title, "weight": objective.weight }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(objective)
}

#[tauri::command]
fn create_key_result(
    objective_id: String,
    title: String,
    state: State<'_, AppState>,
) -> Result<DesktopKeyResult, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("关键结果标题不能为空".into());
    }
    if title.chars().count() > 500 {
        return Err("关键结果标题不能超过 500 个字符".into());
    }
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let provider = connection
        .query_row(
            "SELECT provider FROM objectives WHERE id = ?1",
            params![objective_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "目标不存在".to_string())?;
    if provider != "local" {
        return Err("飞书目标保持只读，请在飞书中维护关键结果".into());
    }
    let key_result = DesktopKeyResult {
        id: format!("kr_{}", Uuid::new_v4()),
        objective_id,
        title: title.into(),
        status: "active".into(),
        progress: 0.0,
        weight: 100.0,
        due_at: None,
        provider: "local".into(),
        external_url: None,
        revision: 1,
    };
    let transaction = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    transaction.execute(
        "INSERT INTO key_results (id, objective_id, title, status, progress, weight, provider, revision, updated_at)
         VALUES (?1, ?2, ?3, 'active', 0, 100, 'local', 1, ?4)",
        params![key_result.id, key_result.objective_id, key_result.title, now_iso()],
    ).map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "key_result.create",
        json!({
            "clientKeyResultId": key_result.id,
            "objectiveId": key_result.objective_id,
            "title": key_result.title,
            "weight": key_result.weight,
            "progress": key_result.progress,
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(key_result)
}

#[tauri::command]
fn delete_objective(objective_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let objective = load_goals(&connection)?
        .into_iter()
        .find(|item| item.id == objective_id)
        .ok_or_else(|| "目标不存在".to_string())?;
    if objective.provider != "local" {
        return Err("飞书目标保持只读，请在飞书中删除".into());
    }
    let key_result_ids = objective
        .key_results
        .iter()
        .map(|item| item.id.as_str())
        .collect::<HashSet<_>>();
    let tasks = load_tasks(&connection)?;
    let projects = load_projects(&connection)?;
    if tasks.iter().any(|item| {
        item.objective_id.as_deref() == Some(objective.id.as_str())
            || item
                .key_result_id
                .as_deref()
                .is_some_and(|id| key_result_ids.contains(id))
    }) || projects.iter().any(|item| {
        key_result_ids.contains(item.primary_key_result_id.as_str())
            || item
                .supporting_key_result_ids
                .iter()
                .any(|id| key_result_ids.contains(id.as_str()))
    }) {
        return Err("目标仍关联项目或任务，请先解除关联后再删除".into());
    }
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM key_results WHERE objective_id = ?1",
            params![objective.id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM objectives WHERE id = ?1",
            params![objective.id],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "objective.delete",
        json!({ "objectiveId": objective.id, "expectedRevision": objective.revision }),
    )?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_key_result(key_result_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let key_result = load_goals(&connection)?
        .into_iter()
        .flat_map(|item| item.key_results)
        .find(|item| item.id == key_result_id)
        .ok_or_else(|| "关键结果不存在".to_string())?;
    if key_result.provider != "local" {
        return Err("飞书关键结果保持只读，请在飞书中删除".into());
    }
    let tasks = load_tasks(&connection)?;
    let projects = load_projects(&connection)?;
    if tasks
        .iter()
        .any(|item| item.key_result_id.as_deref() == Some(key_result.id.as_str()))
        || projects.iter().any(|item| {
            item.primary_key_result_id == key_result.id
                || item
                    .supporting_key_result_ids
                    .iter()
                    .any(|id| id == &key_result.id)
        })
    {
        return Err("关键结果仍关联项目或任务，请先解除关联后再删除".into());
    }
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM key_results WHERE id = ?1",
            params![key_result.id],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "key_result.delete",
        json!({ "keyResultId": key_result.id, "expectedRevision": key_result.revision }),
    )?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn create_project(
    title: String,
    primary_key_result_id: String,
    state: State<'_, AppState>,
) -> Result<DesktopProject, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("项目标题不能为空".into());
    }
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let kr_exists = connection
        .query_row(
            "SELECT 1 FROM key_results WHERE id = ?1",
            params![primary_key_result_id],
            |_| Ok(()),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .is_some();
    if !kr_exists {
        return Err("关键结果不存在".into());
    }
    let project = DesktopProject {
        id: Uuid::new_v4().to_string(),
        title: title.into(),
        description: None,
        status: "active".into(),
        primary_key_result_id,
        supporting_key_result_ids: Vec::new(),
        due_at: None,
        feishu_task_list_id: None,
        revision: 1,
        sync_state: "pending".into(),
    };
    connection.execute(
        "INSERT INTO projects (id, title, status, primary_key_result_id, supporting_key_result_ids, revision, updated_at, sync_state)
         VALUES (?1, ?2, ?3, ?4, '[]', 1, ?5, 'pending')",
        params![project.id, project.title, project.status, project.primary_key_result_id, now_iso()],
    ).map_err(|error| error.to_string())?;
    enqueue(
        &connection,
        "project.create",
        json!({
            "clientProjectId": project.id, "title": project.title, "primaryKeyResultId": project.primary_key_result_id,
        }),
    )?;
    Ok(project)
}

fn normalized_optional_text(value: Option<String>) -> Option<String> {
    value.and_then(|item| {
        let trimmed = item.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    })
}

fn normalized_task_links(
    connection: &Connection,
    task_id: &str,
    values: Vec<String>,
    label: &str,
) -> Result<Vec<String>, String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for value in values {
        let candidate = value.trim();
        if candidate.is_empty() {
            continue;
        }
        if candidate == task_id {
            return Err(format!("任务不能把自己设为{label}"));
        }
        if !seen.insert(candidate.to_string()) {
            return Err(format!("{label}不能包含重复任务"));
        }
        let exists = connection
            .query_row(
                "SELECT 1 FROM tasks WHERE id = ?1",
                params![candidate],
                |_| Ok(()),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .is_some();
        if !exists {
            return Err(format!("{label}不存在: {candidate}"));
        }
        normalized.push(candidate.to_string());
    }
    if normalized.len() > 100 {
        return Err(format!("{label}不能超过 100 项"));
    }
    Ok(normalized)
}

fn update_task_record(
    connection: &mut Connection,
    task_id: &str,
    input: DesktopTaskUpdate,
) -> Result<DesktopTask, String> {
    let existing = load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if existing.sync_state == "conflict" {
        return Err("该任务存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    if existing.revision != input.expected_revision {
        return Err("任务已更新，请重新打开后再保存".into());
    }
    let title = input.title.trim();
    if title.is_empty() {
        return Err("任务标题不能为空".into());
    }
    if title.chars().count() > 500 {
        return Err("任务标题不能超过 500 个字符".into());
    }
    let description = normalized_optional_text(input.description);
    if description
        .as_ref()
        .is_some_and(|value| value.chars().count() > 5_000)
    {
        return Err("任务说明不能超过 5000 个字符".into());
    }
    if !(0..=3).contains(&input.priority) {
        return Err("任务优先级必须在 0 到 3 之间".into());
    }
    let due_at = normalized_optional_text(input.due_at);
    if due_at
        .as_ref()
        .is_some_and(|value| DateTime::parse_from_rfc3339(value).is_err())
    {
        return Err("任务截止时间必须是有效的 ISO 8601 时间".into());
    }
    let planned_start_at = match input.planned_start_at {
        Some(value) => normalized_optional_text(value),
        None => existing.planned_start_at.clone(),
    };
    let planned_end_at = match input.planned_end_at {
        Some(value) => normalized_optional_text(value),
        None => existing.planned_end_at.clone(),
    };
    let planned_start = planned_start_at
        .as_ref()
        .map(|value| DateTime::parse_from_rfc3339(value))
        .transpose()
        .map_err(|_| "计划开始时间必须是有效的 ISO 8601 时间".to_string())?;
    let planned_end = planned_end_at
        .as_ref()
        .map(|value| DateTime::parse_from_rfc3339(value))
        .transpose()
        .map_err(|_| "计划完成时间必须是有效的 ISO 8601 时间".to_string())?;
    if planned_start
        .zip(planned_end)
        .is_some_and(|(start, end)| end < start)
    {
        return Err("计划完成时间不能早于计划开始时间".into());
    }
    let blocked_by_task_ids = match input.blocked_by_task_ids {
        Some(values) => normalized_task_links(connection, task_id, values, "前置任务")?,
        None => existing.blocked_by_task_ids.clone(),
    };
    let related_task_ids = match input.related_task_ids {
        Some(values) => normalized_task_links(connection, task_id, values, "关联任务")?,
        None => existing.related_task_ids.clone(),
    };
    if blocked_by_task_ids
        .iter()
        .any(|id| related_task_ids.contains(id))
    {
        return Err("同一任务不能同时是前置任务和普通关联任务".into());
    }
    if input
        .estimated_pomodoros
        .is_some_and(|value| !(1..=100).contains(&value))
    {
        return Err("预计番茄数必须在 1 到 100 之间".into());
    }

    let mut objective_id = normalized_optional_text(input.objective_id);
    let mut key_result_id = normalized_optional_text(input.key_result_id);
    let project_id = normalized_optional_text(input.project_id);
    let codex_project_id = if existing.ai_binding().is_some_and(|binding| binding.provider == "claude-code") { None } else { match input.codex_project_id {
        Some(value) => normalized_optional_text(value),
        None => existing.codex_project_id.clone(),
    } };
    if existing.codex_thread_id.is_some()
        && existing.codex_project_id.is_some()
        && existing.codex_project_id != codex_project_id
    {
        return Err("已绑定 Codex 会话的任务不能切换项目；请保留原项目或新建会话".into());
    }
    if let Some(codex_project_id) = &codex_project_id {
        let exists = connection
            .query_row(
                "SELECT 1 FROM codex_projects WHERE id = ?1",
                params![codex_project_id],
                |_| Ok(()),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .is_some();
        if !exists {
            return Err("选择的 Codex 项目在本机不存在，请重新选择".into());
        }
    }
    if let Some(project_id) = &project_id {
        key_result_id = Some(
            connection
                .query_row(
                    "SELECT primary_key_result_id FROM projects WHERE id = ?1",
                    params![project_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "项目不存在".to_string())?,
        );
    }
    if let Some(key_result_id) = &key_result_id {
        objective_id = Some(
            connection
                .query_row(
                    "SELECT objective_id FROM key_results WHERE id = ?1",
                    params![key_result_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?
                .ok_or_else(|| "关键结果不存在".to_string())?,
        );
    } else if let Some(objective_id) = &objective_id {
        let exists = connection
            .query_row(
                "SELECT 1 FROM objectives WHERE id = ?1",
                params![objective_id],
                |_| Ok(()),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .is_some();
        if !exists {
            return Err("目标不存在".into());
        }
    }
    let tier = if existing.key_result_id != key_result_id {
        if key_result_id.is_some() {
            "frog"
        } else {
            "side"
        }
        .to_string()
    } else {
        existing.tier.clone()
    };

    if existing.title == title
        && existing.description == description
        && existing.priority == input.priority
        && existing.tier == tier
        && existing.due_at == due_at
        && existing.planned_start_at == planned_start_at
        && existing.planned_end_at == planned_end_at
        && existing.blocked_by_task_ids == blocked_by_task_ids
        && existing.related_task_ids == related_task_ids
        && existing.estimated_pomodoros == input.estimated_pomodoros
        && existing.objective_id == objective_id
        && existing.key_result_id == key_result_id
        && existing.project_id == project_id
        && existing.codex_project_id == codex_project_id
    {
        return Ok(existing);
    }

    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE tasks SET title = ?1, description = ?2, priority = ?3, tier = ?4, due_at = ?5,
               planned_start_at = ?6, planned_end_at = ?7, blocked_by_task_ids = ?8, related_task_ids = ?9,
               estimated_pomodoros = ?10, objective_id = ?11, key_result_id = ?12, project_id = ?13,
               codex_project_id = ?14, classification_status = ?15, classification_confidence = ?16,
               classification_reason = '用户已人工确认目标路径', classification_locked = 1,
               revision = revision + 1, updated_at = ?17, sync_state = 'pending' WHERE id = ?18",
            params![
                title,
                description,
                input.priority,
                tier,
                due_at,
                planned_start_at,
                planned_end_at,
                serde_json::to_string(&blocked_by_task_ids).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&related_task_ids).unwrap_or_else(|_| "[]".into()),
                input.estimated_pomodoros,
                objective_id,
                key_result_id,
                project_id,
                codex_project_id,
                if key_result_id.is_some() {
                    "classified"
                } else {
                    "needs_confirmation"
                },
                if key_result_id.is_some() {
                    Some(1.0_f64)
                } else {
                    None
                },
                now_iso(),
                task_id
            ],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "task.update",
        json!({
            "taskId": task_id,
            "title": title,
            "description": description,
            "priority": input.priority,
            "tier": tier,
            "dueAt": due_at,
            "plannedStartAt": planned_start_at,
            "plannedEndAt": planned_end_at,
            "blockedByTaskIds": blocked_by_task_ids,
            "relatedTaskIds": related_task_ids,
            "estimatedPomodoros": input.estimated_pomodoros,
            "objectiveId": objective_id,
            "keyResultId": key_result_id,
            "projectId": project_id,
            "codexProjectId": codex_project_id,
            "expectedRevision": existing.revision,
        }),
    )?;
    if existing.objective_id != objective_id
        || existing.key_result_id != key_result_id
        || existing.project_id != project_id
    {
        enqueue(
            &transaction,
            "classification.correct",
            json!({
                "taskId": task_id,
                "objectiveId": objective_id,
                "keyResultId": key_result_id,
                "projectId": project_id,
                "reason": "用户在桌面端确认目标路径",
                "expectedRevision": existing.revision + 1,
            }),
        )?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())
}

fn remove_stale_task_outbox_events(connection: &Connection, task_id: &str) -> Result<(), String> {
    const TASK_EVENT_TYPES: [&str; 9] = [
        "task.create",
        "task.update",
        "task.complete",
        "task.reopen",
        "task.accept",
        "task.record_manual_acceptance",
        "task.record_pomodoro",
        "task.delete",
        "classification.correct",
    ];
    let rows = {
        let mut statement = connection
            .prepare(
                "SELECT event_id, event_type, payload FROM outbox
                 WHERE status IN ('pending', 'conflict')",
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
    for (event_id, event_type, raw_payload) in rows {
        if !TASK_EVENT_TYPES.contains(&event_type.as_str()) {
            continue;
        }
        let payload = serde_json::from_str::<Value>(&raw_payload).unwrap_or(Value::Null);
        let matches_task = payload.get("taskId").and_then(Value::as_str) == Some(task_id)
            || payload.get("clientTaskId").and_then(Value::as_str) == Some(task_id);
        if matches_task {
            connection
                .execute("DELETE FROM outbox WHERE event_id = ?1", params![event_id])
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn delete_task_record(
    connection: &mut Connection,
    task_id: &str,
    scope: Option<&str>,
) -> Result<(), String> {
    let existing = load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    let deleting_conflict = existing.sync_state == "conflict";
    let daily_plan = load_daily_plan(connection)?
        .filter(|plan| plan.task_ids.iter().any(|planned_id| planned_id == task_id));
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    if deleting_conflict {
        remove_stale_task_outbox_events(&transaction, task_id)?;
    }
    transaction
        .execute(
            "DELETE FROM hidden_tasks WHERE task_id = ?1",
            params![task_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM recommendations WHERE task_id = ?1",
            params![task_id],
        )
        .map_err(|error| error.to_string())?;
    // SQLite does not enable foreign-key cascades unless the connection opts
    // in explicitly. Remove attachment rows ourselves so deleted tasks cannot
    // leave stale metadata behind even on an existing database connection.
    transaction
        .execute(
            "DELETE FROM task_attachments WHERE task_id = ?1",
            params![task_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute("DELETE FROM tasks WHERE id = ?1", params![task_id])
        .map_err(|error| error.to_string())?;
    let delete_payload = if deleting_conflict {
        json!({ "taskId": task_id, "confirmed": true, "scope": scope })
    } else {
        json!({
            "taskId": task_id,
            "expectedRevision": existing.revision,
            "confirmed": true,
            "scope": scope,
        })
    };
    enqueue(&transaction, "task.delete", delete_payload)?;
    if let Some(plan) = daily_plan {
        let task_ids = plan
            .task_ids
            .into_iter()
            .filter(|planned_id| planned_id != task_id)
            .collect::<Vec<_>>();
        let task_ids_json = serde_json::to_string(&task_ids).map_err(|error| error.to_string())?;
        if plan.sync_state == "conflict" {
            transaction
                .execute(
                    "UPDATE daily_plans SET task_ids = ?1, updated_at = ?2 WHERE date = ?3",
                    params![task_ids_json, now_iso(), plan.date],
                )
                .map_err(|error| error.to_string())?;
        } else {
            transaction
                .execute(
                    "UPDATE daily_plans SET task_ids = ?1, revision = revision + 1,
                       updated_at = ?2, sync_state = 'pending' WHERE date = ?3",
                    params![task_ids_json, now_iso(), plan.date],
                )
                .map_err(|error| error.to_string())?;
            enqueue(
                &transaction,
                "daily_plan.update",
                json!({
                    "date": plan.date,
                    "taskIds": task_ids,
                    "note": plan.note,
                    "expectedRevision": plan.revision,
                }),
            )?;
        }
    }
    transaction.commit().map_err(|error| error.to_string())?;
    for attachment in existing.attachments {
        let _ = fs::remove_file(attachment.local_path);
    }
    Ok(())
}

#[tauri::command]
fn update_task(
    task_id: String,
    input: DesktopTaskUpdate,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    update_task_record(&mut connection, &task_id, input)
}

#[tauri::command]
fn delete_task(
    task_id: String,
    scope: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if scope
        .as_deref()
        .is_some_and(|value| !matches!(value, "local" | "feishu" | "all"))
    {
        return Err("任务删除范围无效".into());
    }
    // Global lock order for focus/task commands is Pomodoro -> DB.
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "番茄钟状态锁已损坏".to_string())?;
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let active_time_entry = connection
        .query_row(
            "SELECT 1 FROM time_entries WHERE task_id = ?1 AND stopped_at IS NULL LIMIT 1",
            params![task_id],
            |_| Ok(()),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .is_some();
    if active_time_entry {
        return Err("请先停止该任务的时间记录".into());
    }
    if pomodoro.task_id.as_deref() == Some(task_id.as_str()) && pomodoro.status != "idle" {
        return Err("请先重置该任务的番茄钟".into());
    }
    delete_task_record(&mut connection, &task_id, scope.as_deref())?;
    if pomodoro.task_id.as_deref() == Some(task_id.as_str()) {
        pomodoro.task_id = None;
    }
    Ok(())
}

fn accept_task_record(
    connection: &mut Connection,
    task_id: &str,
    acceptance_note: Option<String>,
    manual: bool,
    confirmed: bool,
    expected_revision: Option<i64>,
    focus_to_finish: Option<&PomodoroRuntime>,
) -> Result<DesktopTask, String> {
    if !confirmed {
        return Err("必须由人明确确认后才能记录验收通过".into());
    }
    let task = load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.status == "cancelled" {
        return Err("已取消的任务不能直接验收通过；请先重开任务".into());
    }
    if task.workflow_state.as_deref() == Some("accepted") && task.status == "completed" {
        if let Some(focus) = focus_to_finish {
            let transaction = connection
                .transaction()
                .map_err(|error| error.to_string())?;
            finish_bound_focus_for_task(&transaction, focus, task_id, &now_iso())?;
            transaction.commit().map_err(|error| error.to_string())?;
        }
        return Ok(task);
    }
    if expected_revision.is_some_and(|revision| revision != task.revision) {
        return Err("任务交付状态已更新，请重新检查后验收".into());
    }
    if manual {
        let allowed = matches!(
            task.workflow_state.as_deref(),
            None | Some("defining")
                | Some("ready")
                | Some("executing")
                | Some("changes_requested")
                | Some("awaiting_acceptance")
        );
        if !allowed && task.workflow_state.as_deref() != Some("accepted") {
            return Err(format!(
                "当前阶段 {} 不能补录人工验收",
                task.workflow_state.as_deref().unwrap_or("legacy")
            ));
        }
    } else if task.ai_binding().is_none() && task.workflow_state.as_deref() != Some("accepted") {
        return Err("任务尚未绑定 AI 主会话".into());
    } else if !matches!(
        task.workflow_state.as_deref(),
        Some("awaiting_acceptance") | Some("accepted")
    ) {
        return Err("只有待验收任务才能确认通过".into());
    }

    let accepted_at = now_iso();
    let source = if manual { "manual" } else { "workflow" };
    let accepted_by = setting(connection, "sync.device_id")?
        .map(|device_id| format!("observer:{device_id}"))
        .unwrap_or_else(|| "desktop-user".into());
    let note = acceptance_note.and_then(|value| {
        let trimmed = value.trim().to_string();
        (!trimmed.is_empty()).then_some(trimmed)
    });
    let already_accepted = task.workflow_state.as_deref() == Some("accepted");
    let mut history = task.acceptance_history.clone();
    if !already_accepted {
        history.push(json!({
            "id": format!("acceptance_{}", Uuid::new_v4()),
            "acceptedAt": accepted_at.clone(),
            "acceptedBy": accepted_by.clone(),
            "source": source,
            "previousWorkflowState": task.workflow_state.as_deref().unwrap_or("legacy"),
            "note": note.clone(),
        }));
    }
    let latest_accepted_at = if already_accepted {
        task.accepted_at
            .clone()
            .unwrap_or_else(|| accepted_at.clone())
    } else {
        accepted_at.clone()
    };
    let latest_accepted_by = if already_accepted {
        task.accepted_by
            .clone()
            .unwrap_or_else(|| accepted_by.clone())
    } else {
        accepted_by
    };
    let latest_source = if already_accepted {
        task.acceptance_source
            .clone()
            .unwrap_or_else(|| source.into())
    } else {
        source.into()
    };
    let latest_note = if already_accepted {
        task.acceptance_note.clone().or(note.clone())
    } else {
        note.clone()
    };
    let completed_at = if already_accepted {
        task.completed_at
            .clone()
            .or_else(|| task.accepted_at.clone())
            .unwrap_or_else(|| accepted_at.clone())
    } else {
        accepted_at.clone()
    };
    let history_json = serde_json::to_string(&history).map_err(|error| error.to_string())?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE tasks SET status = 'completed', workflow_state = 'accepted', completed_at = ?1,
               accepted_at = ?2, accepted_by = ?3, acceptance_source = ?4, acceptance_note = ?5,
               acceptance_history = ?6, review_note = NULL, revision = revision + 1,
               updated_at = ?2, sync_state = 'pending' WHERE id = ?7",
            params![
                completed_at,
                latest_accepted_at,
                latest_accepted_by,
                latest_source,
                latest_note,
                history_json,
                task_id
            ],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        if manual {
            "task.record_manual_acceptance"
        } else {
            "task.accept"
        },
        json!({
            "taskId": task_id,
            "confirmed": true,
            "acceptanceNote": note,
            "expectedRevision": task.revision,
        }),
    )?;
    if let Some(focus) = focus_to_finish {
        finish_bound_focus_for_task(&transaction, focus, task_id, &accepted_at)?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    load_task(connection, task_id)?.ok_or_else(|| "任务不存在".to_string())
}

#[tauri::command]
fn accept_task(
    task_id: String,
    acceptance_note: Option<String>,
    manual: bool,
    confirmed: bool,
    expected_revision: i64,
    finish_focus: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DesktopTask, String> {
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let current_focus = pomodoro.clone();
    let has_bound_focus = current_focus.task_id.as_deref() == Some(task_id.as_str())
        && current_focus.status != "idle";
    if has_bound_focus && !finish_focus {
        return Err("验收当前专注任务需要确认同时结束本轮专注".into());
    }
    let should_finish = finish_focus && has_bound_focus;
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = accept_task_record(
        &mut connection,
        &task_id,
        acceptance_note,
        manual,
        confirmed,
        Some(expected_revision),
        should_finish.then_some(&current_focus),
    )?;
    if should_finish {
        *pomodoro = finished_focus_runtime(&current_focus);
        drop(connection);
        drop(pomodoro);
        cancel_capture_state(&app, &state);
    }
    Ok(task)
}

#[tauri::command]
fn toggle_task(
    task_id: String,
    completed: bool,
    expected_revision: i64,
    finish_focus: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let current_focus = pomodoro.clone();
    let should_finish = completed
        && finish_focus
        && current_focus.task_id.as_deref() == Some(task_id.as_str())
        && current_focus.status != "idle";
    if completed
        && !finish_focus
        && current_focus.task_id.as_deref() == Some(task_id.as_str())
        && current_focus.status != "idle"
    {
        return Err("完成当前专注任务需要确认同时结束本轮专注".into());
    }
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let (current_revision, codex_thread_id, workflow_state): (i64, Option<String>, Option<String>) =
        connection
            .query_row(
                "SELECT revision, COALESCE(ai_session, codex_thread_id), workflow_state FROM tasks WHERE id = ?1",
                params![task_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "任务不存在".to_string())?;
    if current_revision != expected_revision {
        return Err("任务已更新，请刷新后重试".into());
    }
    if completed && codex_thread_id.is_some() && workflow_state.as_deref() != Some("accepted") {
        return Err("这个 AI 任务还没有通过人工验收，请先按交付内容验收".into());
    }
    let status = if completed { "completed" } else { "todo" };
    let next_workflow_state = if !completed {
        if codex_thread_id.is_some() {
            Some("changes_requested")
        } else if workflow_state.as_deref() == Some("accepted") {
            None
        } else {
            workflow_state.as_deref()
        }
    } else {
        workflow_state.as_deref()
    };
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let changed = transaction
        .execute(
            "UPDATE tasks SET status = ?1, workflow_state = ?2,
               completed_at = CASE WHEN ?1 = 'completed' THEN COALESCE(completed_at, ?3) ELSE NULL END,
               revision = revision + 1, updated_at = ?3, sync_state = 'pending' WHERE id = ?4",
            params![status, next_workflow_state, now_iso(), task_id],
        )
        .map_err(|error| error.to_string())?;
    if changed == 0 {
        return Err("任务不存在".into());
    }
    enqueue(
        &transaction,
        if completed {
            "task.complete"
        } else {
            "task.reopen"
        },
        json!({ "taskId": task_id, "expectedRevision": current_revision }),
    )?;
    if should_finish {
        finish_bound_focus_for_task(&transaction, &current_focus, &task_id, &now_iso())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    if should_finish {
        *pomodoro = finished_focus_runtime(&current_focus);
        drop(connection);
        drop(pomodoro);
        cancel_capture_state(&app, &state);
    }
    Ok(())
}

fn cancel_capture_state(app: &AppHandle, state: &AppState) {
    state.capture_generation.fetch_add(1, Ordering::SeqCst);
    state.capture_active.store(false, Ordering::SeqCst);
    state.capture_countdown_seconds.store(0, Ordering::SeqCst);
    let _ = app.emit_to("capture-toast", "supervision://cancelled", ());
    if let Some(window) = app.get_webview_window("capture-toast") {
        let _ = window.hide();
    }
}

fn start_focus_session_impl(
    app: &AppHandle,
    state: &AppState,
    task_id: &str,
    replace_current: bool,
) -> Result<(), String> {
    // Keep the global Pomodoro -> DB order and validate the task while both
    // locks are held, so a concurrent completion cannot create a focus session
    // for an already-ended task between an optimistic read and the write.
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let current = pomodoro.clone();
    if current.phase == "focus" && matches!(current.status.as_str(), "running" | "paused") {
        if current.task_id.as_deref() == Some(task_id) && current.status == "paused" {
            return Err("当前任务已经暂停，请直接继续专注".into());
        }
        if !replace_current {
            return Err("已有进行中的专注，切换任务前需要确认".into());
        }
    }

    let session_id = Uuid::new_v4().to_string();
    let started_at = now_iso();
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    let task = load_task(&connection, task_id)?.ok_or_else(|| "任务不存在".to_string())?;
    if task.status == "completed" || task.status == "cancelled" {
        return Err("请先重开任务再开始专注".into());
    }
    let runtime = PomodoroRuntime {
        session_id: Some(session_id.clone()),
        phase: "focus".into(),
        status: "running".into(),
        remaining_seconds: 25 * 60,
        total_seconds: 25 * 60,
        task_id: Some(task.id.clone()),
        completed_focus_sessions: current.completed_focus_sessions,
        last_tick_at: Some(unix_seconds()),
    };
    {
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        stop_active_legacy_time_entry(&transaction, &started_at)?;
        if let Some(current_session_id) = current.session_id.as_deref() {
            finish_focus_session_at(&transaction, current_session_id, "switched", &started_at)?;
        }
        transaction
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, accumulated_seconds,
                  last_capture_elapsed_seconds, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 'running', 0, 0, ?4)",
                params![session_id, task.id, task.title, started_at],
            )
            .map_err(|error| error.to_string())?;
        start_focus_segment(&transaction, &session_id, &task.id, &task.title)?;
        persist_pomodoro_runtime(&transaction, &runtime)?;
        transaction.commit().map_err(|error| error.to_string())?;
    }
    *pomodoro = runtime;
    drop(pomodoro);
    cancel_capture_state(app, state);
    Ok(())
}

#[tauri::command]
fn start_focus_session(
    task_id: String,
    replace_current: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    start_focus_session_impl(&app, &state, &task_id, replace_current)
}

#[tauri::command]
fn pause_focus_session(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let mut runtime = pomodoro.clone();
    if runtime.status != "running" {
        return Ok(());
    }
    let now = unix_seconds();
    let planned_end = runtime.last_tick_at.unwrap_or(now) + runtime.remaining_seconds.max(0);
    let session_id = runtime.session_id.clone();
    let task_id = runtime.task_id.clone();
    let finished_phase = runtime.refresh(now);
    if runtime.status == "idle" {
        let stopped_at = Utc
            .timestamp_opt(planned_end.min(now), 0)
            .single()
            .unwrap_or_else(Utc::now)
            .to_rfc3339();
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        if finished_phase.as_deref() == Some("focus") {
            finish_natural_pomodoro(
                &transaction,
                session_id.as_deref(),
                task_id.as_deref(),
                &stopped_at,
            )?;
        }
        persist_pomodoro_runtime(&transaction, &runtime)?;
        transaction.commit().map_err(|error| error.to_string())?;
        *pomodoro = runtime;
        drop(pomodoro);
        cancel_capture_state(&app, &state);
        return Ok(());
    }
    runtime.status = "paused".into();
    runtime.last_tick_at = None;
    {
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        if runtime.phase == "focus" {
            if let Some(session_id) = session_id.as_deref() {
                let paused_at = now_iso();
                stop_focus_segment_at(&transaction, session_id, &paused_at)?;
                transaction
                    .execute(
                        "UPDATE focus_sessions SET status = 'paused', updated_at = ?1 WHERE id = ?2",
                        params![paused_at, session_id],
                    )
                    .map_err(|error| error.to_string())?;
            }
        }
        persist_pomodoro_runtime(&transaction, &runtime)?;
        transaction.commit().map_err(|error| error.to_string())?;
    }
    *pomodoro = runtime;
    drop(pomodoro);
    cancel_capture_state(&app, &state);
    Ok(())
}

#[tauri::command]
fn resume_focus_session(state: State<'_, AppState>) -> Result<(), String> {
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let mut runtime = pomodoro.clone();
    if runtime.status != "paused" && !(runtime.status == "idle" && runtime.phase != "focus") {
        return Ok(());
    }
    {
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        if runtime.phase == "focus" {
            let session_id = runtime
                .session_id
                .as_deref()
                .ok_or_else(|| "专注会话不存在，请重新开始".to_string())?;
            let original_task_id = runtime
                .task_id
                .as_deref()
                .ok_or_else(|| "专注任务不存在，请重新开始".to_string())?;
            let task = if let Some(task) = load_task(&transaction, original_task_id)? {
                task
            } else {
                let task_title = transaction
                    .query_row(
                        "SELECT task_title FROM focus_sessions WHERE id = ?1",
                        params![session_id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?
                    .ok_or_else(|| "专注会话不存在，请重新开始".to_string())?;
                let resolved = unique_task_with_title(&transaction, &task_title)?
                    .ok_or_else(|| "原任务同步后无法唯一匹配，请结束本轮后重新开始".to_string())?;
                remap_task_references(&transaction, original_task_id, &resolved.id)?;
                runtime.task_id = Some(resolved.id.clone());
                resolved
            };
            let resumed_at = now_iso();
            stop_active_legacy_time_entry(&transaction, &resumed_at)?;
            start_focus_segment(&transaction, session_id, &task.id, &task.title)?;
            transaction
                .execute(
                    "UPDATE focus_sessions SET status = 'running', updated_at = ?1 WHERE id = ?2",
                    params![resumed_at, session_id],
                )
                .map_err(|error| error.to_string())?;
        }
        runtime.status = "running".into();
        runtime.last_tick_at = Some(unix_seconds());
        persist_pomodoro_runtime(&transaction, &runtime)?;
        transaction.commit().map_err(|error| error.to_string())?;
    }
    *pomodoro = runtime;
    Ok(())
}

#[tauri::command]
fn end_focus_session(
    outcome: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if !matches!(outcome.as_str(), "cancelled" | "completed" | "switched") {
        return Err("专注结束类型无效".into());
    }
    let mut pomodoro = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?;
    let current = pomodoro.clone();
    let runtime = PomodoroRuntime {
        completed_focus_sessions: current.completed_focus_sessions,
        ..PomodoroRuntime::default()
    };
    {
        let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let transaction = connection
            .transaction()
            .map_err(|error| error.to_string())?;
        if let Some(session_id) = current.session_id.as_deref() {
            finish_focus_session_at(&transaction, session_id, &outcome, &now_iso())?;
        }
        persist_pomodoro_runtime(&transaction, &runtime)?;
        transaction.commit().map_err(|error| error.to_string())?;
    }
    *pomodoro = runtime;
    drop(pomodoro);
    cancel_capture_state(&app, &state);
    Ok(())
}

#[tauri::command]
fn end_legacy_time_entry(state: State<'_, AppState>) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    stop_legacy_time_entry_at(&connection, &now_iso())
}

#[tauri::command]
fn convert_legacy_time_entry(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let current = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?
        .clone();
    let task_id = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let task_id = connection
            .query_row(
                "SELECT task_id FROM time_entries
                 WHERE focus_session_id IS NULL AND stopped_at IS NULL ORDER BY started_at DESC LIMIT 1",
                [],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .flatten()
            .ok_or_else(|| "旧版时间记录没有关联任务，请先结束记录".to_string())?;
        if current.phase == "focus" && current.status == "paused" {
            if current.task_id.as_deref() == Some(task_id.as_str()) {
                drop(connection);
                return resume_focus_session(state);
            }
            return Err("已有暂停中的专注，请先结束本轮，再转换这段计时".into());
        }
        if current.phase == "focus" && current.status == "running" {
            return Err("当前已有专注在进行，请先结束本轮，再转换这段计时".into());
        }
        stop_legacy_time_entry_at(&connection, &now_iso())?;
        task_id
    };
    start_focus_session_impl(&app, &state, &task_id, false)
}

#[tauri::command]
fn update_supervision(
    enabled: bool,
    capture_interval_minutes: i64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let interval = normalize_capture_interval_minutes(capture_interval_minutes);
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    write_setting(
        &connection,
        "supervision.enabled",
        if enabled { "true" } else { "false" },
    )?;
    write_setting(
        &connection,
        "supervision.capture_interval_minutes",
        &interval.to_string(),
    )?;
    connection
        .execute(
            "DELETE FROM outbox WHERE event_type = 'supervision.update' AND status = 'pending'",
            [],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &connection,
        "supervision.update",
        json!({
            "enabled": enabled,
            "captureIntervalMinutes": interval,
        }),
    )
}

/// 应用桌宠窗的显隐（据 pet.enabled 设置）。窗口缺失时静默跳过。
fn pet_window_position(
    work_position: PhysicalPosition<i32>,
    work_size: PhysicalSize<u32>,
    window_size: PhysicalSize<u32>,
    scale_factor: f64,
) -> PhysicalPosition<i32> {
    let margin = (24.0 * scale_factor).round() as i32;
    let min_x = work_position.x + margin;
    let min_y = work_position.y + margin;
    let max_x = work_position.x + work_size.width as i32 - window_size.width as i32 - margin;
    let max_y = work_position.y + work_size.height as i32 - window_size.height as i32 - margin;
    PhysicalPosition::new(max_x.max(min_x), max_y.max(min_y))
}

fn position_pet_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("pet") else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let (Some(monitor), Ok(window_size)) = (monitor, window.outer_size()) else {
        return;
    };
    let work_area = monitor.work_area();
    let position = pet_window_position(
        work_area.position,
        work_area.size,
        window_size,
        window.scale_factor().unwrap_or(1.0),
    );
    let _ = window.set_position(position);
}

#[cfg(target_os = "macos")]
fn configure_pet_panel(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("pet") else {
        return Ok(());
    };
    let panel = window.to_panel::<PetPanel>()?;
    panel.set_level(PanelLevel::Floating.value());
    panel.set_style_mask(StyleMask::empty().nonactivating_panel().into());
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .can_join_all_spaces()
            .full_screen_auxiliary()
            .stationary()
            .into(),
    );
    panel.set_hides_on_deactivate(false);
    Ok(())
}

fn apply_pet_visibility(app: &AppHandle, enabled: bool) {
    if let Some(window) = app.get_webview_window("pet") {
        #[cfg(target_os = "macos")]
        if let Ok(panel) = app.get_webview_panel("pet") {
            // 普通 NSWindow 即使加入所有工作区，也无法可靠显示在全屏 Space 上。
            // NSPanel + FullScreenAuxiliary 才能让桌宠覆盖普通与全屏桌面。
            panel.set_collection_behavior(
                CollectionBehavior::new()
                    .can_join_all_spaces()
                    .full_screen_auxiliary()
                    .stationary()
                    .into(),
            );
            if enabled {
                position_pet_window(app);
                panel.show();
            } else {
                panel.hide();
            }
            return;
        }

        #[cfg(target_os = "macos")]
        let _ = window.set_visible_on_all_workspaces(true);
        let _ = if enabled {
            position_pet_window(app);
            window.show()
        } else {
            window.hide()
        };
    }
}

#[tauri::command]
fn get_pet_enabled(state: State<'_, AppState>) -> Result<bool, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    Ok(setting(&connection, "pet.enabled")?.as_deref() == Some("true"))
}

#[tauri::command]
fn set_pet_enabled(
    enabled: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        write_setting(
            &connection,
            "pet.enabled",
            if enabled { "true" } else { "false" },
        )?;
    }
    apply_pet_visibility(&app, enabled);
    Ok(())
}

#[tauri::command]
fn set_pet_temporarily_hidden(
    hidden: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let enabled = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        setting(&connection, "pet.enabled")?.as_deref() == Some("true")
    };
    apply_pet_visibility(&app, enabled && !hidden);
    Ok(())
}

fn update_supervision_schedule_record(
    connection: &mut Connection,
    input: SupervisionScheduleUpdate,
    confirmed: bool,
) -> Result<DesktopSupervisionSchedule, String> {
    if !confirmed {
        return Err("部署监督日程前需要明确确认时间、时区、Agent 和投递路由".into());
    }
    let timezone = input.timezone.trim();
    let agent_id = input.agent_id.trim();
    let channel = input.channel.trim();
    if timezone.is_empty()
        || timezone.len() > 100
        || timezone.chars().any(char::is_whitespace)
        || !valid_schedule_agent(agent_id)
        || channel.is_empty()
        || channel.len() > 64
        || channel.chars().any(char::is_control)
    {
        return Err("监督日程的时区、Agent 或投递渠道无效".into());
    }
    let to = normalized_optional_text(input.to);
    let account = normalized_optional_text(input.account);
    if to
        .as_ref()
        .is_some_and(|value| value.len() > 256 || value.chars().any(char::is_control))
        || account
            .as_ref()
            .is_some_and(|value| value.len() > 128 || value.chars().any(char::is_control))
    {
        return Err("监督日程投递目标或账户无效".into());
    }
    let mut seen = HashSet::new();
    if input.slots.len() != 4
        || input.slots.iter().any(|slot| {
            !matches!(
                slot.id.as_str(),
                "morning" | "checkin" | "evening" | "companion"
            ) || !seen.insert(slot.id.clone())
                || !valid_schedule_cron(slot.cron.trim())
        })
    {
        return Err("监督日程必须包含四个有效且不重复的时段".into());
    }

    let current = load_supervision_schedule(connection)?;
    if current.sync_state == "conflict" {
        return Err("监督日程存在同步冲突，请先在设置中逐条处理冲突".into());
    }
    let expected_revision = current.revision;
    let slots = input
        .slots
        .into_iter()
        .map(|slot| DesktopSupervisionScheduleSlot {
            id: slot.id,
            enabled: slot.enabled,
            cron: slot.cron.trim().to_string(),
            job_id: None,
            status: "not_deployed".into(),
            next_run_at: None,
            last_run_at: None,
            last_error: None,
        })
        .collect::<Vec<_>>();
    let schedule = DesktopSupervisionSchedule {
        revision: expected_revision + 1,
        timezone: timezone.to_string(),
        agent_id: agent_id.to_string(),
        channel: channel.to_string(),
        to,
        account,
        slots,
        scheduler: current.scheduler,
        last_applied_at: current.last_applied_at,
        last_refreshed_at: current.last_refreshed_at,
        last_error: None,
        sync_state: "pending".into(),
    };
    let payload = serde_json::to_string(&schedule).map_err(|error| error.to_string())?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO supervision_schedules (id, payload, revision, updated_at, sync_state)
             VALUES ('default', ?1, ?2, ?3, 'pending')
             ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, revision = excluded.revision,
               updated_at = excluded.updated_at, sync_state = 'pending'",
            params![payload, schedule.revision, now_iso()],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM outbox WHERE event_type = 'supervision_schedule.apply' AND status = 'pending'",
            [],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &transaction,
        "supervision_schedule.apply",
        json!({
            "timezone": schedule.timezone,
            "agentId": schedule.agent_id,
            "channel": schedule.channel,
            "to": schedule.to,
            "account": schedule.account,
            "slots": schedule.slots.iter().map(|slot| json!({
                "id": slot.id,
                "enabled": slot.enabled,
                "cron": slot.cron,
            })).collect::<Vec<_>>(),
            "expectedRevision": expected_revision,
            "confirmed": true,
        }),
    )?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(schedule)
}

#[tauri::command]
fn update_supervision_schedule(
    input: SupervisionScheduleUpdate,
    confirmed: bool,
    state: State<'_, AppState>,
) -> Result<DesktopSupervisionSchedule, String> {
    let mut connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    update_supervision_schedule_record(&mut connection, input, confirmed)
}

#[tauri::command]
fn refresh_supervision_schedule(state: State<'_, AppState>) -> Result<(), String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    connection
        .execute(
            "DELETE FROM outbox WHERE event_type = 'supervision_schedule.refresh' AND status = 'pending'",
            [],
        )
        .map_err(|error| error.to_string())?;
    enqueue(&connection, "supervision_schedule.refresh", json!({}))
}

fn frontmost_application() -> String {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("/usr/bin/osascript")
            .args(["-e", "tell application \"System Events\" to get name of first application process whose frontmost is true"])
            .output();
        if let Ok(output) = output {
            let name = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !name.is_empty() {
                return name;
            }
        }
    }
    "Unknown".into()
}

fn activity_category(application: &str) -> &'static str {
    let normalized = application.to_lowercase();
    if [
        "xcode",
        "visual studio code",
        "cursor",
        "terminal",
        "iterm2",
    ]
    .iter()
    .any(|name| normalized.contains(name))
    {
        "development"
    } else if ["safari", "chrome", "firefox", "arc"]
        .iter()
        .any(|name| normalized.contains(name))
    {
        "browsing"
    } else if ["feishu", "lark", "slack", "zoom"]
        .iter()
        .any(|name| normalized.contains(name))
    {
        "collaboration"
    } else {
        "other"
    }
}

#[cfg(target_os = "macos")]
const SCREEN_CAPTURE_PERMISSION_HELP: &str = "macOS 尚未授权当前安装的心魔。请打开“录屏与系统录音”设置；如果列表中已有心魔，请先移除旧条目，再通过加号重新添加 /Applications/心魔.app，开启后完全退出并重新打开。";

#[cfg(target_os = "macos")]
fn screen_capture_permission_granted() -> bool {
    ScreenCaptureAccess.preflight()
}

#[cfg(not(target_os = "macos"))]
fn screen_capture_permission_granted() -> bool {
    false
}

#[tauri::command]
fn get_screen_capture_permission() -> bool {
    screen_capture_permission_granted()
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn request_screen_capture_permission() -> bool {
    ScreenCaptureAccess.request()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn request_screen_capture_permission() -> bool {
    false
}

fn ensure_screen_capture_permission(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    if screen_capture_permission_granted() {
        state
            .capture_permission_requested
            .store(false, Ordering::SeqCst);
        return true;
    }
    if state
        .capture_permission_requested
        .swap(true, Ordering::SeqCst)
    {
        return false;
    }
    let granted = request_screen_capture_permission() && screen_capture_permission_granted();
    if granted {
        state
            .capture_permission_requested
            .store(false, Ordering::SeqCst);
    }
    granted
}

fn report_supervision_failure(app: &AppHandle, error: &str) {
    let state = app.state::<AppState>();
    if state.capture_failure_notified.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = app.emit("supervision://finished", Some(error.to_string()));
    let _ = app
        .notification()
        .builder()
        .title("心魔截屏未完成")
        .body(error)
        .show();
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn open_screen_capture_settings() -> Result<(), String> {
    let status = Command::new("open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
        .status()
        .map_err(|error| format!("无法打开系统设置: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("无法打开“录屏与系统录音”设置".into())
    }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn open_screen_capture_settings() -> Result<(), String> {
    Err("当前平台不支持打开截屏权限设置".into())
}

#[cfg(target_os = "macos")]
fn capture_screen(app: &AppHandle) -> Result<PathBuf, String> {
    if !screen_capture_permission_granted() {
        return Err(SCREEN_CAPTURE_PERMISSION_HELP.into());
    }
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("captures");
    fs::create_dir_all(&cache_dir).map_err(|error| error.to_string())?;
    fs::set_permissions(&cache_dir, fs::Permissions::from_mode(0o700))
        .map_err(|error| error.to_string())?;
    let screenshot_path: PathBuf = cache_dir.join(format!("{}.png", Uuid::new_v4()));
    let status = Command::new("/usr/sbin/screencapture")
        .args(["-x", screenshot_path.to_string_lossy().as_ref()])
        .status()
        .map_err(|error| format!("无法调用系统截屏: {error}"))?;
    if !status.success() {
        let _ = fs::remove_file(&screenshot_path);
        return Err("系统截屏失败，请检查屏幕录制权限".into());
    }
    fs::set_permissions(&screenshot_path, fs::Permissions::from_mode(0o600))
        .map_err(|error| error.to_string())?;
    Ok(screenshot_path)
}

#[cfg(not(target_os = "macos"))]
fn capture_screen(_app: &AppHandle) -> Result<PathBuf, String> {
    Err("当前版本仅在 macOS 实现系统截屏".into())
}

async fn capture_and_summarize(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let runtime = state
        .pomodoro
        .lock()
        .map_err(|_| "专注状态锁已损坏".to_string())?
        .clone();
    if runtime.phase != "focus" || runtime.status != "running" {
        return Err("专注已暂停或结束，本次截屏已取消".into());
    }
    let session_id = runtime
        .session_id
        .ok_or_else(|| "当前没有可监督的专注会话".to_string())?;
    let (active, vision_config) = {
        let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
        let active = active_time_entry(&connection)?
            .filter(|entry| entry.focus_session_id.as_deref() == Some(session_id.as_str()))
            .ok_or_else(|| "当前专注没有活动时间片，本次截屏已取消".to_string())?;
        (active, vision::read_config(&connection)?)
    };
    let capture_app = app.clone();
    let (application, screenshot_path) = tauri::async_runtime::spawn_blocking(move || {
        let application = frontmost_application();
        let screenshot_path = capture_screen(&capture_app)?;
        Ok::<_, String>((application, screenshot_path))
    })
    .await
    .map_err(|error| format!("系统截屏任务异常退出: {error}"))??;
    let fallback_category = activity_category(&application).to_string();
    let analysis = vision::analyze_capture(
        &vision_config,
        &vision::VisionRequest {
            screenshot_path: screenshot_path.clone(),
            application: application.clone(),
            fallback_category,
            task_id: active.task_id.clone(),
            task_title: active.description.clone(),
            focus_session_id: session_id.clone(),
            time_entry_id: active.id.clone(),
        },
    )
    .await;
    fs::remove_file(&screenshot_path).map_err(|error| format!("无法删除临时截屏: {error}"))?;

    let note = format!(
        "{} · 已删除原始截屏",
        analysis
            .note
            .clone()
            .unwrap_or_else(|| format!("{} · {}", application, analysis.category)),
    );
    let activity_id = Uuid::new_v4().to_string();
    let captured_at = now_iso();
    let is_misaligned = analysis.alignment == "misaligned";
    let applications_json =
        serde_json::to_string(&analysis.applications).unwrap_or_else(|_| "[]".into());
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    connection
        .execute(
            "INSERT INTO activity_summaries
             (id, focus_session_id, task_id, captured_at, category, applications, alignment, confidence, note)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![activity_id, session_id, active.task_id, captured_at, analysis.category, applications_json, analysis.alignment, analysis.confidence, note],
        )
        .map_err(|error| error.to_string())?;
    let elapsed = focus_session_elapsed(&connection, &session_id)?;
    connection
        .execute(
            "UPDATE focus_sessions SET last_capture_elapsed_seconds = ?1, updated_at = ?2 WHERE id = ?3",
            params![elapsed, now_iso(), session_id],
        )
        .map_err(|error| error.to_string())?;
    enqueue(
        &connection,
        "activity.summary",
        json!({
            "activityId": activity_id,
            "focusSessionId": session_id,
            "taskId": active.task_id,
            "timeEntryId": active.id,
            "capturedAt": captured_at,
            "category": analysis.category,
            "applications": analysis.applications,
            "alignment": analysis.alignment,
            "confidence": analysis.confidence,
            "note": note,
        }),
    )?;
    let alert = if is_misaligned && take_deviation_alert_slot(&connection, &session_id, elapsed)? {
        Some(SupervisionDeviationAlert {
            activity_id: activity_id.clone(),
            focus_session_id: session_id,
            task_id: active.task_id,
            task_title: active.description,
            detected_at: captured_at,
            note: note.clone(),
        })
    } else {
        None
    };
    drop(connection);
    let _ = app.emit(
        "supervision://analysis",
        json!({
            "activityId": activity_id,
            "alignment": analysis.alignment,
            "confidence": analysis.confidence,
            "note": note,
        }),
    );
    if let Some(alert) = alert {
        let _ = app.emit("supervision://deviation", &alert);
        let _ = app
            .notification()
            .builder()
            .title("心魔提醒：注意力可能偏离")
            .body(format!(
                "当前活动似乎与“{}”不一致，打开应用查看分析。",
                alert.task_title
            ))
            .show();
    }
    Ok(())
}

const DEVIATION_ALERT_COOLDOWN_SECONDS: i64 = 30 * 60;

fn take_deviation_alert_slot(
    connection: &Connection,
    session_id: &str,
    elapsed_seconds: i64,
) -> Result<bool, String> {
    let last_alert_elapsed = connection
        .query_row(
            "SELECT last_deviation_alert_elapsed_seconds FROM focus_sessions WHERE id = ?1",
            params![session_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "找不到当前专注会话".to_string())?;
    if elapsed_seconds - last_alert_elapsed < DEVIATION_ALERT_COOLDOWN_SECONDS {
        return Ok(false);
    }
    connection
        .execute(
            "UPDATE focus_sessions
             SET last_deviation_alert_elapsed_seconds = ?1, updated_at = ?2
             WHERE id = ?3",
            params![elapsed_seconds, now_iso(), session_id],
        )
        .map_err(|error| error.to_string())?;
    Ok(true)
}

fn capture_toast_position(
    monitor_position: PhysicalPosition<i32>,
    monitor_size: PhysicalSize<u32>,
    window_size: PhysicalSize<u32>,
    scale_factor: f64,
) -> PhysicalPosition<i32> {
    let margin = (12.0 * scale_factor).round() as i32;
    let min_x = monitor_position.x + margin;
    let min_y = monitor_position.y + margin;
    let max_x = monitor_position.x + monitor_size.width as i32 - window_size.width as i32 - margin;
    let max_y =
        monitor_position.y + monitor_size.height as i32 - window_size.height as i32 - margin;
    PhysicalPosition::new(max_x.max(min_x), min_y.min(max_y.max(min_y)))
}

fn position_capture_toast(app: &AppHandle) {
    let Some(window) = app.get_webview_window("capture-toast") else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let (Some(monitor), Ok(window_size)) = (monitor, window.outer_size()) else {
        return;
    };
    let position = capture_toast_position(
        *monitor.position(),
        *monitor.size(),
        window_size,
        window.scale_factor().unwrap_or(1.0),
    );
    let _ = window.set_position(position);
}

fn begin_capture_countdown(
    app: AppHandle,
    delay_seconds: u64,
    test_capture: bool,
) -> Result<(), String> {
    if !ensure_screen_capture_permission(&app) {
        return Err(SCREEN_CAPTURE_PERMISSION_HELP.into());
    }
    let state = app.state::<AppState>();
    let generation = state.capture_generation.fetch_add(1, Ordering::SeqCst) + 1;
    state.capture_active.store(true, Ordering::SeqCst);
    state
        .capture_countdown_seconds
        .store(delay_seconds as i64, Ordering::SeqCst);
    position_capture_toast(&app);
    if let Some(window) = app.get_webview_window("capture-toast") {
        let _ = window.show();
    }
    let _ = app.emit_to("capture-toast", "supervision://start", delay_seconds);

    tauri::async_runtime::spawn(async move {
        for remaining in (1..=delay_seconds).rev() {
            let state = app.state::<AppState>();
            if state.capture_generation.load(Ordering::SeqCst) != generation
                || !state.capture_active.load(Ordering::SeqCst)
            {
                return;
            }
            state
                .capture_countdown_seconds
                .store(remaining as i64, Ordering::SeqCst);
            let _ = app.emit_to("capture-toast", "supervision://countdown", remaining);
            tokio_sleep().await;
        }

        let state = app.state::<AppState>();
        if state.capture_generation.load(Ordering::SeqCst) == generation
            && state.capture_active.load(Ordering::SeqCst)
        {
            state.capture_countdown_seconds.store(0, Ordering::SeqCst);
            let capture_app = app.clone();
            let mut capture_task = tauri::async_runtime::spawn(async move {
                if test_capture {
                    tauri::async_runtime::spawn_blocking(move || {
                        capture_screen(&capture_app).and_then(|path| {
                            fs::remove_file(path).map_err(|error| {
                                format!("测试截屏已完成，但无法删除临时图片: {error}")
                            })
                        })
                    })
                    .await
                    .map_err(|error| format!("测试截屏任务异常退出: {error}"))?
                } else {
                    capture_and_summarize(&capture_app).await
                }
            });
            let result =
                match tokio::time::timeout(Duration::from_secs(45), &mut capture_task).await {
                    Ok(Ok(result)) => result,
                    Ok(Err(error)) => Err(format!("监督分析任务异常退出: {error}")),
                    Err(_) => {
                        capture_task.abort();
                        if let Ok(cache_dir) = app.path().app_cache_dir() {
                            let _ = fs::remove_dir_all(cache_dir.join("captures"));
                        }
                        Err("监督分析超过 45 秒，已取消本次检查；请检查 OpenClaw 连接后重试".into())
                    }
                };
            if state.capture_generation.load(Ordering::SeqCst) != generation {
                return;
            }
            state.capture_active.store(false, Ordering::SeqCst);
            state.capture_countdown_seconds.store(0, Ordering::SeqCst);
            let _ = app.emit_to(
                "capture-toast",
                "supervision://finished",
                result.as_ref().err().cloned(),
            );
            if let Some(window) = app.get_webview_window("capture-toast") {
                let _ = window.hide();
            }
            match result {
                Ok(()) => {
                    state
                        .capture_failure_notified
                        .store(false, Ordering::SeqCst);
                    let _ = app.emit("supervision://finished", Option::<String>::None);
                }
                Err(error) => report_supervision_failure(&app, &error),
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn schedule_supervision_capture(delay_seconds: u64, app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    if setting(&connection, "supervision.enabled")?.as_deref() == Some("false") {
        return Err("执行监督当前已关闭".into());
    }
    drop(connection);
    begin_capture_countdown(app, delay_seconds.clamp(3, 15), false)
}

#[tauri::command]
fn test_supervision_capture(delay_seconds: u64, app: AppHandle) -> Result<(), String> {
    begin_capture_countdown(app, delay_seconds.clamp(3, 15), true)
}

pub(crate) async fn tokio_sleep() {
    tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_secs(1)))
        .await
        .ok();
}

#[tauri::command]
fn cancel_supervision_capture(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    cancel_capture_state(&app, &state);
    Ok(())
}

fn position_main_window_near_tray(window: &tauri::WebviewWindow, rect: Rect) {
    let scale_factor = window.scale_factor().unwrap_or(1.0);
    let tray_position: PhysicalPosition<f64> = rect.position.to_physical(scale_factor);
    let tray_size: PhysicalSize<f64> = rect.size.to_physical(scale_factor);
    let Ok(window_size) = window.outer_size() else {
        return;
    };

    let mut x = tray_position.x + tray_size.width / 2.0 - window_size.width as f64 / 2.0;
    let mut y = tray_position.y + tray_size.height + 8.0;

    if let Ok(Some(monitor)) = window.monitor_from_point(tray_position.x, tray_position.y) {
        let monitor_position = monitor.position();
        let monitor_size = monitor.size();
        let margin = 8.0;
        let min_x = monitor_position.x as f64 + margin;
        let max_x = monitor_position.x as f64 + monitor_size.width as f64
            - window_size.width as f64
            - margin;
        let max_y = monitor_position.y as f64 + monitor_size.height as f64
            - window_size.height as f64
            - margin;
        x = x.clamp(min_x, max_x.max(min_x));
        y = y.min(max_y.max(monitor_position.y as f64 + tray_size.height));
    }

    let _ = window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

fn show_main_window(app: &AppHandle, tray_rect: Option<Rect>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Some(rect) = tray_rect {
        position_main_window_near_tray(&window, rect);
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn toggle_main_window(app: &AppHandle, tray_rect: Option<Rect>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        show_main_window(app, tray_rect);
    }
}

fn build_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let show = MenuItem::with_id(app, "show", "打开心魔", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause", "暂停番茄钟", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &pause, &quit])?;
    let default_tray_icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| std::io::Error::other("Tauri default window icon is not configured"))?;
    #[cfg(target_os = "macos")]
    let rendered_tray_icon = render_tray_image(25 * 60);
    #[cfg(target_os = "macos")]
    let tray_icon_is_template = rendered_tray_icon.is_some();
    #[cfg(target_os = "macos")]
    let tray_icon = rendered_tray_icon.unwrap_or(default_tray_icon);
    #[cfg(not(target_os = "macos"))]
    let tray_icon = default_tray_icon;
    TrayIconBuilder::with_id("main")
        .icon(tray_icon)
        .icon_as_template({
            #[cfg(target_os = "macos")]
            {
                tray_icon_is_template
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        })
        .tooltip("心魔")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app, None),
            "pause" => {
                let _ = pause_focus_session(app.clone(), app.state::<AppState>());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                toggle_main_window(app, Some(rect));
            }
        })
        .build(app)?;
    Ok(())
}

fn spawn_pomodoro_ticker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_tray_state: Option<(i64, bool)> = None;
        loop {
            tokio_sleep().await;
            let state = app.state::<AppState>();
            let tick_result = (|| -> Result<(PomodoroSnapshot, Option<String>), String> {
                let mut pomodoro = state
                    .pomodoro
                    .lock()
                    .map_err(|_| "专注状态锁已损坏".to_string())?;
                let mut next = pomodoro.clone();
                let now = unix_seconds();
                let planned_end = next.last_tick_at.unwrap_or(now) + next.remaining_seconds.max(0);
                let finished_session_id = next.session_id.clone();
                let finished_task_id = next.task_id.clone();
                let finished_phase = next.refresh(now);
                if let Some(finished_phase) = finished_phase.as_deref() {
                    let mut connection =
                        state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
                    let transaction = connection
                        .transaction()
                        .map_err(|error| error.to_string())?;
                    if finished_phase == "focus" {
                        if let Some(session_id) = finished_session_id.as_deref() {
                            let stopped_at = Utc
                                .timestamp_opt(planned_end.min(now), 0)
                                .single()
                                .unwrap_or_else(Utc::now)
                                .to_rfc3339();
                            finish_natural_pomodoro(
                                &transaction,
                                Some(session_id),
                                finished_task_id.as_deref(),
                                &stopped_at,
                            )?;
                        }
                    }
                    persist_pomodoro_runtime(&transaction, &next)?;
                    transaction.commit().map_err(|error| error.to_string())?;
                }
                let snapshot = next.snapshot();
                *pomodoro = next;
                Ok((snapshot, finished_phase))
            })();
            let Ok((snapshot, finished_phase)) = tick_result else {
                continue;
            };
            if finished_phase.as_deref() == Some("focus") {
                cancel_capture_state(&app, &state);
                // 专注刚结束、休息开始：请求一次陪伴问候（是否真的打扰由插件侧 gate 决定）。
                if enqueue_companion_break_chat(&state) == Ok(true) {
                    let sync_app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = sync::sync_now(sync_app).await;
                    });
                }
            }
            let tray_state = (snapshot.remaining_seconds, snapshot.status == "running");
            if last_tray_state != Some(tray_state) {
                update_tray_title(&app, &snapshot);
                last_tray_state = Some(tray_state);
            }
            let _ = app.emit("pomodoro://tick", &snapshot);
            if let Some(finished_phase) = finished_phase {
                // Completion is a distinct event: the next phase is intentionally idle
                // until the user starts it, so it cannot be inferred from tick status.
                let _ = app.emit("pomodoro://completed", &finished_phase);
                let body = if finished_phase == "focus" {
                    "做得很好，这一轮专注稳稳完成了。先放松一下吧。"
                } else {
                    "休息好了，状态收回来。开始下一轮专注吧。"
                };
                let _ = app
                    .notification()
                    .builder()
                    .title("心魔番茄钟")
                    .body(body)
                    .show();
            }
        }
    });
}

fn spawn_supervision_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            for _ in 0..5 {
                tokio_sleep().await;
            }
            let should_capture = {
                let state = app.state::<AppState>();
                if state.capture_active.load(Ordering::SeqCst) {
                    false
                } else if let Some(runtime) =
                    state.pomodoro.lock().ok().map(|runtime| runtime.clone())
                {
                    if runtime.phase != "focus" || runtime.status != "running" {
                        false
                    } else if let (Some(session_id), Ok(connection)) =
                        (runtime.session_id.as_deref(), state.db.lock())
                    {
                        let enabled = setting(&connection, "supervision.enabled")
                            .ok()
                            .flatten()
                            .as_deref()
                            != Some("false");
                        let interval = setting(&connection, "supervision.capture_interval_minutes")
                            .ok()
                            .flatten()
                            .and_then(|value| value.parse::<i64>().ok())
                            .unwrap_or(20);
                        let elapsed = focus_session_elapsed(&connection, session_id).unwrap_or(0);
                        let last_capture_elapsed = connection
                            .query_row(
                                "SELECT last_capture_elapsed_seconds FROM focus_sessions WHERE id = ?1",
                                params![session_id],
                                |row| row.get::<_, i64>(0),
                            )
                            .optional()
                            .ok()
                            .flatten()
                            .unwrap_or(0);
                        enabled && elapsed - last_capture_elapsed >= interval * 60
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if should_capture {
                if let Err(error) = begin_capture_countdown(app.clone(), 5, false) {
                    report_supervision_failure(&app, &error);
                }
            }
        }
    });
}

#[cfg(test)]
mod task_tests {
    use super::*;

    #[test]
    fn supervision_interval_allows_one_minute_and_keeps_the_desktop_limit() {
        assert_eq!(normalize_capture_interval_minutes(0), 1);
        assert_eq!(normalize_capture_interval_minutes(1), 1);
        assert_eq!(normalize_capture_interval_minutes(60), 60);
        assert_eq!(normalize_capture_interval_minutes(61), 60);
    }

    #[test]
    fn supervision_snapshot_distinguishes_countdown_analysis_and_idle() {
        assert_eq!(capture_countdown_snapshot(true, 5), Some(5));
        assert_eq!(capture_countdown_snapshot(true, 0), Some(0));
        assert_eq!(capture_countdown_snapshot(false, 5), None);
    }

    #[test]
    fn task_planning_update_validates_links_and_persists_outbox_metadata() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let target_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load target task");
        connection
            .execute(
                "INSERT INTO tasks
                 (id, title, status, priority, tier, completed_pomodoros, provider, revision, updated_at, sync_state)
                 VALUES ('task-dependency', '前置任务', 'todo', 1, 'side', 0, 'local', 1, ?1, 'synced')",
                params![now_iso()],
            )
            .expect("insert dependency");
        let existing = load_task(&connection, &target_id)
            .expect("load task")
            .expect("target task");
        let duplicate = update_task_record(
            &mut connection,
            &target_id,
            DesktopTaskUpdate {
                expected_revision: existing.revision,
                title: existing.title.clone(),
                description: existing.description.clone(),
                priority: existing.priority,
                due_at: existing.due_at.clone(),
                planned_start_at: None,
                planned_end_at: None,
                blocked_by_task_ids: Some(vec!["task-dependency".into(), "task-dependency".into()]),
                related_task_ids: Some(Vec::new()),
                estimated_pomodoros: existing.estimated_pomodoros,
                objective_id: existing.objective_id.clone(),
                key_result_id: existing.key_result_id.clone(),
                project_id: existing.project_id.clone(),
                codex_project_id: None,
            },
        )
        .expect_err("reject duplicate dependency");
        assert!(duplicate.contains("重复任务"));

        let updated = update_task_record(
            &mut connection,
            &target_id,
            DesktopTaskUpdate {
                expected_revision: existing.revision,
                title: existing.title,
                description: existing.description,
                priority: existing.priority,
                due_at: existing.due_at,
                planned_start_at: Some(Some("2026-08-24T00:00:00.000Z".into())),
                planned_end_at: Some(Some("2026-08-26T23:59:59.000Z".into())),
                blocked_by_task_ids: Some(vec!["task-dependency".into()]),
                related_task_ids: Some(Vec::new()),
                estimated_pomodoros: existing.estimated_pomodoros,
                objective_id: existing.objective_id,
                key_result_id: existing.key_result_id,
                project_id: existing.project_id,
                codex_project_id: None,
            },
        )
        .expect("update task planning");
        assert_eq!(
            updated.planned_start_at.as_deref(),
            Some("2026-08-24T00:00:00.000Z")
        );
        assert_eq!(updated.blocked_by_task_ids, vec!["task-dependency"]);
        let payload: String = connection
            .query_row(
                "SELECT payload FROM outbox WHERE event_type = 'task.update' ORDER BY created_at DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .expect("load task update outbox");
        let payload: Value = serde_json::from_str(&payload).expect("decode outbox payload");
        assert_eq!(payload["plannedStartAt"], "2026-08-24T00:00:00.000Z");
        assert_eq!(payload["blockedByTaskIds"], json!(["task-dependency"]));
    }

    #[test]
    fn codex_projects_register_once_route_tasks_and_lock_existing_sessions() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let first_directory =
            std::env::temp_dir().join(format!("xinmo-codex-project-{}", Uuid::new_v4()));
        let second_directory =
            std::env::temp_dir().join(format!("xinmo-codex-project-{}", Uuid::new_v4()));
        fs::create_dir_all(&first_directory).expect("create first project directory");
        fs::create_dir_all(&second_directory).expect("create second project directory");

        let first = register_codex_project_record(
            &connection,
            first_directory.to_str().expect("utf-8 first directory"),
        )
        .expect("register first project");
        let renamed = register_codex_project_record_named(
            &connection,
            first_directory.to_str().expect("utf-8 named directory"),
            Some("Codex 中的项目名"),
        )
        .expect("reuse path and update the Codex project name");
        assert_eq!(renamed.id, first.id);
        assert_eq!(renamed.name, "Codex 中的项目名");
        let duplicate = register_codex_project_record(
            &connection,
            first_directory
                .join(".")
                .to_str()
                .expect("utf-8 alias directory"),
        )
        .expect("deduplicate canonical project path");
        assert_eq!(duplicate.id, first.id);
        let project_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM codex_projects", [], |row| row.get(0))
            .expect("count Codex projects");
        assert_eq!(project_count, 1);

        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load seeded task id");
        let existing = load_task(&connection, &task_id)
            .expect("load seeded task")
            .expect("seeded task");
        assert!(codex_project_workspace(&connection, &existing)
            .expect_err("task without a Codex project must not start")
            .contains("选择 Codex 项目"));

        let bound = update_task_record(
            &mut connection,
            &task_id,
            DesktopTaskUpdate {
                expected_revision: existing.revision,
                title: existing.title,
                description: existing.description,
                priority: existing.priority,
                due_at: existing.due_at,
                planned_start_at: None,
                planned_end_at: None,
                blocked_by_task_ids: None,
                related_task_ids: None,
                estimated_pomodoros: existing.estimated_pomodoros,
                objective_id: existing.objective_id,
                key_result_id: existing.key_result_id,
                project_id: existing.project_id,
                codex_project_id: Some(Some(first.id.clone())),
            },
        )
        .expect("bind task to Codex project");
        assert_eq!(bound.codex_project_id.as_deref(), Some(first.id.as_str()));
        assert_eq!(
            codex_project_workspace(&connection, &bound).expect("resolve bound workspace"),
            fs::canonicalize(&first_directory).expect("canonical first workspace"),
        );
        let outbox_payload: String = connection
            .query_row(
                "SELECT payload FROM outbox WHERE event_type = 'task.update' ORDER BY rowid DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .expect("load Codex project task update");
        let outbox_payload: Value =
            serde_json::from_str(&outbox_payload).expect("parse task update");
        assert_eq!(outbox_payload["codexProjectId"], first.id);
        assert!(!outbox_payload.to_string().contains(&first.workspace_path));

        let second = register_codex_project_record(
            &connection,
            second_directory.to_str().expect("utf-8 second directory"),
        )
        .expect("register second project");
        connection
            .execute(
                "UPDATE tasks SET codex_thread_id = ?1 WHERE id = ?2",
                params!["019f7487-788d-71c1-b883-2a65c3c78274", task_id],
            )
            .expect("bind existing Codex session");
        let locked = load_task(&connection, &task_id)
            .expect("load locked task")
            .expect("locked task");
        let switch_error = update_task_record(
            &mut connection,
            &task_id,
            DesktopTaskUpdate {
                expected_revision: locked.revision,
                title: locked.title.clone(),
                description: locked.description.clone(),
                priority: locked.priority,
                due_at: locked.due_at.clone(),
                planned_start_at: None,
                planned_end_at: None,
                blocked_by_task_ids: None,
                related_task_ids: None,
                estimated_pomodoros: locked.estimated_pomodoros,
                objective_id: locked.objective_id.clone(),
                key_result_id: locked.key_result_id.clone(),
                project_id: locked.project_id.clone(),
                codex_project_id: Some(Some(second.id)),
            },
        )
        .expect_err("existing session must not switch projects");
        assert!(switch_error.contains("不能切换项目"));
        let clear_error = update_task_record(
            &mut connection,
            &task_id,
            DesktopTaskUpdate {
                expected_revision: locked.revision,
                title: locked.title,
                description: locked.description,
                priority: locked.priority,
                due_at: locked.due_at,
                planned_start_at: None,
                planned_end_at: None,
                blocked_by_task_ids: None,
                related_task_ids: None,
                estimated_pomodoros: locked.estimated_pomodoros,
                objective_id: locked.objective_id,
                key_result_id: locked.key_result_id,
                project_id: locked.project_id,
                codex_project_id: Some(None),
            },
        )
        .expect_err("existing session must not clear its project");
        assert!(clear_error.contains("不能切换项目"));
        let unchanged = load_task(&connection, &task_id)
            .expect("reload locked task")
            .expect("locked task remains");
        assert_eq!(unchanged.codex_project_id, locked.codex_project_id);
        assert_eq!(unchanged.revision, locked.revision);

        fs::remove_dir_all(first_directory).expect("remove first test project");
        fs::remove_dir_all(second_directory).expect("remove second test project");
    }

    #[test]
    fn legacy_codex_projects_follow_sidebar_order_and_expand_workspace_roots() {
        let projects = legacy_codex_project_workspaces(&json!({
            "project-order": ["project-b", "project-a"],
            "local-projects": {
                "project-a": {
                    "name": "Alpha",
                    "rootPaths": ["/tmp/alpha"]
                },
                "project-b": {
                    "name": "Beta",
                    "rootPaths": ["/tmp/beta-one", "/tmp/beta-two"]
                }
            }
        }));
        assert_eq!(
            projects,
            vec![
                CodexProjectWorkspace {
                    name: "Beta · beta-one".into(),
                    workspace_path: PathBuf::from("/tmp/beta-one"),
                },
                CodexProjectWorkspace {
                    name: "Beta · beta-two".into(),
                    workspace_path: PathBuf::from("/tmp/beta-two"),
                },
                CodexProjectWorkspace {
                    name: "Alpha".into(),
                    workspace_path: PathBuf::from("/tmp/alpha"),
                },
            ]
        );
    }

    #[test]
    fn saves_a_revisioned_codex_definition_and_reopens_ready_tasks_when_criteria_are_cleared() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute(
                "INSERT INTO tasks
                 (id, title, status, priority, tier, completed_pomodoros, workflow_state,
                  provider, revision, updated_at, sync_state)
                 VALUES ('task-definition', '补齐执行定义', 'todo', 2, 'frog', 0,
                         'defining', 'local', 1, ?1, 'synced')",
                params![now_iso()],
            )
            .expect("insert defining task");

        let ready = save_codex_task_definition_record(
            &mut connection,
            "task-definition",
            1,
            vec![
                "可以从同一 Codex 会话继续执行".into(),
                "可以从同一 Codex 会话继续执行".into(),
            ],
            true,
        )
        .expect("save ready definition");
        assert_eq!(ready.workflow_state.as_deref(), Some("ready"));
        assert_eq!(
            ready.acceptance_criteria,
            vec!["可以从同一 Codex 会话继续执行"]
        );

        let defining = save_codex_task_definition_record(
            &mut connection,
            "task-definition",
            ready.revision,
            Vec::new(),
            false,
        )
        .expect("clear definition");
        assert_eq!(defining.workflow_state.as_deref(), Some("defining"));
        assert!(defining.acceptance_criteria.is_empty());
    }

    #[test]
    fn records_include_sessions_started_before_midnight_and_ended_today() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let started_at = (Utc::now() - chrono::Duration::hours(26)).to_rfc3339();
        let ended_at = now_iso();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, ended_at, status, outcome,
                  accumulated_seconds, last_capture_elapsed_seconds, updated_at)
                 VALUES ('focus-cross-midnight', ?1, '跨午夜专注', ?2, ?3, 'completed',
                         'completed', 1500, 1200, ?3)",
                params![task_id, started_at, ended_at],
            )
            .expect("insert cross-midnight focus session");

        let sessions = load_recent_focus_sessions(&connection, &[]).expect("load records");
        assert!(sessions
            .iter()
            .any(|session| session.id == "focus-cross-midnight"));
    }

    #[test]
    fn completed_focus_count_is_scoped_to_today_and_full_pomodoros() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let today = now_iso();
        let yesterday = (Utc::now() - chrono::Duration::days(1)).to_rfc3339();
        for (id, ended_at, seconds, outcome) in [
            (
                "today-natural",
                today.as_str(),
                1499_i64,
                POMODORO_COMPLETED_OUTCOME,
            ),
            (
                "today-manual",
                today.as_str(),
                1500_i64,
                TASK_COMPLETED_OUTCOME,
            ),
            (
                "yesterday-natural",
                yesterday.as_str(),
                1500_i64,
                POMODORO_COMPLETED_OUTCOME,
            ),
        ] {
            connection
                .execute(
                    "INSERT INTO focus_sessions
                     (id, task_id, task_title, started_at, ended_at, status, outcome,
                      accumulated_seconds, last_capture_elapsed_seconds, updated_at)
                     VALUES (?1, ?2, '番茄统计', ?3, ?3, 'completed', ?4, ?5, 0, ?3)",
                    params![id, task_id, ended_at, outcome, seconds],
                )
                .expect("insert focus session");
        }

        assert_eq!(
            completed_focus_sessions_today(&connection).expect("count today's Pomodoros"),
            1,
        );
    }

    #[test]
    fn companion_break_chat_requires_deployed_enabled_slot() {
        let slot =
            |enabled: bool, job_id: Option<&str>, status: &str| DesktopSupervisionScheduleSlot {
                id: "companion".into(),
                enabled,
                cron: "3 15 * * *".into(),
                job_id: job_id.map(|value| value.to_string()),
                status: status.into(),
                next_run_at: None,
                last_run_at: None,
                last_error: None,
            };
        let schedule = |slots: Vec<DesktopSupervisionScheduleSlot>| DesktopSupervisionSchedule {
            revision: 1,
            timezone: "Asia/Shanghai".into(),
            agent_id: "main".into(),
            channel: "last".into(),
            to: None,
            account: None,
            slots,
            scheduler: DesktopSupervisionScheduler {
                available: true,
                enabled: Some(true),
                next_wake_at: None,
            },
            last_applied_at: None,
            last_refreshed_at: None,
            last_error: None,
            sync_state: "synced".into(),
        };

        assert!(companion_break_chat_ready(&schedule(vec![slot(
            true,
            Some("cron-1"),
            "idle"
        )])));
        assert!(!companion_break_chat_ready(&schedule(vec![slot(
            false,
            Some("cron-1"),
            "idle"
        )])));
        assert!(!companion_break_chat_ready(&schedule(vec![slot(
            true,
            None,
            "not_deployed"
        )])));
        assert!(!companion_break_chat_ready(&schedule(vec![slot(
            true,
            Some("cron-1"),
            "disabled"
        )])));
        assert!(!companion_break_chat_ready(&schedule(vec![])));

        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let deployed = schedule(vec![slot(true, Some("cron-test"), "idle")]);
        connection
            .execute(
                "INSERT INTO supervision_schedules (id, payload, revision, updated_at, sync_state)
                 VALUES ('default', ?1, ?2, ?3, 'synced')
                 ON CONFLICT(id) DO UPDATE SET payload = excluded.payload,
                   revision = excluded.revision, updated_at = excluded.updated_at,
                   sync_state = excluded.sync_state",
                params![
                    serde_json::to_string(&deployed).expect("serialize schedule"),
                    deployed.revision,
                    now_iso(),
                ],
            )
            .expect("persist deployed companion schedule");

        assert!(enqueue_companion_chat_run(&connection).expect("enqueue companion run"));
        let payload: String = connection
            .query_row(
                "SELECT payload FROM outbox WHERE event_type = 'supervision_schedule.run'",
                [],
                |row| row.get(0),
            )
            .expect("load queued companion run");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&payload).expect("parse queued payload"),
            serde_json::json!({ "slot": "companion", "confirmed": true }),
        );
    }

    #[test]
    fn existing_task_schema_adds_workflow_columns_before_indexes() {
        let connection = Connection::open_in_memory().expect("open database");
        connection
            .execute_batch(
            "CREATE TABLE tasks (
               id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, status TEXT NOT NULL DEFAULT 'todo',
               priority INTEGER NOT NULL DEFAULT 1, due_at TEXT, estimated_pomodoros INTEGER,
               completed_pomodoros INTEGER NOT NULL DEFAULT 0, objective_id TEXT, key_result_id TEXT,
               provider TEXT NOT NULL DEFAULT 'local', external_url TEXT, revision INTEGER NOT NULL DEFAULT 1,
               updated_at TEXT NOT NULL, sync_state TEXT NOT NULL DEFAULT 'pending'
             );",
            )
            .expect("create legacy tasks");
        init_database(&connection).expect("migrate legacy database");
        let project_column_exists: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name = 'project_id'",
                [],
                |row| row.get(0),
            )
            .expect("query migrated column");
        assert_eq!(project_column_exists, 1);
        let tier_column_exists: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name = 'tier'",
                [],
                |row| row.get(0),
            )
            .expect("query migrated tier column");
        assert_eq!(tier_column_exists, 1);
        for column in [
            "codex_thread_id",
            "codex_project_id",
            "workflow_state",
            "acceptance_criteria",
            "acceptance_evidence",
            "review_note",
            "linked_provider",
        ] {
            let exists: i64 = connection
                .query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name = ?1",
                    params![column],
                    |row| row.get(0),
                )
                .expect("query Codex workflow column");
            assert_eq!(exists, 1, "missing column {column}");
        }
        let index_exists: i64 = connection.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_tasks_project'", [], |row| row.get(0),
        ).expect("query index");
        assert_eq!(index_exists, 1);
        let codex_project_table_exists: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'codex_projects'",
                [],
                |row| row.get(0),
            )
            .expect("query Codex project table");
        assert_eq!(codex_project_table_exists, 1);
        let codex_project_index_exists: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_tasks_codex_project'",
                [],
                |row| row.get(0),
            )
            .expect("query Codex project index");
        assert_eq!(codex_project_index_exists, 1);
    }

    #[test]
    fn v3_migration_archives_conflicts_and_orphan_pending_plans_losslessly() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.enabled", "true").expect("enable sync");
        connection
            .execute(
                "INSERT INTO outbox
                   (event_id, event_type, payload, created_at, last_error, base_revision, status)
                 VALUES ('legacy-conflict', 'task.delete', ?1, ?2, 'revision conflict', 1, 'conflict')",
                params![json!({ "taskId": "task-legacy", "confirmed": true }).to_string(), now_iso()],
            )
            .expect("seed conflict");
        connection
            .execute(
                "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state)
                 VALUES ('2026-07-21', '[\"task-legacy\"]', '旧今日计划', 2, ?1, 'pending')",
                params![now_iso()],
            )
            .expect("seed orphan plan");

        migrate_v3_sync_recovery(&connection).expect("migrate v3 recovery");

        let recovery_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM sync_recovery", [], |row| row.get(0))
            .expect("count recovery rows");
        let conflicts: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE status = 'conflict'",
                [],
                |row| row.get(0),
            )
            .expect("count conflicts");
        let plan_state: String = connection
            .query_row(
                "SELECT sync_state FROM daily_plans WHERE date = '2026-07-21'",
                [],
                |row| row.get(0),
            )
            .expect("load plan state");
        assert_eq!(recovery_count, 2);
        assert_eq!(conflicts, 0);
        assert_eq!(plan_state, "synced");
        assert_eq!(
            setting(&connection, "sync.v3_recovery_migrated")
                .expect("read migration marker")
                .as_deref(),
            Some("true"),
        );
    }

    #[test]
    fn trend_stats_aggregate_sessions_and_daily_summaries() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let today = Local::now();
        let yesterday = today - chrono::Duration::days(1);
        connection
            .execute(
                "INSERT INTO focus_sessions (id, task_id, task_title, started_at, ended_at, status, outcome, accumulated_seconds, updated_at)
                 VALUES ('trend-today-1', ?1, '今日会话', ?2, ?2, 'completed', 'completed', 1500, ?2),
                        ('trend-today-2', ?1, '今日会话二', ?2, ?2, 'completed', 'completed', 900, ?2),
                        ('trend-yesterday', ?1, '昨日会话', ?3, ?3, 'completed', 'completed', 3000, ?3)",
                params![task_id, today.to_rfc3339(), yesterday.to_rfc3339()],
            )
            .expect("insert focus sessions");
        connection
            .execute(
                "INSERT INTO daily_summaries (date, planned, completed, completion_rate, overdue, unfinished,
                   tracked_seconds, planned_task_ids, completed_task_ids, updated_at)
                 VALUES (?1, 5, 3, 0.6, 0, 2, 2400, '[]', '[]', ?2)",
                params![today.format("%Y-%m-%d").to_string(), now_iso()],
            )
            .expect("insert daily summary");

        let points = load_trend_stats(&connection, 7).expect("load trend stats");
        assert_eq!(points.len(), 7);
        let last = points.last().expect("today point");
        assert_eq!(last.date, today.format("%Y-%m-%d").to_string());
        assert_eq!(last.focus_seconds, 2400);
        assert_eq!(last.focus_sessions, 2);
        assert_eq!(last.planned, Some(5));
        assert_eq!(last.completed, Some(3));
        let second_last = &points[points.len() - 2];
        assert_eq!(second_last.focus_seconds, 3000);
        assert_eq!(second_last.focus_sessions, 1);
        assert_eq!(second_last.planned, None);
        assert!(points[..points.len() - 2]
            .iter()
            .all(|point| point.focus_seconds == 0 && point.focus_sessions == 0));
    }

    #[test]
    fn tray_timer_uses_fixed_width_digits() {
        assert_eq!(tray_timer_title(25 * 60), "25:00");
        assert_eq!(tray_timer_title(9 * 60 + 7), "09:07");
    }

    #[test]
    fn external_links_only_allow_https_feishu_hosts() {
        assert!(allowed_feishu_url(
            "https://applink.feishu.cn/client/todo/detail?guid=task-1"
        ));
        assert!(allowed_feishu_url("https://example.larksuite.com/task/1"));
        assert!(!allowed_feishu_url("http://applink.feishu.cn/task/1"));
        assert!(!allowed_feishu_url("https://feishu.cn.evil.example/task/1"));
        assert!(!allowed_feishu_url("file:///tmp/private"));
    }

    #[test]
    fn codex_deep_links_only_accept_technical_thread_ids() {
        assert_eq!(
            codex_thread_url("019f7487-788d-71c1-b883-2a65c3c78274").expect("valid thread"),
            "codex://threads/019f7487-788d-71c1-b883-2a65c3c78274",
        );
        assert!(codex_thread_url("../../settings").is_err());
        assert!(codex_thread_url("codex://threads/new").is_err());
    }

    #[test]
    fn codex_new_thread_link_encodes_prompt_and_workspace() {
        let url = codex_new_thread_url("规划任务：验证空格与中文", Path::new("/tmp/Xinmo Project"))
            .expect("new thread url");
        let parsed = reqwest::Url::parse(&url).expect("parse new thread url");
        assert_eq!(parsed.scheme(), "codex");
        assert_eq!(parsed.host_str(), Some("new"));
        let query = parsed.query_pairs().collect::<HashMap<_, _>>();
        assert_eq!(
            query.get("prompt").map(|value| value.as_ref()),
            Some("规划任务：验证空格与中文")
        );
        assert_eq!(
            query.get("path").map(|value| value.as_ref()),
            Some("/tmp/Xinmo Project")
        );
    }

    #[test]
    fn capture_toast_uses_physical_window_width_on_retina_displays() {
        let position = capture_toast_position(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(3024, 1964),
            PhysicalSize::new(720, 176),
            2.0,
        );
        assert_eq!(position, PhysicalPosition::new(2280, 24));
    }

    #[test]
    fn capture_toast_stays_inside_small_monitors() {
        let position = capture_toast_position(
            PhysicalPosition::new(-1200, 100),
            PhysicalSize::new(640, 480),
            PhysicalSize::new(720, 176),
            1.0,
        );
        assert_eq!(position, PhysicalPosition::new(-1188, 112));
    }

    #[test]
    fn pet_window_uses_work_area_bottom_right_on_retina_displays() {
        let position = pet_window_position(
            PhysicalPosition::new(0, 48),
            PhysicalSize::new(3024, 1840),
            PhysicalSize::new(352, 440),
            2.0,
        );
        assert_eq!(position, PhysicalPosition::new(2624, 1400));
    }

    #[test]
    fn pet_window_stays_inside_small_work_areas() {
        let position = pet_window_position(
            PhysicalPosition::new(-1200, 100),
            PhysicalSize::new(240, 200),
            PhysicalSize::new(352, 440),
            1.0,
        );
        assert_eq!(position, PhysicalPosition::new(-1176, 124));
    }

    #[test]
    fn deviation_alerts_are_rate_limited_per_focus_session() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let timestamp = now_iso();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, updated_at)
                 VALUES ('focus-alert-one', ?1, '提醒测试', ?2, 'running', ?2)",
                params![task_id, timestamp],
            )
            .expect("insert focus session");

        assert!(
            take_deviation_alert_slot(&connection, "focus-alert-one", 300)
                .expect("take first alert")
        );
        assert!(
            !take_deviation_alert_slot(&connection, "focus-alert-one", 1200)
                .expect("cool down repeated alert")
        );
        assert!(
            take_deviation_alert_slot(&connection, "focus-alert-one", 2100)
                .expect("allow alert after cooldown")
        );

        connection
            .execute(
                "UPDATE focus_sessions SET status = 'completed', ended_at = ?1 WHERE id = 'focus-alert-one'",
                params![now_iso()],
            )
            .expect("finish first session");
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, updated_at)
                 VALUES ('focus-alert-two', ?1, '新会话提醒测试', ?2, 'running', ?2)",
                params![task_id, now_iso()],
            )
            .expect("insert second focus session");
        assert!(
            take_deviation_alert_slot(&connection, "focus-alert-two", 10)
                .expect("new session can alert immediately")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tray_timer_image_keeps_a_fixed_status_item_width() {
        let first = render_tray_image(25 * 60).expect("render first tray image");
        let second = render_tray_image(11 * 60 + 11).expect("render second tray image");
        assert_eq!((first.width(), first.height()), (160, 44));
        assert_eq!((second.width(), second.height()), (160, 44));
        assert!(first
            .rgba()
            .chunks_exact(4)
            .enumerate()
            .any(|(index, pixel)| index % 160 >= 52 && pixel[3] > 0));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tray_timer_separator_is_centered_between_time_groups() {
        let slots = tray_timer_slots();
        let hour_center_twice = slots[1].0 * 2 + slots[1].1;
        let separator_center_twice = slots[2].0 * 2 + slots[2].1;
        let minute_center_twice = slots[3].0 * 2 + slots[3].1;
        assert_eq!(
            separator_center_twice * 2,
            hour_center_twice + minute_center_twice
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tray_timer_visible_pixels_align_with_the_brand_center() {
        const BRAND: &[u8] = include_bytes!("../icons/tray-brand.rgba");
        let image = render_tray_image(25 * 60).expect("render tray image");
        let brand_bounds = alpha_bounds(BRAND, 44, 44, 4, 3, 0).expect("brand bounds");
        let timer_bounds = alpha_bounds(image.rgba(), 160, 44, 4, 3, 52).expect("timer bounds");
        let brand_center_twice = brand_bounds.min_y + brand_bounds.max_y;
        let timer_center_twice = timer_bounds.min_y + timer_bounds.max_y;
        assert!((brand_center_twice - timer_center_twice).abs() <= 1);
    }

    #[test]
    fn focus_runtime_moves_completed_focus_into_break() {
        let mut runtime = PomodoroRuntime {
            session_id: Some("focus-1".into()),
            phase: "focus".into(),
            status: "running".into(),
            remaining_seconds: 1,
            total_seconds: 25 * 60,
            task_id: Some("task-1".into()),
            completed_focus_sessions: 0,
            last_tick_at: Some(100),
        };

        assert_eq!(runtime.refresh(102).as_deref(), Some("focus"));
        assert_eq!(runtime.phase, "short_break");
        assert_eq!(runtime.status, "idle");
        assert_eq!(runtime.remaining_seconds, 5 * 60);
        assert_eq!(runtime.completed_focus_sessions, 1);
        assert!(runtime.session_id.is_none());
        assert!(runtime.task_id.is_none());
    }

    #[test]
    fn focus_segments_are_grouped_and_pause_stops_elapsed_time() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let session_id = "focus-session-1";
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, accumulated_seconds,
                  last_capture_elapsed_seconds, updated_at)
                 VALUES (?1, ?2, '测试专注', ?3, 'running', 0, 0, ?3)",
                params![session_id, task_id, now_iso()],
            )
            .expect("insert focus session");

        start_focus_segment(&connection, session_id, &task_id, "测试专注")
            .expect("start first segment");
        stop_focus_segment_at(&connection, session_id, &now_iso()).expect("pause focus");
        let paused_elapsed = focus_session_elapsed(&connection, session_id).expect("elapsed");
        assert!(active_time_entry(&connection)
            .expect("active time entry")
            .is_none());

        start_focus_segment(&connection, session_id, &task_id, "测试专注").expect("resume focus");
        finish_focus_session_at(&connection, session_id, "completed", &now_iso())
            .expect("finish focus");
        let sessions = load_recent_focus_sessions(&connection, &[]).expect("load sessions");
        assert_eq!(sessions[0].segments.len(), 2);
        assert!(sessions[0].accumulated_seconds >= paused_elapsed);
        assert_eq!(sessions[0].outcome.as_deref(), Some("completed"));
        assert!(active_time_entry(&connection)
            .expect("active time entry")
            .is_none());
    }

    #[test]
    fn resuming_focus_saves_a_legacy_timer_before_opening_a_new_segment() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let timestamp = now_iso();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, updated_at)
                 VALUES ('focus-paused', ?1, '恢复专注', ?2, 'paused', ?2)",
                params![task_id, timestamp],
            )
            .expect("insert paused focus");
        connection
            .execute(
                "INSERT INTO time_entries
                 (id, task_id, description, started_at, provider, sync_state)
                 VALUES ('legacy-active', ?1, '旧版计时', ?2, 'local', 'pending')",
                params![task_id, timestamp],
            )
            .expect("insert legacy timer");

        let resumed_at = now_iso();
        assert!(stop_active_legacy_time_entry(&connection, &resumed_at).expect("save legacy timer"));
        start_focus_segment(&connection, "focus-paused", &task_id, "恢复专注")
            .expect("start resumed focus segment");

        let legacy_stopped_at: Option<String> = connection
            .query_row(
                "SELECT stopped_at FROM time_entries WHERE id = 'legacy-active'",
                [],
                |row| row.get(0),
            )
            .expect("load legacy timer");
        assert_eq!(legacy_stopped_at.as_deref(), Some(resumed_at.as_str()));
        let active = active_time_entry(&connection)
            .expect("load active focus segment")
            .expect("active focus segment");
        assert_eq!(active.focus_session_id.as_deref(), Some("focus-paused"));
        let stop_events: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE event_type = 'time.stop'",
                [],
                |row| row.get(0),
            )
            .expect("count stop events");
        assert_eq!(stop_events, 1);
    }

    #[test]
    fn paused_focus_automatically_stops_a_duplicate_timer_for_the_same_task() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let started_at = (Utc::now() - chrono::Duration::minutes(9)).to_rfc3339();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, accumulated_seconds,
                  last_capture_elapsed_seconds, updated_at)
                 VALUES ('focus-duplicate', ?1, '测试截屏', ?2, 'paused', 267, 0, ?2)",
                params![task_id, started_at],
            )
            .expect("insert paused focus");
        connection
            .execute(
                "INSERT INTO time_entries
                 (id, task_id, description, started_at, provider, sync_state)
                 VALUES ('legacy-duplicate', ?1, '测试截屏', ?2, 'local', 'pending')",
                params![task_id, started_at],
            )
            .expect("insert duplicate timer");
        let focus = PomodoroSnapshot {
            session_id: Some("focus-duplicate".into()),
            phase: "focus".into(),
            status: "paused".into(),
            remaining_seconds: 20 * 60,
            total_seconds: 25 * 60,
            task_id: Some(task_id),
            completed_focus_sessions: 0,
        };

        assert!(
            stop_duplicate_legacy_time_entry(&connection, &focus, &now_iso())
                .expect("deduplicate timer")
        );
        assert!(active_time_entry(&connection)
            .expect("load active timer")
            .is_none());
        let accumulated: i64 = connection
            .query_row(
                "SELECT accumulated_seconds FROM focus_sessions WHERE id = 'focus-duplicate'",
                [],
                |row| row.get(0),
            )
            .expect("load focus duration");
        assert_eq!(accumulated, 267);
    }

    #[test]
    fn paused_focus_keeps_a_legacy_timer_for_a_different_task_visible() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        connection
            .execute(
                "INSERT INTO time_entries
                 (id, task_id, description, started_at, provider, sync_state)
                 VALUES ('legacy-different', 'different-task', '另一项任务', ?1, 'local', 'pending')",
                params![now_iso()],
            )
            .expect("insert different timer");
        let focus = PomodoroSnapshot {
            session_id: Some("focus-current".into()),
            phase: "focus".into(),
            status: "paused".into(),
            remaining_seconds: 20 * 60,
            total_seconds: 25 * 60,
            task_id: Some(task_id),
            completed_focus_sessions: 0,
        };

        assert!(
            !stop_duplicate_legacy_time_entry(&connection, &focus, &now_iso())
                .expect("keep different timer")
        );
        let active = active_time_entry(&connection)
            .expect("load active timer")
            .expect("different timer remains active");
        assert_eq!(active.id, "legacy-different");
    }

    #[test]
    fn restoring_an_expired_focus_finishes_its_segment_and_enters_break() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        connection
            .execute(
                "UPDATE tasks SET codex_thread_id = '019f7487-788d-71c1-b883-2a65c3c78274',
                   workflow_state = 'ready' WHERE id = ?1",
                params![task_id],
            )
            .expect("prepare workflow task");
        let session_id = "focus-session-restore";
        let now = unix_seconds();
        let started_at = Utc
            .timestamp_opt(now - 120, 0)
            .single()
            .expect("valid start")
            .to_rfc3339();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, accumulated_seconds,
                  last_capture_elapsed_seconds, updated_at)
                 VALUES (?1, ?2, '恢复测试', ?3, 'running', 0, 0, ?3)",
                params![session_id, task_id, started_at],
            )
            .expect("insert focus session");
        connection
            .execute(
                "INSERT INTO time_entries
                 (id, focus_session_id, task_id, description, started_at, provider, sync_state)
                 VALUES ('segment-restore', ?1, ?2, '恢复测试', ?3, 'local', 'pending')",
                params![session_id, task_id, started_at],
            )
            .expect("insert focus segment");
        persist_pomodoro_runtime(
            &connection,
            &PomodoroRuntime {
                session_id: Some(session_id.into()),
                phase: "focus".into(),
                status: "running".into(),
                remaining_seconds: 60,
                total_seconds: 25 * 60,
                task_id: Some(task_id.clone()),
                completed_focus_sessions: 0,
                last_tick_at: Some(now - 120),
            },
        )
        .expect("persist runtime");

        let restored = restore_pomodoro_runtime(&mut connection).expect("restore runtime");
        let (status, outcome, accumulated): (String, Option<String>, i64) = connection
            .query_row(
                "SELECT status, outcome, accumulated_seconds FROM focus_sessions WHERE id = ?1",
                params![session_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("load restored session");

        assert_eq!(restored.phase, "short_break");
        assert_eq!(restored.status, "idle");
        assert!(restored.session_id.is_none());
        assert_eq!(status, "completed");
        assert_eq!(outcome.as_deref(), Some(POMODORO_COMPLETED_OUTCOME));
        assert!((59..=61).contains(&accumulated));
        assert!(active_time_entry(&connection)
            .expect("active time entry")
            .is_none());
        let (completed_pomodoros, workflow_state): (i64, Option<String>) = connection
            .query_row(
                "SELECT completed_pomodoros, workflow_state FROM tasks WHERE id = ?1",
                params![task_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("load task after Pomodoro completion");
        assert_eq!(completed_pomodoros, 1);
        assert_eq!(workflow_state.as_deref(), Some("ready"));
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.record_pomodoro'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1,
        );

        let active_focus = PomodoroRuntime {
            status: "running".into(),
            task_id: Some(task_id.clone()),
            ..PomodoroRuntime::default()
        };
        accept_task_record(
            &mut connection,
            &task_id,
            None,
            true,
            true,
            None,
            Some(&active_focus),
        )
        .expect("idempotent acceptance also finishes the persisted bound focus");
        assert_eq!(
            load_pomodoro_runtime(&connection)
                .expect("load persisted focus")
                .status,
            "idle"
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.record_manual_acceptance'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1,
        );
    }

    #[test]
    fn database_rejects_multiple_active_focus_sessions_and_time_segments() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load task");
        let timestamp = now_iso();
        connection
            .execute(
                "INSERT INTO focus_sessions
                 (id, task_id, task_title, started_at, status, updated_at)
                 VALUES ('focus-one', ?1, '第一轮', ?2, 'running', ?2)",
                params![task_id, timestamp],
            )
            .expect("insert first focus session");
        let second_session = connection.execute(
            "INSERT INTO focus_sessions
             (id, task_id, task_title, started_at, status, updated_at)
             VALUES ('focus-two', ?1, '第二轮', ?2, 'paused', ?2)",
            params![task_id, timestamp],
        );
        assert!(second_session.is_err());

        connection
            .execute(
                "INSERT INTO time_entries
                 (id, focus_session_id, task_id, description, started_at, provider, sync_state)
                 VALUES ('segment-one', 'focus-one', ?1, '第一段', ?2, 'local', 'pending')",
                params![task_id, timestamp],
            )
            .expect("insert first segment");
        let second_segment = connection.execute(
            "INSERT INTO time_entries
             (id, focus_session_id, task_id, description, started_at, provider, sync_state)
             VALUES ('segment-two', 'focus-one', ?1, '第二段', ?2, 'local', 'pending')",
            params![task_id, timestamp],
        );
        assert!(second_segment.is_err());
    }

    #[test]
    fn task_records_update_links_and_queue_deletion() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        connection
            .execute(
                "INSERT INTO objectives (id, title, status, weight, provider, revision, updated_at)
                 VALUES ('objective-1', '发布心魔', 'active', 1, 'local', 1, ?1)",
                params![now_iso()],
            )
            .expect("insert objective");
        connection
            .execute(
                "INSERT INTO key_results (id, objective_id, title, status, progress, weight, provider, revision, updated_at)
                 VALUES ('kr-1', 'objective-1', '完成任务管理', 'active', 20, 1, 'local', 1, ?1)",
                params![now_iso()],
            )
            .expect("insert key result");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load seeded task");
        let attachment_path =
            std::env::temp_dir().join(format!("xinmo-task-attachment-{}.png", Uuid::new_v4()));
        fs::write(&attachment_path, b"attachment").expect("write attachment fixture");
        connection
            .execute(
                "INSERT INTO task_attachments
                 (id, task_id, kind, mime_type, file_name, local_path, sha256, width, height, source, created_at)
                 VALUES ('attachment-1', ?1, 'image', 'image/png', 'fixture.png', ?2, 'fixture-hash', 1, 1, 'clipboard', ?3)",
                params![task_id, attachment_path.to_string_lossy(), now_iso()],
            )
            .expect("insert attachment fixture");

        let updated = update_task_record(
            &mut connection,
            &task_id,
            DesktopTaskUpdate {
                expected_revision: 1,
                title: "完成任务编辑闭环".into(),
                description: Some("支持离线修改".into()),
                priority: 3,
                due_at: Some("2026-07-31T15:59:59Z".into()),
                planned_start_at: None,
                planned_end_at: None,
                blocked_by_task_ids: None,
                related_task_ids: None,
                estimated_pomodoros: Some(4),
                objective_id: None,
                key_result_id: Some("kr-1".into()),
                project_id: None,
                codex_project_id: None,
            },
        )
        .expect("update task");
        assert_eq!(updated.objective_id.as_deref(), Some("objective-1"));
        assert_eq!(updated.key_result_id.as_deref(), Some("kr-1"));
        assert_eq!(updated.sync_state, "pending");

        let update_payload: String = connection
            .query_row(
                "SELECT payload FROM outbox WHERE event_type = 'task.update'",
                [],
                |row| row.get(0),
            )
            .expect("load update event");
        let update_payload: serde_json::Value =
            serde_json::from_str(&update_payload).expect("parse update event");
        assert_eq!(update_payload["keyResultId"], "kr-1");
        assert_eq!(update_payload["expectedRevision"], 1);

        let plan = update_daily_plan_record(
            &mut connection,
            vec![task_id.clone()],
            Some("完成任务管理闭环".into()),
        )
        .expect("update daily plan");
        assert_eq!(plan.task_ids, vec![task_id.clone()]);
        assert_eq!(plan.sync_state, "pending");
        let plan_events: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE event_type = 'daily_plan.update'",
                [],
                |row| row.get(0),
            )
            .expect("count plan events");
        assert_eq!(plan_events, 1);

        delete_task_record(&mut connection, &task_id, None).expect("delete task");
        assert!(load_task(&connection, &task_id)
            .expect("query task")
            .is_none());
        assert!(!attachment_path.exists());
        let attachment_rows: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM task_attachments WHERE task_id = ?1",
                params![task_id],
                |row| row.get(0),
            )
            .expect("count deleted task attachment rows");
        assert_eq!(attachment_rows, 0);
        assert!(load_daily_plan(&connection)
            .expect("load daily plan")
            .expect("daily plan exists")
            .task_ids
            .is_empty());
        let delete_events: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.delete'",
                [],
                |row| row.get(0),
            )
            .expect("count delete events");
        assert_eq!(delete_events, 1);
        let updated_plan_events: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM outbox WHERE event_type = 'daily_plan.update'",
                [],
                |row| row.get(0),
            )
            .expect("count updated plan events");
        assert_eq!(updated_plan_events, 2);
    }

    #[test]
    fn saving_a_daily_plan_replaces_its_conflicted_event_with_revision_guards() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.base_revision", "42").expect("set base revision");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load seeded task");
        update_daily_plan_record(
            &mut connection,
            vec![task_id.clone()],
            Some("保留这项任务".into()),
        )
        .expect("save initial plan");
        let old_event_id: String = connection
            .query_row(
                "SELECT event_id FROM outbox WHERE event_type = 'daily_plan.update'",
                [],
                |row| row.get(0),
            )
            .expect("load initial event");
        connection
            .execute(
                "UPDATE outbox SET status = 'conflict',
                   last_error = 'XINMO_REVISION_CONFLICT: 服务端状态已更新'
                 WHERE event_id = ?1",
                params![old_event_id],
            )
            .expect("mark event conflicted");
        connection
            .execute("UPDATE daily_plans SET sync_state = 'conflict'", [])
            .expect("mark plan conflicted");

        let saved = update_daily_plan_record(
            &mut connection,
            vec![task_id.clone()],
            Some("保留这项任务".into()),
        )
        .expect("resave conflicted plan");

        assert_eq!(saved.task_ids, vec![task_id]);
        assert_eq!(saved.sync_state, "pending");
        let (event_id, status, base_revision, payload): (String, String, i64, String) = connection
            .query_row(
                "SELECT event_id, status, base_revision, payload FROM outbox
                 WHERE event_type = 'daily_plan.update'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .expect("load replacement event");
        assert_ne!(event_id, old_event_id);
        assert_eq!(status, "pending");
        assert_eq!(base_revision, 0);
        let payload = serde_json::from_str::<Value>(&payload).expect("parse plan payload");
        assert_eq!(payload["taskIds"], json!([saved.task_ids[0]]));
        assert_eq!(payload["note"], "保留这项任务");
        assert_eq!(payload["expectedRevision"], saved.revision - 1);
    }

    #[test]
    fn deleting_a_feishu_task_queues_a_confirmed_remote_delete() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load seeded task");
        connection
            .execute(
                "UPDATE tasks SET provider = 'feishu', sync_state = 'synced' WHERE id = ?1",
                params![task_id],
            )
            .expect("mark task as Feishu-owned");

        delete_task_record(&mut connection, &task_id, None).expect("delete Feishu task");

        assert!(load_task(&connection, &task_id)
            .expect("query task")
            .is_none());
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM hidden_tasks WHERE task_id = ?1",
                    params![task_id],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0,
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.delete'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1,
        );
        let payload: String = connection
            .query_row(
                "SELECT payload FROM outbox WHERE event_type = 'task.delete'",
                [],
                |row| row.get(0),
            )
            .expect("load Feishu delete event");
        let payload: serde_json::Value =
            serde_json::from_str(&payload).expect("parse Feishu delete event");
        assert_eq!(payload["taskId"], task_id);
        assert_eq!(payload["confirmed"], true);
        assert_eq!(payload["expectedRevision"], 1);
    }

    #[test]
    fn deleting_a_conflicted_task_replaces_stale_events_with_an_authoritative_delete() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("load seeded task");
        connection
            .execute(
                "UPDATE tasks SET provider = 'feishu', revision = 9, sync_state = 'conflict' WHERE id = ?1",
                params![task_id],
            )
            .expect("mark task conflicted");
        let plan_date = today_key();
        connection
            .execute(
                "INSERT INTO daily_plans (date, task_ids, note, revision, updated_at, sync_state)
                 VALUES (?1, ?2, '冲突计划', 4, ?3, 'conflict')",
                params![
                    plan_date,
                    serde_json::to_string(&vec![task_id.clone()]).unwrap(),
                    now_iso()
                ],
            )
            .expect("insert conflicted daily plan");
        for (event_id, event_type, payload, status) in [
            (
                "stale-update",
                "task.update",
                json!({ "taskId": task_id, "title": "旧标题" }),
                "conflict",
            ),
            (
                "stale-create",
                "task.create",
                json!({ "clientTaskId": task_id }),
                "pending",
            ),
            (
                "unrelated-update",
                "task.update",
                json!({ "taskId": "other-task" }),
                "conflict",
            ),
            (
                "unrelated-time",
                "time.stop",
                json!({ "taskId": task_id, "timeEntryId": "time-1" }),
                "conflict",
            ),
        ] {
            connection
                .execute(
                    "INSERT INTO outbox (event_id, event_type, payload, created_at, base_revision, status)
                     VALUES (?1, ?2, ?3, ?4, 8, ?5)",
                    params![event_id, event_type, payload.to_string(), now_iso(), status],
                )
                .expect("insert old outbox event");
        }

        delete_task_record(&mut connection, &task_id, None).expect("delete conflicted task");

        assert!(load_task(&connection, &task_id)
            .expect("query deleted task")
            .is_none());
        let plan = load_daily_plan(&connection)
            .expect("load daily plan")
            .expect("daily plan exists");
        assert!(plan.task_ids.is_empty());
        assert_eq!(plan.sync_state, "conflict");
        assert_eq!(plan.revision, 4);
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_id IN ('stale-update', 'stale-create')",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0,
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_id IN ('unrelated-update', 'unrelated-time')",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            2,
        );
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'daily_plan.update'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0,
        );
        let (status, payload): (String, String) = connection
            .query_row(
                "SELECT status, payload FROM outbox WHERE event_type = 'task.delete'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("load authoritative delete event");
        let payload = serde_json::from_str::<Value>(&payload).expect("parse delete payload");
        assert_eq!(status, "pending");
        assert_eq!(payload["taskId"], task_id);
        assert_eq!(payload["confirmed"], true);
        assert!(payload.get("expectedRevision").is_none());
    }

    #[test]
    fn supervision_schedule_requires_confirmation_and_queues_a_complete_deployment() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.base_revision", "42")
            .expect("seed unrelated observer revision");
        let input = || SupervisionScheduleUpdate {
            timezone: "Asia/Shanghai".into(),
            agent_id: "main".into(),
            channel: "last".into(),
            to: Some("chat-42".into()),
            account: None,
            slots: vec![
                SupervisionScheduleSlotInput {
                    id: "morning".into(),
                    enabled: true,
                    cron: "30 8 * * *".into(),
                },
                SupervisionScheduleSlotInput {
                    id: "checkin".into(),
                    enabled: true,
                    cron: "0 14 * * *".into(),
                },
                SupervisionScheduleSlotInput {
                    id: "evening".into(),
                    enabled: false,
                    cron: "30 21 * * *".into(),
                },
                SupervisionScheduleSlotInput {
                    id: "companion".into(),
                    enabled: true,
                    cron: "3 15 * * *".into(),
                },
            ],
        };

        assert!(update_supervision_schedule_record(&mut connection, input(), false).is_err());
        let schedule = update_supervision_schedule_record(&mut connection, input(), true)
            .expect("queue supervision schedule");
        assert_eq!(schedule.revision, 1);
        assert_eq!(schedule.sync_state, "pending");
        assert_eq!(schedule.to.as_deref(), Some("chat-42"));

        let (event, base_revision): (String, i64) = connection
            .query_row(
                "SELECT payload, base_revision FROM outbox WHERE event_type = 'supervision_schedule.apply'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("load schedule event");
        let event: serde_json::Value = serde_json::from_str(&event).expect("parse schedule event");
        assert_eq!(base_revision, 0);
        assert_eq!(event["confirmed"], true);
        assert_eq!(event["expectedRevision"], 0);
        assert_eq!(event["slots"].as_array().map(Vec::len), Some(4));
        assert_eq!(event["slots"][3]["id"], "companion");
    }

    #[test]
    fn manual_acceptance_atomically_updates_task_and_queues_audited_event() {
        let mut connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let task_id: String = connection
            .query_row("SELECT id FROM tasks LIMIT 1", [], |row| row.get(0))
            .expect("seeded task");
        connection
            .execute(
                "UPDATE tasks SET codex_thread_id = '019f7487-788d-71c1-b883-2a65c3c78274',
                   workflow_state = 'defining', sync_state = 'synced' WHERE id = ?1",
                params![task_id],
            )
            .expect("prepare workflow task");
        connection
            .execute("DELETE FROM outbox", [])
            .expect("clear outbox");

        let unconfirmed = accept_task_record(
            &mut connection,
            &task_id,
            Some("线下验收".into()),
            true,
            false,
            None,
            None,
        );
        assert!(matches!(unconfirmed, Err(ref message) if message.contains("明确确认")));

        let stale = accept_task_record(
            &mut connection,
            &task_id,
            Some("旧确认框".into()),
            true,
            true,
            Some(999),
            None,
        );
        assert!(matches!(stale, Err(ref message) if message.contains("重新检查")));
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.record_manual_acceptance'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            0,
        );

        let accepted = accept_task_record(
            &mut connection,
            &task_id,
            Some("线下验收".into()),
            true,
            true,
            None,
            None,
        )
        .expect("record manual acceptance");
        assert_eq!(accepted.status, "completed");
        assert_eq!(accepted.workflow_state.as_deref(), Some("accepted"));
        assert_eq!(accepted.completed_at, accepted.accepted_at);
        assert_eq!(accepted.acceptance_source.as_deref(), Some("manual"));
        assert_eq!(accepted.acceptance_note.as_deref(), Some("线下验收"));
        assert_eq!(accepted.acceptance_history.len(), 1);
        assert_eq!(
            accepted.acceptance_history[0]["previousWorkflowState"],
            "defining"
        );
        let (event_type, payload): (String, String) = connection
            .query_row(
                "SELECT event_type, payload FROM outbox WHERE event_type = 'task.record_manual_acceptance'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("queued acceptance event");
        let payload = serde_json::from_str::<Value>(&payload).expect("parse acceptance event");
        assert_eq!(event_type, "task.record_manual_acceptance");
        assert_eq!(payload["confirmed"], true);
        assert_eq!(payload["acceptanceNote"], "线下验收");

        let duplicate = accept_task_record(&mut connection, &task_id, None, true, true, None, None)
            .expect("duplicate acceptance is idempotent");
        assert_eq!(duplicate.revision, accepted.revision);
        assert_eq!(duplicate.acceptance_history.len(), 1);
        assert_eq!(
            connection
                .query_row(
                    "SELECT COUNT(*) FROM outbox WHERE event_type = 'task.record_manual_acceptance'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap(),
            1,
        );
    }

    #[test]
    fn legacy_three_slot_schedule_gains_a_disabled_companion_slot() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        let mut legacy = default_supervision_schedule(&connection).expect("default schedule");
        legacy.slots.retain(|slot| slot.id != "companion");
        let payload = serde_json::to_string(&legacy).expect("serialize legacy schedule");
        connection
            .execute(
                "INSERT INTO supervision_schedules (id, payload, revision, updated_at, sync_state)
                 VALUES ('default', ?1, 7, ?2, 'synced')",
                params![payload, now_iso()],
            )
            .expect("insert legacy schedule");

        let upgraded = load_supervision_schedule(&connection).expect("load upgraded schedule");
        assert_eq!(upgraded.slots.len(), 4);
        let companion = upgraded
            .slots
            .iter()
            .find(|slot| slot.id == "companion")
            .expect("companion slot");
        assert!(!companion.enabled);
        assert_eq!(companion.cron, "3 15 * * *");
        assert_eq!(upgraded.revision, 7);
    }
}

fn backup_database_before_v3(data_dir: &PathBuf) -> std::io::Result<()> {
    let marker = data_dir.join("sync-v3-backup.done");
    if marker.exists() {
        return Ok(());
    }
    let database = data_dir.join("xinmo.sqlite3");
    if !database.exists() {
        fs::write(marker, "fresh-database")?;
        return Ok(());
    }
    let timestamp = Utc::now().format("%Y%m%dT%H%M%SZ");
    let backup_name = format!("xinmo.sqlite3.pre-v3-{timestamp}.bak");
    fs::copy(&database, data_dir.join(&backup_name))?;
    for suffix in ["-wal", "-shm"] {
        let source = PathBuf::from(format!("{}{}", database.display(), suffix));
        if source.exists() {
            fs::copy(&source, data_dir.join(format!("{backup_name}{suffix}")))?;
        }
    }
    fs::write(marker, backup_name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());

    builder
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                configure_pet_panel(app.handle())?;
            }

            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            if data_dir.join("ai-events/xinmo-ai-hooks.cjs").exists() {
                if let Err(error) = ai_hook_helper(app.handle()) { eprintln!("无法更新已安装的 AI 钩子：{error}"); }
            }
            backup_database_before_v3(&data_dir)?;
            let stale_captures = app.path().app_cache_dir()?.join("captures");
            if stale_captures.exists() {
                fs::remove_dir_all(&stale_captures)?;
            }
            let mut connection = Connection::open(data_dir.join("xinmo.sqlite3"))?;
            init_database(&connection).map_err(std::io::Error::other)?;
            let _ = sync_legacy_codex_projects(&connection);
            let pomodoro =
                restore_pomodoro_runtime(&mut connection).map_err(std::io::Error::other)?;
            app.manage(AppState {
                db: Mutex::new(connection),
                sync_gate: tokio::sync::Mutex::new(()),
                codex: CodexController::new(app.handle().clone()),
                pomodoro: Mutex::new(pomodoro),
                capture_generation: AtomicU64::new(0),
                capture_active: AtomicBool::new(false),
                capture_countdown_seconds: AtomicI64::new(0),
                capture_permission_requested: AtomicBool::new(false),
                capture_failure_notified: AtomicBool::new(false),
            });
            build_tray(app)?;
            spawn_pomodoro_ticker(app.handle().clone());
            spawn_supervision_scheduler(app.handle().clone());
            sync::spawn_sync_scheduler(app.handle().clone());
            // 桌宠窗默认隐藏；仅当用户在设置里开启过才在启动时显示。
            let pet_enabled = {
                let state = app.state::<AppState>();
                let value = state
                    .db
                    .lock()
                    .ok()
                    .and_then(|connection| setting(&connection, "pet.enabled").ok().flatten());
                value.as_deref() == Some("true")
            };
            apply_pet_visibility(app.handle(), pet_enabled);
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard_state,
            get_trend_stats,
            save_data_sources,
            create_objective,
            create_key_result,
            delete_objective,
            delete_key_result,
            create_task,
            save_task_image_attachment,
            capture_inbox_item,
            promote_inbox_item,
            archive_inbox_item,
            restore_inbox_item,
            accept_daily_candidates,
            dismiss_daily_candidates,
            refresh_daily_candidates,
            create_project,
            update_daily_plan,
            update_task,
            delete_task,
            toggle_task,
            accept_task,
            start_focus_session,
            pause_focus_session,
            resume_focus_session,
            end_focus_session,
            end_legacy_time_entry,
            convert_legacy_time_entry,
            update_supervision,
            get_pet_enabled,
            set_pet_enabled,
            set_pet_temporarily_hidden,
            update_supervision_schedule,
            refresh_supervision_schedule,
            schedule_supervision_capture,
            test_supervision_capture,
            cancel_supervision_capture,
            get_screen_capture_permission,
            request_screen_capture_permission,
            open_screen_capture_settings,
            open_external_url,
            open_codex_thread,
            confirm_ai_session,
            install_ai_hooks,
            open_claude_task,
            open_claude_session,
            open_codex_planning,
            connect_codex_controller,
            register_codex_project,
            save_codex_task_definition,
            start_codex_planning,
            start_codex_task,
            steer_codex_task,
            interrupt_codex_task,
            request_codex_changes,
            respond_codex_request,
            sync::get_sync_config,
            sync::save_sync_config,
            sync::test_companion_chat,
            sync::sync_now,
            sync::list_sync_issues,
            sync::list_sync_recovery,
            sync::resolve_sync_issue,
            sync::improve_task_draft,
            vision::get_vision_config,
            vision::save_vision_config,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Xinmo desktop");
}

use std::{
    collections::{HashMap, HashSet},
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use chrono::Utc;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug)]
struct TaskBinding {
    task_id: String,
    title: String,
    mode: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexTaskRuntime {
    pub(crate) task_id: String,
    pub(crate) state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) mode: Option<String>,
    pub(crate) updated_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) thread_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) turn_id: Option<String>,
    pub(crate) plan: Vec<Value>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexPendingRequest {
    pub(crate) id: String,
    pub(crate) task_id: String,
    pub(crate) thread_id: String,
    pub(crate) turn_id: String,
    pub(crate) kind: String,
    pub(crate) summary: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) questions: Vec<CodexPendingQuestion>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexPendingQuestion {
    pub(crate) id: String,
    pub(crate) prompt: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) options: Vec<String>,
    pub(crate) secret: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodexControllerSnapshot {
    pub(crate) status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) binary_path: Option<String>,
    pub(crate) runtimes: Vec<CodexTaskRuntime>,
    pub(crate) pending_requests: Vec<CodexPendingRequest>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct CodexProjectWorkspace {
    pub(crate) name: String,
    pub(crate) workspace_path: PathBuf,
}

#[derive(Clone, Debug)]
struct ControllerStatus {
    status: String,
    detail: Option<String>,
    binary_path: Option<String>,
}

impl Default for ControllerStatus {
    fn default() -> Self {
        Self {
            status: "offline".into(),
            detail: None,
            binary_path: None,
        }
    }
}

type ResponseSender = mpsc::Sender<Result<Value, String>>;

#[derive(Clone)]
pub(crate) struct CodexController {
    app: AppHandle,
    status: Arc<Mutex<ControllerStatus>>,
    bindings: Arc<Mutex<HashMap<String, TaskBinding>>>,
    runtimes: Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    pending_responses: Arc<Mutex<HashMap<u64, ResponseSender>>>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    child: Arc<Mutex<Option<Child>>>,
    start_gate: Arc<Mutex<()>>,
    next_request_id: Arc<AtomicU64>,
}

impl CodexController {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self {
            app,
            status: Arc::new(Mutex::new(ControllerStatus::default())),
            bindings: Arc::new(Mutex::new(HashMap::new())),
            runtimes: Arc::new(Mutex::new(HashMap::new())),
            pending_requests: Arc::new(Mutex::new(HashMap::new())),
            pending_responses: Arc::new(Mutex::new(HashMap::new())),
            stdin: Arc::new(Mutex::new(None)),
            child: Arc::new(Mutex::new(None)),
            start_gate: Arc::new(Mutex::new(())),
            next_request_id: Arc::new(AtomicU64::new(1)),
        }
    }

    pub(crate) fn snapshot(&self) -> CodexControllerSnapshot {
        snapshot_from_parts(&self.status, &self.runtimes, &self.pending_requests)
    }

    pub(crate) fn register_binding_with_mode(
        &self,
        task_id: &str,
        title: &str,
        thread_id: &str,
        mode: &str,
    ) {
        if let Ok(mut bindings) = self.bindings.lock() {
            bindings.insert(
                thread_id.to_string(),
                TaskBinding {
                    task_id: task_id.to_string(),
                    title: title.to_string(),
                    mode: mode.to_string(),
                },
            );
        }
    }

    pub(crate) fn register_bindings<I>(&self, values: I)
    where
        I: IntoIterator<Item = (String, String, String, String)>,
    {
        if let Ok(mut bindings) = self.bindings.lock() {
            bindings.clear();
            for (task_id, title, thread_id, mode) in values {
                bindings.insert(
                    thread_id,
                    TaskBinding {
                        task_id,
                        title,
                        mode,
                    },
                );
            }
        }
    }

    pub(crate) fn clear_runtime(&self, task_id: &str) {
        if let Ok(mut values) = self.runtimes.lock() {
            values.remove(task_id);
        }
        if let Ok(mut values) = self.pending_requests.lock() {
            values.retain(|_, request| request.task_id != task_id);
        }
        emit_snapshot(
            &self.app,
            &self.status,
            &self.runtimes,
            &self.pending_requests,
        );
    }

    pub(crate) fn set_runtime(
        &self,
        task_id: &str,
        thread_id: Option<&str>,
        turn_id: Option<&str>,
        state: &str,
        detail: Option<String>,
    ) {
        set_runtime_and_emit(
            &self.app,
            &self.status,
            &self.runtimes,
            &self.pending_requests,
            task_id,
            thread_id,
            turn_id,
            state,
            detail,
            None,
        );
    }

    pub(crate) fn set_runtime_mode(
        &self,
        task_id: &str,
        thread_id: Option<&str>,
        turn_id: Option<&str>,
        state: &str,
        detail: Option<String>,
        mode: &str,
    ) {
        set_runtime_and_emit(
            &self.app,
            &self.status,
            &self.runtimes,
            &self.pending_requests,
            task_id,
            thread_id,
            turn_id,
            state,
            detail,
            Some(mode),
        );
    }

    pub(crate) fn ensure_connected(&self) -> Result<(), String> {
        let _guard = self
            .start_gate
            .lock()
            .map_err(|_| "Codex 控制器启动锁不可用".to_string())?;
        if self
            .stdin
            .lock()
            .map_err(|_| "Codex 控制器输入锁不可用".to_string())?
            .is_some()
        {
            return Ok(());
        }
        // A previous reader may have observed EOF and cleared stdin while the
        // child handle was still present. Reap that stale process before
        // starting the single replacement owned by this controller.
        self.shutdown_process();

        set_controller_status(
            &self.app,
            &self.status,
            &self.runtimes,
            &self.pending_requests,
            "connecting",
            Some("正在启动本地 Codex App Server".into()),
            None,
        );
        let binary = match discover_codex_binary() {
            Ok(binary) => binary,
            Err(error) => {
                set_controller_status(
                    &self.app,
                    &self.status,
                    &self.runtimes,
                    &self.pending_requests,
                    "error",
                    Some(error.clone()),
                    None,
                );
                return Err(error);
            }
        };
        let mut child = match codex_command(&binary)
            .args(["app-server", "--stdio"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
        {
            Ok(child) => child,
            Err(source) => {
                let error = format!("无法启动 Codex App Server: {source}");
                set_controller_status(
                    &self.app,
                    &self.status,
                    &self.runtimes,
                    &self.pending_requests,
                    "error",
                    Some(error.clone()),
                    Some(binary.to_string_lossy().into_owned()),
                );
                return Err(error);
            }
        };
        let Some(stdin) = child.stdin.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Codex App Server 没有提供标准输入".to_string());
        };
        let Some(stdout) = child.stdout.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Codex App Server 没有提供标准输出".to_string());
        };
        let stderr = child.stderr.take();

        *self
            .stdin
            .lock()
            .map_err(|_| "Codex 控制器输入锁不可用".to_string())? = Some(stdin);
        *self
            .child
            .lock()
            .map_err(|_| "Codex 控制器进程锁不可用".to_string())? = Some(child);

        spawn_stdout_reader(
            stdout,
            self.app.clone(),
            Arc::clone(&self.status),
            Arc::clone(&self.bindings),
            Arc::clone(&self.runtimes),
            Arc::clone(&self.pending_requests),
            Arc::clone(&self.pending_responses),
            Arc::clone(&self.stdin),
        );
        if let Some(stderr) = stderr {
            thread::spawn(move || {
                // Drain stderr so the child can never block on a full pipe. Do not
                // persist it because model/provider diagnostics may contain paths.
                for line in BufReader::new(stderr).lines() {
                    if line.is_err() {
                        break;
                    }
                }
            });
        }

        let initialized = self.request_connected(
            "initialize",
            json!({
                "clientInfo": {
                    "name": "xinmo-desktop",
                    "title": "Xinmo Desktop",
                    "version": env!("CARGO_PKG_VERSION")
                },
                "capabilities": { "experimentalApi": true }
            }),
        );
        if let Err(error) = initialized {
            self.shutdown_process();
            set_controller_status(
                &self.app,
                &self.status,
                &self.runtimes,
                &self.pending_requests,
                "error",
                Some(error.clone()),
                Some(binary.to_string_lossy().into_owned()),
            );
            return Err(error);
        }
        if let Err(error) = self.send_notification("initialized", None) {
            self.shutdown_process();
            set_controller_status(
                &self.app,
                &self.status,
                &self.runtimes,
                &self.pending_requests,
                "error",
                Some(error.clone()),
                Some(binary.to_string_lossy().into_owned()),
            );
            return Err(error);
        }
        set_controller_status(
            &self.app,
            &self.status,
            &self.runtimes,
            &self.pending_requests,
            "connected",
            Some("本地 Codex App Server 已连接".into()),
            Some(binary.to_string_lossy().into_owned()),
        );
        Ok(())
    }

    pub(crate) fn start_thread(&self, cwd: &Path) -> Result<String, String> {
        self.ensure_connected()?;
        let result = self.request_connected("thread/start", thread_start_params(cwd))?;
        result
            .pointer("/thread/id")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "Codex thread/start 响应缺少 thread.id".to_string())
    }

    pub(crate) fn list_projects(&self) -> Result<Vec<CodexProjectWorkspace>, String> {
        self.ensure_connected()?;
        let mut cursor: Option<String> = None;
        let mut workspaces = Vec::new();
        let mut seen_paths = HashSet::new();
        for _ in 0..100 {
            let result =
                self.request_connected("project/list", json!({ "cursor": cursor, "limit": 100 }))?;
            for workspace in project_workspaces_from_response(&result) {
                if seen_paths.insert(workspace.workspace_path.clone()) {
                    workspaces.push(workspace);
                }
            }
            cursor = result
                .get("nextCursor")
                .and_then(Value::as_str)
                .map(str::to_string);
            if cursor.is_none() {
                return Ok(workspaces);
            }
        }
        Err("Codex project/list 分页超过安全上限".into())
    }

    pub(crate) fn resume_thread(&self, thread_id: &str, cwd: &Path) -> Result<(), String> {
        self.ensure_connected()?;
        self.request_connected("thread/resume", thread_resume_params(thread_id, cwd))?;
        Ok(())
    }

    pub(crate) fn start_turn(
        &self,
        thread_id: &str,
        prompt: &str,
        local_images: &[PathBuf],
    ) -> Result<String, String> {
        self.ensure_connected()?;
        let result = self.request_connected(
            "turn/start",
            turn_start_params(thread_id, prompt, local_images)?,
        )?;
        result
            .pointer("/turn/id")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "Codex turn/start 响应缺少 turn.id".to_string())
    }

    pub(crate) fn steer_turn(
        &self,
        thread_id: &str,
        turn_id: &str,
        prompt: &str,
    ) -> Result<(), String> {
        self.ensure_connected()?;
        self.request_connected(
            "turn/steer",
            json!({
                "threadId": thread_id,
                "expectedTurnId": turn_id,
                "input": [{ "type": "text", "text": prompt }]
            }),
        )?;
        Ok(())
    }

    pub(crate) fn interrupt_turn(&self, thread_id: &str, turn_id: &str) -> Result<(), String> {
        self.ensure_connected()?;
        self.request_connected(
            "turn/interrupt",
            json!({ "threadId": thread_id, "turnId": turn_id }),
        )?;
        Ok(())
    }

    pub(crate) fn active_turn(&self, task_id: &str) -> Option<(String, String)> {
        self.runtimes.lock().ok().and_then(|values| {
            let runtime = values.get(task_id)?;
            Some((runtime.thread_id.clone()?, runtime.turn_id.clone()?))
        })
    }

    pub(crate) fn respond_pending(
        &self,
        request_id: &str,
        decision: Option<&str>,
        answers: HashMap<String, Vec<String>>,
    ) -> Result<(), String> {
        let pending = self
            .pending_requests
            .lock()
            .map_err(|_| "Codex 审批队列不可用".to_string())?
            .get(request_id)
            .cloned()
            .ok_or_else(|| "这条 Codex 请求已经处理或失效".to_string())?;
        let result = match pending.kind.as_str() {
            "command" | "file_change" => {
                let decision = decision.ok_or_else(|| "请选择批准或拒绝".to_string())?;
                if !["accept", "acceptForSession", "decline", "cancel"].contains(&decision) {
                    return Err("不支持的 Codex 审批决定".into());
                }
                json!({ "decision": decision })
            }
            "user_input" => {
                if answers.is_empty() {
                    return Err("请输入给 Codex 的回答".into());
                }
                let mapped = answers
                    .into_iter()
                    .map(|(id, values)| (id, json!({ "answers": values })))
                    .collect::<serde_json::Map<_, _>>();
                json!({ "answers": mapped })
            }
            _ => return Err("暂不支持处理这类 Codex 请求".into()),
        };
        let removed = self
            .pending_requests
            .lock()
            .map_err(|_| "Codex 审批队列不可用".to_string())?
            .remove(request_id)
            .ok_or_else(|| "这条 Codex 请求已经处理或失效".to_string())?;
        if let Err(error) = self.send_server_response(request_id, result) {
            if let Ok(mut values) = self.pending_requests.lock() {
                values.insert(request_id.to_string(), removed);
            }
            return Err(error);
        }
        self.set_runtime(
            &pending.task_id,
            Some(&pending.thread_id),
            Some(&pending.turn_id),
            "running",
            Some("请求已处理，Codex 继续执行".into()),
        );
        Ok(())
    }

    fn request_connected(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_request_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = mpsc::channel();
        self.pending_responses
            .lock()
            .map_err(|_| "Codex 响应队列不可用".to_string())?
            .insert(id, sender);
        if let Err(error) =
            self.send_value(&json!({ "method": method, "id": id, "params": params }))
        {
            if let Ok(mut pending) = self.pending_responses.lock() {
                pending.remove(&id);
            }
            return Err(error);
        }
        match receiver.recv_timeout(REQUEST_TIMEOUT) {
            Ok(result) => result,
            Err(_) => {
                if let Ok(mut pending) = self.pending_responses.lock() {
                    pending.remove(&id);
                }
                Err(format!("Codex 请求超时: {method}"))
            }
        }
    }

    fn send_notification(&self, method: &str, params: Option<Value>) -> Result<(), String> {
        let mut value = json!({ "method": method });
        if let Some(params) = params {
            value["params"] = params;
        }
        self.send_value(&value)
    }

    fn send_server_response(&self, request_id: &str, result: Value) -> Result<(), String> {
        let id = serde_json::from_str::<Value>(request_id)
            .unwrap_or_else(|_| Value::String(request_id.to_string()));
        self.send_value(&json!({ "id": id, "result": result }))
    }

    fn send_value(&self, value: &Value) -> Result<(), String> {
        let mut guard = self
            .stdin
            .lock()
            .map_err(|_| "Codex 控制器输入锁不可用".to_string())?;
        let stdin = guard
            .as_mut()
            .ok_or_else(|| "Codex App Server 尚未连接".to_string())?;
        serde_json::to_writer(&mut *stdin, value)
            .map_err(|error| format!("无法编码 Codex 请求: {error}"))?;
        stdin
            .write_all(b"\n")
            .and_then(|_| stdin.flush())
            .map_err(|error| format!("无法发送 Codex 请求: {error}"))
    }

    fn shutdown_process(&self) {
        if let Ok(mut stdin) = self.stdin.lock() {
            stdin.take();
        }
        if let Ok(mut child) = self.child.lock() {
            if let Some(process) = child.as_mut() {
                let _ = process.kill();
                let _ = process.wait();
            }
            child.take();
        }
    }
}

fn thread_start_params(cwd: &Path) -> Value {
    json!({
        "cwd": cwd,
        "approvalPolicy": "on-request",
        "approvalsReviewer": "user",
        "sandbox": "workspace-write"
    })
}

fn thread_resume_params(thread_id: &str, cwd: &Path) -> Value {
    json!({
        "threadId": thread_id,
        "cwd": cwd,
        "approvalPolicy": "on-request",
        "approvalsReviewer": "user",
        "sandbox": "workspace-write"
    })
}

fn turn_start_params(
    thread_id: &str,
    prompt: &str,
    local_images: &[PathBuf],
) -> Result<Value, String> {
    let mut input = vec![json!({ "type": "text", "text": prompt })];
    for path in local_images {
        let path = path
            .to_str()
            .ok_or_else(|| "图片附件路径不是有效文本".to_string())?;
        input.push(json!({ "type": "localImage", "path": path }));
    }
    Ok(json!({ "threadId": thread_id, "input": input }))
}

fn project_workspaces_from_response(result: &Value) -> Vec<CodexProjectWorkspace> {
    let Some(projects) = result.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };
    projects
        .iter()
        .flat_map(|project| {
            let project_name = project
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .unwrap_or("Codex 项目");
            let roots = project
                .get("roots")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let multiple_roots = roots.len() > 1;
            roots.into_iter().filter_map(move |root| {
                let path = root.get("path").and_then(Value::as_str)?.trim();
                if path.is_empty() {
                    return None;
                }
                let workspace_path = PathBuf::from(path);
                let name = if multiple_roots {
                    let root_name = workspace_path
                        .file_name()
                        .and_then(|value| value.to_str())
                        .unwrap_or(path);
                    format!("{project_name} · {root_name}")
                } else {
                    project_name.to_string()
                };
                Some(CodexProjectWorkspace {
                    name,
                    workspace_path,
                })
            })
        })
        .collect()
}

impl Drop for CodexController {
    fn drop(&mut self) {
        if Arc::strong_count(&self.child) == 1 {
            self.shutdown_process();
        }
    }
}

fn spawn_stdout_reader(
    stdout: impl std::io::Read + Send + 'static,
    app: AppHandle,
    status: Arc<Mutex<ControllerStatus>>,
    bindings: Arc<Mutex<HashMap<String, TaskBinding>>>,
    runtimes: Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    pending_responses: Arc<Mutex<HashMap<u64, ResponseSender>>>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
) {
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else {
                break;
            };
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if handle_client_response(&message, &pending_responses) {
                continue;
            }
            if let Some(method) = message.get("method").and_then(Value::as_str) {
                let params = message.get("params").cloned().unwrap_or_else(|| json!({}));
                if message.get("id").is_some() {
                    handle_server_request(
                        &app,
                        &status,
                        &bindings,
                        &runtimes,
                        &pending_requests,
                        &stdin,
                        message.get("id").cloned().unwrap_or(Value::Null),
                        method,
                        &params,
                    );
                } else {
                    handle_notification(
                        &app,
                        &status,
                        &bindings,
                        &runtimes,
                        &pending_requests,
                        method,
                        &params,
                    );
                }
            }
        }
        if let Ok(mut value) = stdin.lock() {
            value.take();
        }
        if let Ok(mut values) = pending_responses.lock() {
            for (_, sender) in values.drain() {
                let _ = sender.send(Err("Codex App Server 连接已结束".into()));
            }
        }
        set_controller_status(
            &app,
            &status,
            &runtimes,
            &pending_requests,
            "error",
            Some("Codex App Server 连接已结束".into()),
            None,
        );
    });
}

fn handle_client_response(
    message: &Value,
    pending_responses: &Arc<Mutex<HashMap<u64, ResponseSender>>>,
) -> bool {
    let Some(id) = message.get("id").and_then(Value::as_u64) else {
        return false;
    };
    let sender = pending_responses
        .lock()
        .ok()
        .and_then(|mut values| values.remove(&id));
    let Some(sender) = sender else {
        return false;
    };
    let result = if let Some(error) = message.get("error") {
        Err(error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Codex 返回未知错误")
            .to_string())
    } else {
        Ok(message.get("result").cloned().unwrap_or(Value::Null))
    };
    let _ = sender.send(result);
    true
}

#[allow(clippy::too_many_arguments)]
fn handle_server_request(
    app: &AppHandle,
    status: &Arc<Mutex<ControllerStatus>>,
    bindings: &Arc<Mutex<HashMap<String, TaskBinding>>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    id: Value,
    method: &str,
    params: &Value,
) {
    if method == "currentTime/read" {
        let response = json!({
            "id": id,
            "result": { "currentTimeAt": Utc::now().timestamp() }
        });
        let _ = write_to_stdin(stdin, &response);
        return;
    }
    let Some(thread_id) = params.get("threadId").and_then(Value::as_str) else {
        let _ = write_to_stdin(
            stdin,
            &json!({ "id": id, "error": { "code": -32602, "message": "Xinmo cannot correlate this request" } }),
        );
        return;
    };
    let binding = bindings
        .lock()
        .ok()
        .and_then(|values| values.get(thread_id).cloned());
    let Some(binding) = binding else {
        let _ = write_to_stdin(
            stdin,
            &json!({ "id": id, "error": { "code": -32602, "message": "Thread is not owned by Xinmo" } }),
        );
        return;
    };
    let turn_id = params
        .get("turnId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if !turn_id.is_empty() && runtimes.lock().ok().and_then(|values| values.get(&binding.task_id).and_then(|runtime| runtime.turn_id.clone())).is_some_and(|current| current != turn_id) {
        let _ = write_to_stdin(stdin, &json!({ "id": id, "error": { "code": -32602, "message": "Request belongs to an obsolete turn" } }));
        return;
    }
    let (kind, summary, questions) = match method {
        "item/commandExecution/requestApproval" => (
            "command",
            redact_summary(
                params
                    .get("command")
                    .and_then(Value::as_str)
                    .or_else(|| params.get("reason").and_then(Value::as_str))
                    .unwrap_or("Codex 请求执行命令"),
            ),
            Vec::new(),
        ),
        "item/fileChange/requestApproval" => (
            "file_change",
            redact_summary(
                params
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or("Codex 请求修改文件"),
            ),
            Vec::new(),
        ),
        "item/tool/requestUserInput" => (
            "user_input",
            "Codex 等待你的输入".into(),
            pending_questions(params),
        ),
        _ => {
            let _ = write_to_stdin(
                stdin,
                &json!({ "id": id, "error": { "code": -32601, "message": "Xinmo does not support this server request" } }),
            );
            return;
        }
    };
    let request_id = serde_json::to_string(&id).unwrap_or_else(|_| "null".into());
    let pending = CodexPendingRequest {
        id: request_id.clone(),
        task_id: binding.task_id.clone(),
        thread_id: thread_id.to_string(),
        turn_id: turn_id.clone(),
        kind: kind.into(),
        summary,
        questions,
    };
    if let Ok(mut values) = pending_requests.lock() {
        values.insert(request_id, pending);
    }
    set_runtime_and_emit(
        app,
        status,
        runtimes,
        pending_requests,
        &binding.task_id,
        Some(thread_id),
        Some(&turn_id),
        if kind == "user_input" {
            "waiting_input"
        } else {
            "waiting_approval"
        },
        Some(if kind == "user_input" {
            "Codex 等待你的输入".into()
        } else {
            "Codex 等待你的审批".into()
        }),
        Some(&binding.mode),
    );
}

fn handle_notification(
    app: &AppHandle,
    status: &Arc<Mutex<ControllerStatus>>,
    bindings: &Arc<Mutex<HashMap<String, TaskBinding>>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    method: &str,
    params: &Value,
) {
    let Some(thread_id) = params.get("threadId").and_then(Value::as_str) else {
        return;
    };
    let binding = bindings
        .lock()
        .ok()
        .and_then(|values| values.get(thread_id).cloned());
    let Some(binding) = binding else {
        return;
    };
    let turn_id = params
        .pointer("/turn/id")
        .or_else(|| params.get("turnId"))
        .and_then(Value::as_str);
    if method != "turn/started" && turn_id.is_some_and(|id| runtimes.lock().ok().and_then(|values| values.get(&binding.task_id).and_then(|item| item.turn_id.clone())).is_some_and(|current| current != id)) { return; }
    match method {
        "turn/plan/updated" => {
            if let Ok(mut values) = runtimes.lock() {
                if let Some(runtime) = values.get_mut(&binding.task_id) {
                    runtime.plan = params.get("plan").and_then(Value::as_array).map(|plan| plan.iter().take(20).filter_map(|item| {
                        let step = item.get("step")?.as_str()?.chars().take(250).collect::<String>();
                        let status = item.get("status")?.as_str()?;
                        matches!(status, "pending" | "in_progress" | "completed").then(|| json!({"step": step, "status": status}))
                    }).collect()).unwrap_or_default();
                    runtime.updated_at = Utc::now().to_rfc3339();
                }
            }
            emit_snapshot(app, status, runtimes, pending_requests);
        }
        "serverRequest/resolved" => {
            if let Some(id) = params.get("requestId") {
                let key = serde_json::to_string(id).unwrap_or_default();
                let removed = pending_requests.lock().ok().and_then(|mut values| {
                    if values.get(&key).is_some_and(|request| request.thread_id == thread_id && turn_id.is_none_or(|turn| request.turn_id == turn)) { values.remove(&key) } else { None }
                });
                if removed.is_some() {
                    let waiting = pending_requests.lock().ok().is_some_and(|values| values.values().any(|request| request.thread_id == thread_id));
                    let current = runtimes.lock().ok().and_then(|values| values.get(&binding.task_id).cloned());
                    if !waiting && current.as_ref().is_some_and(|runtime| runtime.thread_id.as_deref() == Some(thread_id) && runtime.turn_id.as_deref() == removed.as_ref().map(|request| request.turn_id.as_str()) && matches!(runtime.state.as_str(), "waiting_input" | "waiting_approval")) {
                        set_runtime_and_emit(app, status, runtimes, pending_requests, &binding.task_id, Some(thread_id), removed.as_ref().map(|request| request.turn_id.as_str()), "running", Some("请求已处理，继续执行".into()), Some(&binding.mode));
                    }
                }
            }
            emit_snapshot(app, status, runtimes, pending_requests);
        }
        "turn/started" => {
            clear_pending_for_thread(pending_requests, thread_id, None);
            set_runtime_and_emit(
            app,
            status,
            runtimes,
            pending_requests,
            &binding.task_id,
            Some(thread_id),
            turn_id,
            "running",
            Some(if binding.mode == "planning" {
                "Codex 正在规划任务".into()
            } else {
                "Codex 正在执行".into()
            }),
            Some(&binding.mode),
        );
        },
        "turn/completed" => {
            let turn_status = params
                .pointer("/turn/status")
                .and_then(Value::as_str)
                .unwrap_or("completed");
            let Some((state, detail)) = runtime_state_from_turn_status(turn_status) else {
                return;
            };
            clear_pending_for_thread(pending_requests, thread_id, turn_id);
            let detail = if binding.mode == "planning" {
                match state {
                    "completed" => "Codex 规划已结束，请确认任务说明与验收标准",
                    "interrupted" => "Codex 规划已中断",
                    "failed" => "Codex 规划失败",
                    _ => detail,
                }
            } else {
                detail
            };
            set_runtime_and_emit(
                app,
                status,
                runtimes,
                pending_requests,
                &binding.task_id,
                Some(thread_id),
                turn_id,
                state,
                Some(detail.into()),
                Some(&binding.mode),
            );
            emit_snapshot(app, status, runtimes, pending_requests);
            if state == "completed" {
                let _ = app
                    .notification()
                    .builder()
                    .title(if binding.mode == "planning" {
                        "Codex 规划本轮结束"
                    } else {
                        "Codex 本轮结束"
                    })
                    .body(&binding.title)
                    .show();
            }
        }
        "thread/status/changed" => {
            if let Some((state, detail)) =
                runtime_state_from_thread_status(params.get("status").unwrap_or(&Value::Null))
            {
                if matches!(state, "idle" | "unknown") { clear_pending_for_thread(pending_requests, thread_id, turn_id); }
                set_runtime_and_emit(
                    app,
                    status,
                    runtimes,
                    pending_requests,
                    &binding.task_id,
                    Some(thread_id),
                    turn_id,
                    state,
                    Some(detail.into()),
                    Some(&binding.mode),
                );
            }
        }
        "error" => {
            if params
                .get("willRetry")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                set_runtime_and_emit(
                    app,
                    status,
                    runtimes,
                    pending_requests,
                    &binding.task_id,
                    Some(thread_id),
                    turn_id,
                    "running",
                    Some("Codex 暂时出错，正在重试".into()),
                    Some(&binding.mode),
                );
                return;
            }
            set_runtime_and_emit(
                app,
                status,
                runtimes,
                pending_requests,
                &binding.task_id,
                Some(thread_id),
                turn_id,
                "failed",
                Some(if binding.mode == "planning" {
                    "Codex 规划失败".into()
                } else {
                    "Codex 执行失败".into()
                }),
                Some(&binding.mode),
            );
            emit_snapshot(app, status, runtimes, pending_requests);
        }
        _ => {}
    }
}

fn clear_pending_for_thread(
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    thread_id: &str,
    turn_id: Option<&str>,
) {
    if let Ok(mut values) = pending_requests.lock() {
        values.retain(|_, request| {
            request.thread_id != thread_id
                || turn_id.is_some_and(|turn_id| request.turn_id != turn_id)
        });
    }
}

fn runtime_state_from_turn_status(status: &str) -> Option<(&'static str, &'static str)> {
    match status {
        "completed" => Some(("completed", "Codex 本轮结束；交付状态以任务验收流程为准")),
        "interrupted" => Some(("interrupted", "Codex 已中断")),
        "failed" => Some(("failed", "Codex 执行失败")),
        "inProgress" => Some(("running", "Codex 正在执行")),
        _ => None,
    }
}

fn runtime_state_from_thread_status(status: &Value) -> Option<(&'static str, &'static str)> {
    match status.get("type").and_then(Value::as_str) {
        Some("active") => {
            let flags = status
                .get("activeFlags")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if flags.iter().any(|value| value == "waitingOnApproval") {
                Some(("waiting_approval", "Codex 等待你的审批"))
            } else if flags.iter().any(|value| value == "waitingOnUserInput") {
                Some(("waiting_input", "Codex 等待你的输入"))
            } else {
                Some(("running", "Codex 正在执行"))
            }
        }
        Some("systemError") => Some(("failed", "Codex App Server 状态异常")),
        Some("idle") => Some(("idle", "Codex 本轮结束")),
        Some("notLoaded") => Some(("unknown", "Codex 会话未加载，状态未确认")),
        _ => None,
    }
}

fn pending_questions(params: &Value) -> Vec<CodexPendingQuestion> {
    params
        .get("questions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|question| {
            let id = question.get("id")?.as_str()?.to_string();
            let prompt = question
                .get("question")
                .or_else(|| question.get("prompt"))
                .and_then(Value::as_str)
                .unwrap_or("请输入回复")
                .to_string();
            let options = question
                .get("options")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|value| {
                    value
                        .get("label")
                        .and_then(Value::as_str)
                        .or_else(|| value.as_str())
                        .map(str::to_string)
                })
                .collect();
            Some(CodexPendingQuestion {
                id,
                prompt,
                options,
                secret: question
                    .get("isSecret")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
        })
        .collect()
}

fn set_controller_status(
    app: &AppHandle,
    status: &Arc<Mutex<ControllerStatus>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    next_status: &str,
    detail: Option<String>,
    binary_path: Option<String>,
) {
    if matches!(next_status, "offline" | "error") {
        if let Ok(mut values) = pending_requests.lock() { values.clear(); }
        if let Ok(mut values) = runtimes.lock() {
            for runtime in values.values_mut().filter(|runtime| matches!(runtime.state.as_str(), "running" | "queued" | "waiting_input" | "waiting_approval")) {
                runtime.state = "unknown".into();
                runtime.detail = Some("心魔控制连接已断开，当前执行状态未确认".into());
                runtime.updated_at = Utc::now().to_rfc3339();
            }
        }
    }
    if let Ok(mut value) = status.lock() {
        value.status = next_status.into();
        value.detail = detail;
        if binary_path.is_some() {
            value.binary_path = binary_path;
        }
    }
    emit_snapshot(app, status, runtimes, pending_requests);
}

#[allow(clippy::too_many_arguments)]
fn set_runtime_and_emit(
    app: &AppHandle,
    status: &Arc<Mutex<ControllerStatus>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
    task_id: &str,
    thread_id: Option<&str>,
    turn_id: Option<&str>,
    state: &str,
    detail: Option<String>,
    mode: Option<&str>,
) {
    if let Ok(mut values) = runtimes.lock() {
        let previous = values.get(task_id).cloned();
        values.insert(
            task_id.to_string(),
            CodexTaskRuntime {
                task_id: task_id.to_string(),
                state: state.into(),
                mode: mode
                    .map(str::to_string)
                    .or_else(|| previous.as_ref().and_then(|item| item.mode.clone())),
                updated_at: Utc::now().to_rfc3339(),
                detail,
                thread_id: thread_id
                    .map(str::to_string)
                    .or_else(|| previous.as_ref().and_then(|item| item.thread_id.clone())),
                plan: previous.as_ref().filter(|item| turn_id.is_none() || item.turn_id.as_deref() == turn_id).map(|item| item.plan.clone()).unwrap_or_default(),
                turn_id: turn_id
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
                    .or_else(|| previous.as_ref().and_then(|item| item.turn_id.clone())),
            },
        );
    }
    emit_snapshot(app, status, runtimes, pending_requests);
}

fn emit_snapshot(
    app: &AppHandle,
    status: &Arc<Mutex<ControllerStatus>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
) {
    let snapshot = snapshot_from_parts(status, runtimes, pending_requests);
    let _ = app.emit("codex://state-changed", snapshot);
}

fn snapshot_from_parts(
    status: &Arc<Mutex<ControllerStatus>>,
    runtimes: &Arc<Mutex<HashMap<String, CodexTaskRuntime>>>,
    pending_requests: &Arc<Mutex<HashMap<String, CodexPendingRequest>>>,
) -> CodexControllerSnapshot {
    let status = status.lock().map(|value| value.clone()).unwrap_or_default();
    let mut runtimes = runtimes
        .lock()
        .map(|values| values.values().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    runtimes.sort_by(|left, right| left.task_id.cmp(&right.task_id));
    let mut pending_requests = pending_requests
        .lock()
        .map(|values| values.values().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    pending_requests.sort_by(|left, right| left.id.cmp(&right.id));
    CodexControllerSnapshot {
        status: status.status,
        detail: status.detail,
        binary_path: status.binary_path,
        runtimes,
        pending_requests,
    }
}

fn write_to_stdin(stdin: &Arc<Mutex<Option<ChildStdin>>>, value: &Value) -> Result<(), String> {
    let mut guard = stdin
        .lock()
        .map_err(|_| "Codex 控制器输入锁不可用".to_string())?;
    let writer = guard
        .as_mut()
        .ok_or_else(|| "Codex App Server 尚未连接".to_string())?;
    serde_json::to_writer(&mut *writer, value)
        .map_err(|error| format!("无法编码 Codex 响应: {error}"))?;
    writer
        .write_all(b"\n")
        .and_then(|_| writer.flush())
        .map_err(|error| format!("无法发送 Codex 响应: {error}"))
}

fn discover_codex_binary() -> Result<PathBuf, String> {
    if let Some(value) = env::var_os("XINMO_CODEX_BIN") {
        let path = PathBuf::from(value);
        if !path.is_file() {
            return Err("XINMO_CODEX_BIN 指向的 Codex CLI 不存在".into());
        }
        if codex_binary_is_usable(&path) {
            return Ok(path);
        }
        return Err("XINMO_CODEX_BIN 指向的 Codex CLI 无法运行".into());
    }
    let mut candidates = executable_on_path("codex").into_iter().collect::<Vec<_>>();
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
    ]);
    if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
        candidates.push(home.join(".local/bin/codex"));
        let nvm_root = home.join(".nvm/versions/node");
        if let Ok(entries) = fs::read_dir(nvm_root) {
            let mut nvm_candidates = entries
                .flatten()
                .map(|entry| entry.path().join("bin/codex"))
                .filter(|path| path.is_file())
                .collect::<Vec<_>>();
            nvm_candidates.sort();
            nvm_candidates.reverse();
            candidates.extend(nvm_candidates);
        }
    }
    candidates.retain(|path| path.is_file());
    let found_candidate = !candidates.is_empty();
    first_usable_codex_candidate(candidates, codex_binary_is_usable).ok_or_else(|| {
        if found_candidate {
            "找到了 Codex CLI，但现有安装均无法运行；请重新安装 Codex，或设置 XINMO_CODEX_BIN 指向可用版本".into()
        } else {
            "没有找到 Codex CLI；请先安装 Codex，或设置 XINMO_CODEX_BIN".into()
        }
    })
}

fn first_usable_codex_candidate<I, F>(candidates: I, mut is_usable: F) -> Option<PathBuf>
where
    I: IntoIterator<Item = PathBuf>,
    F: FnMut(&Path) -> bool,
{
    candidates
        .into_iter()
        .find(|path| is_usable(path.as_path()))
}

fn codex_binary_is_usable(binary: &Path) -> bool {
    let mut child = match codex_command(binary)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return false,
    };
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
            Err(_) => return false,
        }
    }
}

fn codex_command(binary: &Path) -> Command {
    let mut command = Command::new(binary);
    let Some(binary_dir) = binary.parent() else {
        return command;
    };

    // GUI apps launched from Finder do not inherit the user's interactive shell
    // PATH. The npm-installed Codex launcher uses `#!/usr/bin/env node`, so make
    // its adjacent Node.js runtime discoverable without changing the parent app.
    let inherited = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect::<Vec<_>>())
        .unwrap_or_default();
    if let Ok(path) = env::join_paths(std::iter::once(binary_dir.to_path_buf()).chain(inherited)) {
        command.env("PATH", path);
    }
    command
}

fn executable_on_path(name: &str) -> Option<PathBuf> {
    env::var_os("PATH").and_then(|paths| {
        env::split_paths(&paths)
            .map(|path| path.join(name))
            .find(|path| path.is_file())
    })
}

fn redact_summary(value: &str) -> String {
    let mut redact_next = false;
    let mut words = value
        .split_whitespace()
        .map(|word| {
            if redact_next {
                redact_next = false;
                return "[已隐藏敏感参数]".to_string();
            }
            let lower = word
                .trim_matches(|character: char| character == '\'' || character == '"')
                .to_ascii_lowercase();
            if sensitive_flag(&lower) {
                redact_next = true;
                return word.to_string();
            }
            if sensitive_assignment(&lower) || lower.starts_with("authorization:") {
                return "[已隐藏敏感参数]".to_string();
            }
            redact_url_credentials(word)
        })
        .collect::<Vec<_>>()
        .join(" ");
    if words.chars().count() > 500 {
        words = words.chars().take(497).collect::<String>() + "…";
    }
    words
}

fn sensitive_flag(value: &str) -> bool {
    matches!(
        value,
        "--token"
            | "--secret"
            | "--password"
            | "--api-key"
            | "--api_key"
            | "--apikey"
            | "--access-token"
            | "--authorization"
    )
}

fn sensitive_assignment(value: &str) -> bool {
    [
        "token=",
        "secret=",
        "password=",
        "api_key=",
        "apikey=",
        "api-key=",
        "access_token=",
        "access-token=",
        "authorization=",
    ]
    .iter()
    .any(|marker| value.contains(marker))
}

fn redact_url_credentials(value: &str) -> String {
    let Some(scheme_end) = value.find("://") else {
        return value.to_string();
    };
    let authority_start = scheme_end + 3;
    let authority_end = value[authority_start..]
        .find('/')
        .map(|index| authority_start + index)
        .unwrap_or(value.len());
    let authority = &value[authority_start..authority_end];
    let Some(at_index) = authority.rfind('@') else {
        return value.to_string();
    };
    if !authority[..at_index].contains(':') {
        return value.to_string();
    }
    format!(
        "{}[已隐藏敏感参数]@{}",
        &value[..authority_start],
        &value[authority_start + at_index + 1..]
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_current_thread_and_turn_states() {
        assert_eq!(
            runtime_state_from_thread_status(&json!({
                "type": "active",
                "activeFlags": ["waitingOnApproval"]
            })),
            Some(("waiting_approval", "Codex 等待你的审批"))
        );
        assert_eq!(
            runtime_state_from_thread_status(&json!({
                "type": "active",
                "activeFlags": ["waitingOnUserInput"]
            })),
            Some(("waiting_input", "Codex 等待你的输入"))
        );
        assert_eq!(
            runtime_state_from_turn_status("completed"),
            Some(("completed", "Codex 本轮结束；交付状态以任务验收流程为准"))
        );
        assert_eq!(
            runtime_state_from_turn_status("failed"),
            Some(("failed", "Codex 执行失败"))
        );
        assert_eq!(
            runtime_state_from_turn_status("inProgress"),
            Some(("running", "Codex 正在执行"))
        );
        assert_eq!(runtime_state_from_turn_status("futureStatus"), None);
    }

    #[test]
    fn redacts_sensitive_command_fragments_without_persisting_payloads() {
        let summary = redact_summary(
            "curl Authorization:Bearer token=abc api_key=def password=hunter2 --token next-secret https://user:url-secret@example.com/path ./safe-file",
        );
        assert!(!summary.contains("abc"));
        assert!(!summary.contains("def"));
        assert!(!summary.contains("hunter2"));
        assert!(!summary.contains("next-secret"));
        assert!(!summary.contains("url-secret"));
        assert!(summary.contains("./safe-file"));
    }

    #[test]
    fn correlates_each_client_response_once() {
        let pending = Arc::new(Mutex::new(HashMap::new()));
        let (sender, receiver) = mpsc::channel();
        pending.lock().expect("pending lock").insert(7, sender);

        assert!(handle_client_response(
            &json!({ "id": 7, "result": { "thread": { "id": "thread-1" } } }),
            &pending,
        ));
        assert_eq!(
            receiver
                .recv_timeout(Duration::from_millis(50))
                .expect("correlated response")
                .expect("successful result")["thread"]["id"],
            "thread-1"
        );
        assert!(!handle_client_response(
            &json!({ "id": 7, "result": null }),
            &pending,
        ));
    }

    #[test]
    fn extracts_user_input_questions_for_the_desktop() {
        let questions = pending_questions(&json!({
            "questions": [{
                "id": "workspace",
                "question": "选择工作区",
                "options": [{ "label": "当前目录" }, { "label": "新目录" }]
            }]
        }));
        assert_eq!(questions.len(), 1);
        assert_eq!(questions[0].id, "workspace");
        assert_eq!(questions[0].options, vec!["当前目录", "新目录"]);
        assert!(!questions[0].secret);
    }

    #[test]
    fn routes_each_thread_request_to_its_task_project_without_changing_controller_policy() {
        let first = thread_start_params(Path::new("/tmp/codex-project-a"));
        let second = thread_start_params(Path::new("/tmp/codex-project-b"));
        assert_eq!(first["cwd"], "/tmp/codex-project-a");
        assert_eq!(second["cwd"], "/tmp/codex-project-b");
        assert_eq!(first["approvalPolicy"], "on-request");
        assert_eq!(second["approvalsReviewer"], "user");
        assert_eq!(first["sandbox"], "workspace-write");

        let resumed = thread_resume_params(
            "019f7487-788d-71c1-b883-2a65c3c78274",
            Path::new("/tmp/codex-project-a"),
        );
        assert_eq!(resumed["threadId"], "019f7487-788d-71c1-b883-2a65c3c78274");
        assert_eq!(resumed["cwd"], "/tmp/codex-project-a");
    }

    #[test]
    fn attaches_local_images_to_a_codex_turn_without_embedding_them_in_text() {
        let params = turn_start_params(
            "019f7487-788d-71c1-b883-2a65c3c78274",
            "按截图修复边距",
            &[PathBuf::from("/tmp/xinmo-shot.png")],
        )
        .expect("turn params");
        assert_eq!(params["input"][0]["type"], "text");
        assert_eq!(params["input"][0]["text"], "按截图修复边距");
        assert_eq!(params["input"][1]["type"], "localImage");
        assert_eq!(params["input"][1]["path"], "/tmp/xinmo-shot.png");
    }

    #[test]
    fn projects_expand_each_workspace_root_with_stable_readable_names() {
        let projects = project_workspaces_from_response(&json!({
            "data": [{
                "id": "project-a",
                "name": "Workspace",
                "roots": [
                    { "path": "/tmp/project-a" },
                    { "path": "/tmp/project-b" }
                ]
            }]
        }));
        assert_eq!(
            projects,
            vec![
                CodexProjectWorkspace {
                    name: "Workspace · project-a".into(),
                    workspace_path: PathBuf::from("/tmp/project-a"),
                },
                CodexProjectWorkspace {
                    name: "Workspace · project-b".into(),
                    workspace_path: PathBuf::from("/tmp/project-b"),
                },
            ]
        );
    }

    #[test]
    fn prepends_codex_install_directory_to_child_path() {
        let command = codex_command(Path::new(
            "/Users/test/.nvm/versions/node/v24.15.0/bin/codex",
        ));
        let child_path = command
            .get_envs()
            .find_map(|(key, value)| (key == "PATH").then_some(value).flatten())
            .expect("child PATH override");
        let paths = env::split_paths(child_path).collect::<Vec<_>>();

        assert_eq!(
            paths.first(),
            Some(&PathBuf::from(
                "/Users/test/.nvm/versions/node/v24.15.0/bin"
            ))
        );
    }

    #[test]
    fn skips_an_unusable_newer_codex_installation() {
        let broken = PathBuf::from("/Users/test/.nvm/versions/node/v25.2.1/bin/codex");
        let healthy = PathBuf::from("/Users/test/.nvm/versions/node/v24.15.0/bin/codex");
        let selected =
            first_usable_codex_candidate(vec![broken.clone(), healthy.clone()], |candidate| {
                candidate == healthy
            });

        assert_eq!(selected, Some(healthy));
        assert_ne!(selected, Some(broken));
    }
}

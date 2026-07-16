use std::path::PathBuf;

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{codecs::jpeg::JpegEncoder, ColorType, ImageFormat};
use reqwest::Client;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

use super::{setting, sync, write_setting, AppState};

#[derive(Clone)]
pub(crate) struct VisionConfig {
    pub(crate) provider: String,
    pub(crate) upload_screenshots: bool,
    gateway: Option<sync::SyncConfig>,
    has_saved_token: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VisionConfigView {
    provider: String,
    upload_screenshots: bool,
    openclaw_connected: bool,
}

#[derive(Clone)]
pub(crate) struct VisionRequest {
    pub(crate) screenshot_path: PathBuf,
    pub(crate) application: String,
    pub(crate) fallback_category: String,
    pub(crate) task_id: Option<String>,
    pub(crate) task_title: String,
    pub(crate) focus_session_id: String,
    pub(crate) time_entry_id: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VisionAnalysis {
    pub(crate) category: String,
    pub(crate) applications: Vec<String>,
    pub(crate) alignment: String,
    pub(crate) confidence: f64,
    pub(crate) note: Option<String>,
}

#[async_trait]
trait VisionProvider {
    async fn analyze(&self, request: &VisionRequest) -> Result<VisionAnalysis, String>;
}

struct AppOnlyVisionProvider;

#[async_trait]
impl VisionProvider for AppOnlyVisionProvider {
    async fn analyze(&self, request: &VisionRequest) -> Result<VisionAnalysis, String> {
        Ok(VisionAnalysis {
            category: request.fallback_category.clone(),
            applications: vec![request.application.clone()],
            alignment: "uncertain".into(),
            confidence: 0.55,
            note: Some(format!(
                "{} · {} · 应用级摘要",
                request.application, request.fallback_category
            )),
        })
    }
}

struct OpenClawVisionProvider {
    config: sync::SyncConfig,
    token: Option<String>,
}

const MAX_UPLOAD_IMAGE_BYTES: usize = 5 * 1024 * 1024;
const JPEG_ATTEMPTS: &[(u32, u8)] = &[(1920, 82), (1600, 76), (1280, 70), (1024, 64)];

struct PreparedUploadImage {
    bytes: Vec<u8>,
    mime_type: &'static str,
}

fn prepare_upload_image(original: Vec<u8>) -> Result<PreparedUploadImage, String> {
    if original.len() <= MAX_UPLOAD_IMAGE_BYTES {
        return Ok(PreparedUploadImage {
            bytes: original,
            mime_type: "image/png",
        });
    }

    let decoded = image::load_from_memory_with_format(&original, ImageFormat::Png)
        .map_err(|error| format!("无法压缩截屏: {error}"))?;
    for &(max_dimension, quality) in JPEG_ATTEMPTS {
        let resized = decoded.thumbnail(max_dimension, max_dimension).to_rgb8();
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, quality)
            .encode(
                resized.as_raw(),
                resized.width(),
                resized.height(),
                ColorType::Rgb8.into(),
            )
            .map_err(|error| format!("无法编码压缩截屏: {error}"))?;
        if bytes.len() <= MAX_UPLOAD_IMAGE_BYTES {
            return Ok(PreparedUploadImage {
                bytes,
                mime_type: "image/jpeg",
            });
        }
    }

    Err("截屏压缩后仍超过 5MB，本次已回退为应用摘要".into())
}

#[async_trait]
impl VisionProvider for OpenClawVisionProvider {
    async fn analyze(&self, request: &VisionRequest) -> Result<VisionAnalysis, String> {
        let screenshot_path = request.screenshot_path.clone();
        let image = tauri::async_runtime::spawn_blocking(move || {
            let original = std::fs::read(&screenshot_path)
                .map_err(|error| format!("无法读取临时截屏: {error}"))?;
            prepare_upload_image(original)
        })
        .await
        .map_err(|error| format!("截屏压缩任务异常退出: {error}"))??;
        let client = Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|error| error.to_string())?;
        let payload = sync::rpc(
            &client,
            &self.config,
            self.token.as_deref(),
            "xinmo.observer.analyzeScreenshot",
            json!({
                "agentId": self.config.agent_id,
                "workspaceId": self.config.workspace_id,
                "device": {
                    "deviceId": self.config.device_id,
                    "name": self.config.device_name,
                    "platform": "macos",
                    "appVersion": env!("CARGO_PKG_VERSION"),
                    "protocolVersion": "2",
                },
                "imageBase64": STANDARD.encode(image.bytes),
                "mimeType": image.mime_type,
                "focusSessionId": request.focus_session_id,
                "timeEntryId": request.time_entry_id,
                "taskId": request.task_id,
                "taskTitle": request.task_title,
                "application": request.application,
                "fallbackCategory": request.fallback_category,
            }),
        )
        .await?;
        let mut analysis = serde_json::from_value::<VisionAnalysis>(payload)
            .map_err(|error| format!("OpenClaw 截图分析响应无效: {error}"))?;
        analysis.category = analysis.category.trim().chars().take(80).collect();
        analysis.applications = analysis
            .applications
            .into_iter()
            .filter(|item| !item.trim().is_empty())
            .take(32)
            .collect();
        if !matches!(analysis.alignment.as_str(), "aligned" | "misaligned") {
            analysis.alignment = "uncertain".into();
        }
        analysis.confidence = analysis.confidence.clamp(0.0, 1.0);
        analysis.note = analysis.note.map(|note| note.chars().take(1_000).collect());
        if analysis.category.is_empty() {
            analysis.category = request.fallback_category.clone();
        }
        if analysis.applications.is_empty() {
            analysis.applications.push(request.application.clone());
        }
        Ok(analysis)
    }
}

pub(crate) fn read_config(connection: &Connection) -> Result<VisionConfig, String> {
    let stored_provider =
        setting(connection, "vision.provider")?.unwrap_or_else(|| "app-only".into());
    let provider = if stored_provider == "remote" {
        "openclaw".to_string()
    } else {
        stored_provider
    };
    let sync_config = sync::read_config(connection)?;
    let gateway = if sync_config.enabled {
        Some(sync_config)
    } else {
        None
    };
    Ok(VisionConfig {
        provider,
        upload_screenshots: setting(connection, "vision.upload_screenshots")?.as_deref()
            == Some("true"),
        gateway,
        has_saved_token: sync::has_saved_token(connection)?,
    })
}

fn config_view(connection: &Connection) -> Result<VisionConfigView, String> {
    let config = read_config(connection)?;
    Ok(VisionConfigView {
        provider: config.provider,
        upload_screenshots: config.upload_screenshots,
        openclaw_connected: config.gateway.is_some() && config.has_saved_token,
    })
}

#[tauri::command]
pub(crate) fn get_vision_config(state: State<'_, AppState>) -> Result<VisionConfigView, String> {
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    config_view(&connection)
}

#[tauri::command]
pub(crate) fn save_vision_config(
    provider: String,
    upload_screenshots: bool,
    state: State<'_, AppState>,
) -> Result<VisionConfigView, String> {
    if !matches!(provider.as_str(), "app-only" | "openclaw") {
        return Err("截图分析 Provider 无效".into());
    }
    let connection = state.db.lock().map_err(|_| "数据库锁已损坏".to_string())?;
    if provider == "openclaw" && !sync::read_config(&connection)?.enabled {
        return Err("请先在“同步与数据”中连接 OpenClaw".into());
    }
    write_setting(&connection, "vision.provider", &provider)?;
    write_setting(
        &connection,
        "vision.upload_screenshots",
        if provider == "openclaw" && upload_screenshots {
            "true"
        } else {
            "false"
        },
    )?;
    config_view(&connection)
}

pub(crate) async fn analyze_capture(
    config: &VisionConfig,
    request: &VisionRequest,
) -> VisionAnalysis {
    let fallback = AppOnlyVisionProvider;
    if config.provider != "openclaw" || !config.upload_screenshots {
        return fallback
            .analyze(request)
            .await
            .expect("app-only vision provider cannot fail");
    }
    let Some(gateway_config) = config.gateway.clone() else {
        return fallback
            .analyze(request)
            .await
            .expect("app-only vision provider cannot fail");
    };
    if !config.has_saved_token {
        let mut analysis = fallback
            .analyze(request)
            .await
            .expect("app-only vision provider cannot fail");
        let fallback_note = analysis.note.take().unwrap_or_default();
        analysis.note = Some(format!(
            "{} · OpenClaw 分析未启动: Gateway Token 尚未保存",
            fallback_note
        ));
        return analysis;
    }
    let token = match sync::read_token_with_timeout(gateway_config.device_id.clone()).await {
        Ok(token) => token,
        Err(error) => {
            return fallback_after_openclaw_error(&fallback, request, &error).await;
        }
    };
    let openclaw = OpenClawVisionProvider {
        config: gateway_config,
        token,
    };
    match openclaw.analyze(request).await {
        Ok(analysis) => analysis,
        Err(error) => fallback_after_openclaw_error(&fallback, request, &error).await,
    }
}

async fn fallback_after_openclaw_error(
    fallback: &AppOnlyVisionProvider,
    request: &VisionRequest,
    error: &str,
) -> VisionAnalysis {
    let mut analysis = fallback
        .analyze(request)
        .await
        .expect("app-only vision provider cannot fail");
    let fallback_note = analysis.note.take().unwrap_or_default();
    analysis.note = Some(format!(
        "{} · OpenClaw 分析失败，已回退: {}",
        fallback_note, error
    ));
    analysis
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::init_database;
    use image::{DynamicImage, GenericImageView, RgbImage};
    use std::io::Cursor;

    fn png_bytes(image: RgbImage) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(image)
            .write_to(&mut output, ImageFormat::Png)
            .expect("encode test png");
        output.into_inner()
    }

    #[test]
    fn legacy_remote_provider_migrates_to_openclaw() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "vision.provider", "remote").expect("save legacy provider");

        let view = config_view(&connection).expect("load config view");
        assert_eq!(view.provider, "openclaw");
    }

    #[test]
    fn config_view_uses_saved_token_metadata_without_opening_keychain() {
        let connection = Connection::open_in_memory().expect("open database");
        init_database(&connection).expect("initialize database");
        write_setting(&connection, "sync.enabled", "true").expect("enable sync");
        write_setting(&connection, "sync.device_id", "device-vision").expect("save device");
        write_setting(&connection, "sync.token_saved", "true").expect("save token metadata");

        let view = config_view(&connection).expect("load config view");
        assert!(view.openclaw_connected);
    }

    #[test]
    fn small_screenshot_keeps_lossless_png_upload() {
        let original = png_bytes(RgbImage::from_pixel(32, 32, image::Rgb([20, 80, 140])));
        let prepared = prepare_upload_image(original.clone()).expect("prepare small screenshot");

        assert_eq!(prepared.mime_type, "image/png");
        assert_eq!(prepared.bytes, original);
    }

    #[test]
    fn oversized_retina_screenshot_is_resized_and_compressed_for_openclaw() {
        let mut state = 0x1234_5678_u32;
        let mut pixels = vec![0_u8; 2200 * 1500 * 3];
        for pixel in &mut pixels {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            *pixel = state as u8;
        }
        let original = png_bytes(
            RgbImage::from_raw(2200, 1500, pixels).expect("construct oversized screenshot"),
        );
        assert!(original.len() > MAX_UPLOAD_IMAGE_BYTES);

        let prepared = prepare_upload_image(original).expect("compress oversized screenshot");
        let decoded = image::load_from_memory(&prepared.bytes).expect("decode compressed image");

        assert_eq!(prepared.mime_type, "image/jpeg");
        assert!(prepared.bytes.len() <= MAX_UPLOAD_IMAGE_BYTES);
        assert!(decoded.dimensions().0 <= 1920);
        assert!(decoded.dimensions().1 <= 1920);
    }
}

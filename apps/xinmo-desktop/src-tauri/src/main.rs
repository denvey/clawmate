use std::io::Read;

fn import_gateway_token_from_stdin() -> Result<bool, String> {
    let mut arguments = std::env::args().skip(1);
    if arguments.next().as_deref() != Some("--import-gateway-token-stdin") {
        return Ok(false);
    }
    let device_id = arguments
        .next()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "缺少设备 ID".to_string())?;
    let mut token = String::new();
    std::io::stdin()
        .read_to_string(&mut token)
        .map_err(|error| format!("无法读取 Gateway Token: {error}"))?;
    let token = token.trim();
    if token.is_empty() {
        return Err("Gateway Token 不能为空".into());
    }
    keyring::Entry::new("ai.xinmo.desktop.gateway", device_id.trim())
        .map_err(|error| format!("无法访问系统 Keychain: {error}"))?
        .set_password(token)
        .map_err(|error| format!("无法保存 Gateway 凭据: {error}"))?;
    Ok(true)
}

fn main() {
    match import_gateway_token_from_stdin() {
        Ok(true) => return,
        Ok(false) => {}
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    }
    xinmo_desktop_lib::run();
}

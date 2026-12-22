//! Native shell commands. All OS access lives here; the shared TypeScript
//! platform package only calls these commands.

use serde::Serialize;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// Service name under which secrets are stored in the OS credential store.
const KEYRING_SERVICE: &str = "com.myhrms.app";
/// Refresh tokens and small session blobs only; refuse oversized secrets.
const MAX_SECRET_BYTES: usize = 64 * 1024;

fn validate_key(key: &str) -> Result<&str, String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 256 || key.chars().any(|c| c.is_control()) {
        return Err("invalid secret key".into());
    }
    Ok(key)
}

// ---------------------------------------------------------------------------
// Secure storage (Windows Credential Manager, macOS Keychain, Linux Secret
// Service, Android Keystore-backed storage, iOS Keychain via the keyring crate
// and its platform backends).
// ---------------------------------------------------------------------------

#[tauri::command]
fn secure_store_set(key: String, value: String) -> Result<(), String> {
    if value.len() > MAX_SECRET_BYTES {
        return Err("secret is too large".into());
    }
    let key = validate_key(&key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, key).map_err(|e| e.to_string())?;
    entry.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn secure_store_get(key: String) -> Result<Option<String>, String> {
    let key = validate_key(&key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, key).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn secure_store_delete(key: String) -> Result<(), String> {
    let key = validate_key(&key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, key).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

// ---------------------------------------------------------------------------
// Device information
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceInfo {
    platform: &'static str,
    app_version: String,
    os_version: String,
    mobile: bool,
}

#[tauri::command]
fn device_info(app: tauri::AppHandle) -> DeviceInfo {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else {
        "web"
    };
    DeviceInfo {
        platform,
        app_version: app.package_info().version.to_string(),
        os_version: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        mobile: cfg!(any(target_os = "android", target_os = "ios")),
    }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

#[tauri::command]
fn notify(
    app: tauri::AppHandle,
    title: String,
    body: String,
    _route: Option<String>,
    sensitive: bool,
) -> Result<(), String> {
    // Lock-screen privacy: sensitive notifications never carry HR details.
    let body = if sensitive {
        "Open MyHRMS to view this update.".to_string()
    } else {
        body
    };
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedFile {
    name: String,
    mime_type: String,
    size: usize,
    bytes: Vec<u8>,
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "csv" => "text/csv",
        "json" => "application/json",
        "txt" => "text/plain",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
async fn pick_files(
    app: tauri::AppHandle,
    multiple: Option<bool>,
    accept: Option<Vec<String>>,
) -> Result<Vec<PickedFile>, String> {
    let mut dialog = app.dialog().file();
    if let Some(extensions) = accept {
        let clean: Vec<&str> = extensions
            .iter()
            .map(|e| e.trim_start_matches('.'))
            .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
            .collect();
        if !clean.is_empty() {
            dialog = dialog.add_filter("Supported", &clean);
        }
    }
    let paths = if multiple.unwrap_or(false) {
        dialog.blocking_pick_files().unwrap_or_default()
    } else {
        dialog.blocking_pick_file().into_iter().collect()
    };
    let mut picked = Vec::new();
    for file in paths {
        let path = file.into_path().map_err(|e| e.to_string())?;
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        picked.push(PickedFile {
            name: path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("file")
                .to_string(),
            mime_type: mime_for(&path).to_string(),
            size: bytes.len(),
            bytes,
        });
    }
    Ok(picked)
}

#[tauri::command]
async fn save_file(
    app: tauri::AppHandle,
    name: String,
    bytes: Vec<u8>,
    _mime_type: Option<String>,
) -> Result<bool, String> {
    let safe_name = std::path::Path::new(&name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download")
        .to_string();
    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(&safe_name)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Window controls
// ---------------------------------------------------------------------------

#[tauri::command]
fn window_minimize(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.minimize().map_err(|e| e.to_string())
    }
    #[cfg(mobile)]
    {
        let _ = window;
        Err("window controls are not available on mobile".into())
    }
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if window.is_maximized().map_err(|e| e.to_string())? {
            window.unmaximize().map_err(|e| e.to_string())
        } else {
            window.maximize().map_err(|e| e.to_string())
        }
    }
    #[cfg(mobile)]
    {
        let _ = window;
        Err("window controls are not available on mobile".into())
    }
}

#[tauri::command]
fn window_close(window: tauri::Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_set_fullscreen(window: tauri::Window, fullscreen: bool) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.set_fullscreen(fullscreen).map_err(|e| e.to_string())
    }
    #[cfg(mobile)]
    {
        let _ = (window, fullscreen);
        Err("window controls are not available on mobile".into())
    }
}

#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "https" | "http" | "mailto") {
        return Err("unsupported URL scheme".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Biometrics: capability probe only until a platform authenticator is wired.
// ---------------------------------------------------------------------------

#[tauri::command]
fn biometric_available() -> bool {
    false
}

#[tauri::command]
fn biometric_authenticate(_reason: String) -> Result<bool, String> {
    Err("biometric unlock is not available on this device".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            secure_store_set,
            secure_store_get,
            secure_store_delete,
            device_info,
            notify,
            pick_files,
            save_file,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_set_fullscreen,
            open_external,
            biometric_available,
            biometric_authenticate,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MyHRMS");
}

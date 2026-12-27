//! What the engine needs from Android itself: the colour behind the system bars, leaving the app
//! with Back, and files. Its other half is PhonePlugin.kt in gen/android.
//!
//! Android's file picker gives an address (`content://…`), not a path, and other apps cannot
//! read ours. So a chosen file is read and kept encrypted (attached.rs), and one to be opened is lent out.

use std::fs::File;
use std::os::fd::{FromRawFd, OwnedFd};
use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_dialog::FilePath;

use crate::error::{Error, Result};

struct Phone(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("phone")
        .setup(|app, api| {
            app.manage(Phone(api.register_android_plugin("org.openwren.app", "PhonePlugin")?));
            Ok(())
        })
        .build()
}

#[derive(Deserialize)]
struct Opened {
    fd: i32,
    name: String,
}

#[derive(Deserialize)]
struct Nothing {}

/// Runs a command of PhonePlugin.kt and waits for its answer.
async fn call<T: serde::de::DeserializeOwned + Send + 'static>(app: &AppHandle, command: &'static str, args: serde_json::Value) -> Result<T> {
    let app = app.clone();
    tokio::task::spawn_blocking(move || app.state::<Phone>().0.run_mobile_plugin::<T>(command, args).map_err(|e| Error(e.to_string()))).await?
}

#[tauri::command]
pub async fn set_bars(app: AppHandle, color: String, dark: bool) -> Result<()> {
    call::<Nothing>(&app, "setBars", serde_json::json!({ "color": color, "dark": dark })).await.map(|_| ())
}

#[tauri::command]
pub async fn leave(app: AppHandle) -> Result<()> {
    call::<Nothing>(&app, "leave", serde_json::json!({})).await.map(|_| ())
}

#[derive(Deserialize)]
struct Allowed {
    allowed: bool,
}

/// Whether Android shows OpenWren's notifications of new mail.
#[tauri::command]
pub async fn notifications_allowed(app: AppHandle) -> Result<bool> {
    Ok(call::<Allowed>(&app, "notificationsAllowed", serde_json::json!({})).await?.allowed)
}

/// Ask the user, on Android 13 or later. Before that they are allowed from the start.
#[tauri::command]
pub async fn ask_notifications(app: AppHandle) -> Result<()> {
    use tauri_plugin_notification::NotificationExt;
    tokio::task::spawn_blocking(move || app.notification().request_permission().map(|_| ()).map_err(|e| Error(e.to_string()))).await?
}

/// Android's own page for OpenWren's notifications.
#[tauri::command]
pub async fn open_notification_settings(app: AppHandle) -> Result<()> {
    call::<Nothing>(&app, "openNotificationSettings", serde_json::json!({})).await.map(|_| ())
}

pub async fn open_file(app: &AppHandle, path: &Path) -> Result<()> {
    call::<Nothing>(app, "openFile", serde_json::json!({ "path": path })).await.map(|_| ())
}

async fn open_document(app: &AppHandle, document: &FilePath, write: bool) -> Result<(File, String)> {
    let opened: Opened = call(app, "openDocument", serde_json::json!({ "uri": document.to_string(), "write": write })).await?;
    // SAFETY: Android detached this descriptor for us, so nothing else owns or closes it.
    let file = unsafe { OwnedFd::from_raw_fd(opened.fd) };
    Ok((file.into(), opened.name))
}

/// Fill the document the user created in the "save" screen.
pub async fn write_document(app: &AppHandle, document: &FilePath, data: Vec<u8>) -> Result<()> {
    let (mut file, _) = open_document(app, document, true).await?;
    tokio::task::spawn_blocking(move || std::io::Write::write_all(&mut file, &data)).await?.map_err(|e| Error(format!("Could not save the file: {e}")))
}

/// The name and content of a document chosen in Android's file picker.
pub async fn read_document(app: &AppHandle, document: &FilePath) -> Result<(String, Vec<u8>)> {
    let (mut file, name) = open_document(app, document, false).await?;
    tokio::task::spawn_blocking(move || {
        let content = crate::attached::read_limited(&mut file, &name, crate::attached::LIMIT)?;
        Ok((name, content))
    })
    .await?
}

/// Where the first test version (0.2.1) kept files chosen to be attached, unencrypted.
fn attached_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| Error(e.to_string()))?.join("files").join("attached"))
}

/// Delete those of its copies that no draft and no recent choice needs any more. `kept` says which are.
pub fn forget_documents(app: &AppHandle, kept: impl Fn(&str) -> bool) {
    let Ok(folders) = attached_dir(app).and_then(|dir| Ok(std::fs::read_dir(dir)?)) else { return };
    for folder in folders.flatten() {
        let needed = std::fs::read_dir(folder.path()).is_ok_and(|files| files.flatten().any(|f| kept(&f.path().to_string_lossy())));
        if !needed {
            let _ = std::fs::remove_dir_all(folder.path());
        }
    }
}

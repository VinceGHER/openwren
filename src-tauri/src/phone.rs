//! What the engine needs from Android itself: the colour behind the system bars, leaving the app
//! with Back, and files. Its other half is PhonePlugin.kt in gen/android.
//!
//! Android's file picker gives an address (`content://…`), not a path, and other apps cannot
//! read ours. So a chosen file is copied into a private folder, and one to be opened is lent out.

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

/// Where files chosen to be attached are kept until their message is sent or deleted.
fn attached_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| Error(e.to_string()))?.join("files").join("attached"))
}

/// Copy a chosen document into the app's private folder and return where it is.
pub async fn keep_document(app: &AppHandle, document: &FilePath) -> Result<PathBuf> {
    let (mut from, name) = open_document(app, document, false).await?;
    // Only the name itself: it comes from another app and must never choose the folder.
    let name = Path::new(&name).file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    // A new folder for each file, so two with the same name do not meet.
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|e| Error(format!("No random numbers available: {e}")))?;
    let dir = attached_dir(app)?.join(format!("{:016x}", u64::from_ne_bytes(random)));
    let path = dir.join(name);
    let to = path.clone();
    tokio::task::spawn_blocking(move || -> std::io::Result<u64> {
        std::fs::create_dir_all(&dir)?;
        std::io::copy(&mut from, &mut File::create(&to)?)
    })
    .await?
    .map_err(|e| Error(format!("Could not read the file: {e}")))?;
    Ok(path)
}

/// Delete the copies that no draft and no recent choice needs any more. `kept` says which are.
pub fn forget_documents(app: &AppHandle, kept: impl Fn(&str) -> bool) {
    let Ok(folders) = attached_dir(app).and_then(|dir| Ok(std::fs::read_dir(dir)?)) else { return };
    for folder in folders.flatten() {
        let needed = std::fs::read_dir(folder.path()).is_ok_and(|files| files.flatten().any(|f| kept(&f.path().to_string_lossy())));
        if !needed {
            let _ = std::fs::remove_dir_all(folder.path());
        }
    }
}

//! New mail on Android: its notifications, and the check for it while OpenWren is closed.
//! The other half is MailCheck.kt in gen/android.
//!
//! Android ends or freezes an app that is not on screen, and the connections to the mail servers
//! with it. So Android's job scheduler starts a check about every 15 minutes. If the app is still
//! in memory, its own syncing is made to connect again. If not, the check opens the database
//! itself, without a window, looks at each inbox and stops.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use jni::objects::{GlobalRef, JClass, JLongArray, JObject, JString, JValue};
use jni::sys::{jboolean, jlong};
use jni::{JNIEnv, JavaVM};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::db::{self, Db};
use crate::error::{Error, Result};
use crate::model::Progress;
use crate::sync::{self, NewMail, Notifier};
use crate::{android_keys, connect_account, database_key, now, store, AppState, DATABASE};

/// Android gives a job 10 minutes; an account that takes this long is left for the next check.
const ACCOUNT_LIMIT: Duration = Duration::from_secs(90);
/// After a server refused the sign-in. It counts failed ones, and may lock the account.
const REFUSED_PAUSE: i64 = 6 * 3600;

struct Java {
    vm: JavaVM,
    /// Kept from the start: a thread of ours cannot look up the app's own classes.
    class: GlobalRef,
    context: GlobalRef,
}

static JAVA: OnceLock<Java> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();
/// The app itself is starting or running, so a check must not open the database.
static APP_STARTED: AtomicBool = AtomicBool::new(false);
/// Held during a check.
static CHECKING: Mutex<()> = Mutex::new(());
/// The message whose notification was tapped, until the window takes it. 0 stands for the inbox.
static OPENED: Mutex<Option<i64>> = Mutex::new(None);

/// True while the check under way has to end.
fn stopping() -> &'static watch::Sender<bool> {
    static STOPPING: OnceLock<watch::Sender<bool>> = OnceLock::new();
    STOPPING.get_or_init(|| watch::channel(false).0)
}

/// For each account, the network generation of the connection with which the running app last
/// looked through it, or failed to.
fn looked() -> &'static watch::Sender<HashMap<i64, u64>> {
    static LOOKED: OnceLock<watch::Sender<HashMap<i64, u64>>> = OnceLock::new();
    LOOKED.get_or_init(Default::default)
}

// ---------- calls to MailCheck.kt ----------

fn with_java<T>(call: impl FnOnce(&mut JNIEnv, &JClass, &JObject) -> jni::errors::Result<T>) -> Option<T> {
    let java = JAVA.get()?;
    let mut env = java.vm.attach_current_thread().ok()?;
    // SAFETY: the reference is to the class MailCheck, and lives as long as the process.
    let class = unsafe { JClass::from_raw(java.class.as_obj().as_raw()) };
    let done = env.with_local_frame(16, |env| Ok::<_, jni::errors::Error>(call(env, &class, java.context.as_obj())));
    let done = done.and_then(|result| result);
    if done.is_err() {
        // An exception left pending would end the app at the next call.
        let _ = env.exception_describe();
        let _ = env.exception_clear();
    }
    done.ok()
}

/// Show a notification for each message. Kotlin leaves it out while OpenWren is on screen.
pub fn show(mail: &[NewMail]) {
    let Ok(json) = serde_json::to_string(mail) else { return };
    with_java(|env, class, context| {
        let json = env.new_string(json)?;
        env.call_static_method(class, "show", "(Landroid/content/Context;Ljava/lang/String;)V", &[JValue::Object(context), JValue::Object(&json)]).map(|_| ())
    });
}

/// The messages that have a notification: `shown` one each, `grouped` one together.
fn ids_from(method: &str) -> Vec<i64> {
    with_java(|env, class, context| {
        let ids: JLongArray = env.call_static_method(class, method, "(Landroid/content/Context;)[J", &[JValue::Object(context)])?.l()?.into();
        let mut out = vec![0; env.get_array_length(&ids)? as usize];
        env.get_long_array_region(&ids, 0, &mut out)?;
        Ok(out)
    })
    .unwrap_or_default()
}

fn dismiss(id: i64) {
    with_java(|env, class, context| env.call_static_method(class, "dismiss", "(Landroid/content/Context;J)V", &[JValue::Object(context), JValue::Long(id)]).map(|_| ()));
}

/// Take away the notifications of mail that was meanwhile read or removed, here or elsewhere.
pub fn dismiss_read(db: &Db) {
    let (shown, grouped) = (ids_from("shown"), ids_from("grouped"));
    if let Ok(left) = db::still_unread(&db::lock(db), &shown) {
        shown.iter().filter(|id| left.iter().all(|m| m.id != **id)).for_each(|id| dismiss(*id));
    }
    let Ok(left) = db::still_unread(&db::lock(db), &grouped) else { return };
    if left.len() == grouped.len() {
        return;
    }
    if left.is_empty() {
        dismiss(0);
    } else if let Ok(json) = serde_json::to_string(&left) {
        with_java(|env, class, context| {
            let json = env.new_string(json)?;
            env.call_static_method(class, "showGroup", "(Landroid/content/Context;Ljava/lang/String;)V", &[JValue::Object(context), JValue::Object(&json)]).map(|_| ())
        });
    }
}

/// Have Android check for mail while the app is closed, or not, as the settings say.
pub fn schedule(db: &Db) {
    let on = {
        let conn = db::lock(db);
        wanted(&conn) && db::list_accounts(&conn).is_ok_and(|accounts| !accounts.is_empty())
    };
    with_java(|env, class, context| env.call_static_method(class, "schedule", "(Landroid/content/Context;Z)V", &[JValue::Object(context), JValue::Bool(on as jboolean)]).map(|_| ()));
}

fn wanted(conn: &rusqlite::Connection) -> bool {
    ["notifications", "check_closed"].iter().all(|key| db::get_setting(conn, key).ok().flatten().as_deref() != Some("off"))
}

// ---------- the app itself ----------

/// The app starts: end a check under way, which has the database open. Before the app opens it.
pub fn app_starts() {
    APP_STARTED.store(true, Ordering::SeqCst);
    stopping().send_replace(true);
    drop(CHECKING.lock());
}

/// The app has opened its database and its accounts are syncing.
pub fn app_ready(app: &AppHandle) {
    let _ = APP.set(app.clone());
    schedule(&app.state::<AppState>().db);
}

/// The app's own syncing looked through an account, or failed to, with a connection opened in
/// this network generation.
pub fn looked_through(account_id: i64, generation: u64) {
    looked().send_modify(|all| drop(all.insert(account_id, generation)));
}

#[tauri::command]
pub fn take_opened_mail() -> Option<i64> {
    OPENED.lock().unwrap().take()
}

// ---------- the check ----------

/// Reports nothing but new mail: there is no window.
struct Closed(Db);
impl Notifier for Closed {
    fn progress(&self, _: Progress) {}
    fn changed(&self, _: i64) {}
    fn new_mail(&self, _: i64, mail: &[NewMail]) {
        show(mail);
    }
    fn inbox_checked(&self, _: i64) {
        dismiss_read(&self.0);
    }
}

async fn check_account(state: &AppState, account_id: i64) -> Result<()> {
    let mut session = connect_account(state, account_id).await?;
    // First what was done here, so that the server's older flags do not undo it.
    sync::run_ops(&state.db, &mut session, account_id).await?;
    sync::check_inbox(&state.db, &mut session, account_id, &Closed(state.db.clone())).await
}

/// The app is not in memory: look at each inbox with a database connection of our own.
async fn check_alone(database: &Path) -> Result<()> {
    if !database.exists() {
        return Ok(());
    }
    let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();
    let conn = store::open(database, &database_key(database).map_err(Error)?)?;
    if !wanted(&conn) {
        return Ok(());
    }
    let accounts = db::list_accounts(&conn)?;
    let state = AppState::new(conn);
    let state = &state;
    futures::future::join_all(accounts.into_iter().map(|account| async move {
        let key = format!("check_refused_{}", account.id);
        let refused = db::get_setting(&db::lock(&state.db), &key).ok().flatten().and_then(|at| at.parse::<i64>().ok());
        if refused.is_some_and(|at| now() - at < REFUSED_PAUSE) {
            return;
        }
        match tokio::time::timeout(ACCOUNT_LIMIT, check_account(state, account.id)).await {
            Ok(Err(e)) => {
                if e.0.starts_with(crate::imap::REFUSED) {
                    let _ = db::set_setting(&db::lock(&state.db), &key, &now().to_string());
                }
                eprintln!("Checking an account while closed failed: {}", e.0);
            }
            Err(_) => eprintln!("Checking an account while closed took too long."),
            Ok(Ok(())) => {}
        }
    }))
    .await;
    Ok(())
}

/// The app is in memory, but Android may have frozen it: its connections are likely dead. Have
/// it connect again, and keep it awake until each account has been looked through.
async fn check_in_app(app: &AppHandle) {
    let accounts = db::list_accounts(&db::lock(&app.state::<AppState>().db)).unwrap_or_default();
    // Only what a connection opened from now on has seen counts, not a sync that ended earlier.
    let before = crate::network::generation();
    let mut looked = looked().subscribe();
    crate::network::report();
    let all = looked.wait_for(|looked| accounts.iter().all(|a| looked.get(&a.id).is_some_and(|with| *with > before)));
    let _ = tokio::time::timeout(ACCOUNT_LIMIT, all).await;
}

fn check(data: &Path) {
    let _checking = CHECKING.lock().unwrap_or_else(|e| e.into_inner());
    stopping().send_replace(false);
    let started = APP_STARTED.load(Ordering::SeqCst);
    if started && APP.get().is_none() {
        return; // it is starting right now, and looks for mail itself
    }
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() else { return };
    let mut stop = stopping().subscribe();
    let database = data.join(DATABASE);
    runtime.block_on(async {
        let work = async {
            match APP.get() {
                Some(app) => check_in_app(app).await,
                None => {
                    if let Err(e) = check_alone(&database).await {
                        eprintln!("Checking for mail while closed failed: {}", e.0);
                    }
                }
            }
        };
        tokio::select! { _ = work => {}, _ = stop.wait_for(|stop| *stop) => {} }
    });
    runtime.shutdown_timeout(Duration::from_secs(1));
}

// ---------- calls from MailCheck.kt ----------

/// Before anything else of ours, in a check and in the app. `alone`: the window's framework has not
/// started. It sets up the context the key store needs, and ends the app if someone else did. So
/// that context is set up here only for a moment; MailCheck.kt keeps the framework out meanwhile.
#[no_mangle]
pub extern "system" fn Java_org_openwren_app_MailCheck_prepare(env: JNIEnv, class: JClass, context: JObject, alone: jboolean) -> jboolean {
    let kept = (|| -> jni::errors::Result<Java> { Ok(Java { vm: env.get_java_vm()?, class: env.new_global_ref(&class)?, context: env.new_global_ref(&context)? }) })();
    let Ok(kept) = kept else { return 0 };
    let java = JAVA.get_or_init(|| kept);
    if alone == 0 {
        return 1;
    }
    static KEYS: AtomicBool = AtomicBool::new(false);
    if !KEYS.load(Ordering::SeqCst) {
        // SAFETY: both pointers live as long as the process, and nothing else has set up the context.
        unsafe { ndk_context::initialize_android_context(java.vm.get_java_vm_pointer().cast(), java.context.as_obj().as_raw().cast()) };
        // The store takes references of its own.
        let ready = std::panic::catch_unwind(android_keys::use_keystore).is_ok_and(|r| r.is_ok());
        // SAFETY: it was set up just above.
        unsafe { ndk_context::release_android_context() };
        KEYS.store(ready, Ordering::SeqCst);
    }
    KEYS.load(Ordering::SeqCst) as jboolean
}

/// Look for new mail. Returns when that is done or was stopped.
#[no_mangle]
pub extern "system" fn Java_org_openwren_app_MailCheck_run(mut env: JNIEnv, _: JClass, data: JString) {
    let Ok(data) = env.get_string(&data).map(|d| PathBuf::from(String::from(d))) else { return };
    // Nothing may unwind into Java.
    let _ = std::panic::catch_unwind(|| check(&data));
}

/// Android wants the job to end.
#[no_mangle]
pub extern "system" fn Java_org_openwren_app_MailCheck_stop(_: JNIEnv, _: JClass) {
    stopping().send_replace(true);
}

/// A notification was tapped.
#[no_mangle]
pub extern "system" fn Java_org_openwren_app_MailCheck_opened(_: JNIEnv, _: JClass, id: jlong) {
    *OPENED.lock().unwrap() = Some(id);
    if let Some(app) = APP.get() {
        let _ = app.emit("opened-mail", ());
    }
}

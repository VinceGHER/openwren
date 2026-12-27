//! Which new mail is announced, against the local Dovecot test server:
//! `OPENWREN_TEST_IMAP=127.0.0.1:3143 cargo test --test announce_sync`

use std::sync::{Arc, Mutex};

use openwren_lib::db::{self, Db};
use openwren_lib::model::{AccountSettings, ImapSettings, Progress, Security};
use openwren_lib::sync::{self, NewMail, Notifier};
use openwren_lib::{imap, store};

#[derive(Default)]
struct Told(Mutex<Vec<String>>);
impl Notifier for Told {
    fn progress(&self, _: Progress) {}
    fn changed(&self, _: i64) {}
    fn new_mail(&self, _: i64, mail: &[NewMail]) {
        self.0.lock().unwrap().extend(mail.iter().map(|m| format!("{}: {}", m.from, m.subject)));
    }
}
impl Told {
    fn take(&self) -> Vec<String> {
        let mut told = std::mem::take(&mut *self.0.lock().unwrap());
        told.sort();
        told
    }
}

#[tokio::test]
async fn new_mail_is_announced_once_also_by_the_check_while_closed() {
    let Ok(target) = std::env::var("OPENWREN_TEST_IMAP") else {
        eprintln!("OPENWREN_TEST_IMAP not set; skipping");
        return;
    };
    let (host, port) = target.split_once(':').unwrap();
    let user = format!("announce-{}@work.test", std::process::id());
    let settings = ImapSettings { host: host.into(), port: port.parse().unwrap(), security: Security::None, username: user.clone() };
    let db: Db = Arc::new(Mutex::new(store::open_in_memory().unwrap()));
    let account = db::insert_account(&db::lock(&db), &user, "Ann", "imap", &AccountSettings { imap: Some(settings.clone()), ..Default::default() }).unwrap();
    let mut session = imap::connect(&settings, "pass").await.unwrap();
    let mail = |subject: &str| format!("From: Friend <friend@contoso.example>\r\nTo: {user}\r\nSubject: {subject}\r\nMessage-ID: <{subject}@openwren.test>\r\n\r\nHello\r\n");
    let told = Told::default();

    // Before the first sync there is no inbox to compare with: the check leaves it to the app.
    session.append("INBOX", None, None, mail("old")).await.unwrap();
    sync::check_inbox(&db, &mut session, account, &told).await.unwrap();
    sync::sync_headers(&db, &mut session, account, &told).await.unwrap();
    assert!(told.take().is_empty());

    session.append("INBOX", None, None, mail("one")).await.unwrap();
    session.append("INBOX", None, None, mail("two")).await.unwrap();
    session.append("INBOX", Some("(\\Seen)"), None, mail("read")).await.unwrap();
    sync::check_inbox(&db, &mut session, account, &told).await.unwrap();
    assert_eq!(told.take(), ["Friend: one", "Friend: two"]);
    // Neither another check nor the app tells of it again.
    sync::check_inbox(&db, &mut session, account, &told).await.unwrap();
    sync::sync_headers(&db, &mut session, account, &told).await.unwrap();
    assert!(told.take().is_empty());

    // The app was ended after storing a message and before announcing it.
    let id = db::lock(&db).query_row("SELECT id FROM messages WHERE subject = 'one'", [], |r| r.get(0)).unwrap();
    db::set_to_announce(&db::lock(&db), id).unwrap();
    sync::check_inbox(&db, &mut session, account, &told).await.unwrap();
    assert_eq!(told.take(), ["Friend: one"]);
}

//! Files attached to a message being written: reading them, and keeping copies of dropped ones
//! and, on Android, of picked ones.
//!
//! The page is given a dropped file's name and content, never where it is on disk, and Android's
//! file picker gives an address that stops working. So the content is kept until its message is
//! sent or deleted. Each copy is encrypted with a key of its own, which is in the database. Its
//! path is `…/files/dropped/<random>/<name>`, but on disk there is only the file `<random>`: the
//! name is not readable there either.

use std::path::{Path, PathBuf};

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use rusqlite::{params, Connection, OptionalExtension};

use crate::db::{self, Db};
use crate::error::{Error, Result};

/// A draft being written is saved within seconds. A copy that nothing uses after this long is left over.
const UNSAVED_FOR: i64 = 3600;

/// The largest file picked on Android: it is in memory while it is encrypted. The page has the
/// same limit for dropped files (`DROP_LIMIT` in composeParts.tsx).
#[cfg(target_os = "android")]
pub const LIMIT: u64 = 50 * 1024 * 1024;

/// The content of a picked file of at most `limit` bytes. The size its app tells may be missing or
/// wrong, so reading stops there.
#[cfg(any(target_os = "android", test))]
pub fn read_limited(file: &mut impl std::io::Read, name: &str, limit: u64) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut content = Vec::new();
    file.take(limit + 1).read_to_end(&mut content).map_err(|e| Error(format!("Could not read {name}: {e}")))?;
    if content.len() as u64 > limit {
        return Err(Error(format!("{name} is larger than {} MB, too large to attach.", limit / (1024 * 1024))));
    }
    Ok(content)
}

/// True for a row of `dropped_files` that no draft and no message waiting to be sent uses.
const UNUSED: &str = "NOT EXISTS (SELECT 1 FROM drafts d WHERE instr(d.content, json_quote(dropped_files.path)) > 0)
    AND (outbox_id IS NULL OR outbox_id NOT IN (SELECT id FROM outbox))";

fn dir(data: &Path) -> PathBuf {
    data.join("files").join("dropped")
}

/// Where the encrypted content of a dropped file is.
fn sealed(path: &str) -> Option<&Path> {
    Path::new(path).parent()
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|e| Error(format!("No random numbers available: {e}")))?;
    Ok(bytes)
}

fn cipher(key: &[u8]) -> Result<LessSafeKey> {
    Ok(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).map_err(|_| Error("The key of an attached file is damaged.".into()))?))
}

/// Each key encrypts one file once, so the nonce need not vary.
fn nonce() -> Nonce {
    Nonce::assume_unique_for_key([0; 12])
}

/// Keep an encrypted copy of a dropped file and return its path. `data` is the app's data folder.
pub fn keep(db: &Db, data: &Path, name: &str, mut content: Vec<u8>, now: i64) -> Result<String> {
    // Only the name itself: it must never choose the folder.
    let name = name.rsplit(['/', '\\']).next().filter(|n| !["", ".", ".."].contains(n)).unwrap_or("file");
    let key: [u8; 32] = random()?;
    cipher(&key)?.seal_in_place_append_tag(nonce(), Aad::empty(), &mut content).map_err(|_| Error(format!("Could not encrypt {name}.")))?;
    let file = dir(data).join(format!("{:016x}", u64::from_ne_bytes(random()?)));
    crate::write_private(&dir(data), &file, &content).map_err(|e| Error(format!("Could not keep {name}: {e}")))?;
    let path = file.join(name).to_string_lossy().into_owned();
    let added = db::lock(db).execute("INSERT INTO dropped_files (path, key, kept_at) VALUES (?1, ?2, ?3)", params![path, key, now]);
    if let Err(e) = added {
        let _ = std::fs::remove_file(&file);
        return Err(e.into());
    }
    Ok(path)
}

/// The key of a dropped file; None for any other path.
fn key_of(conn: &Connection, path: &str) -> Result<Option<Vec<u8>>> {
    Ok(conn.query_row("SELECT key FROM dropped_files WHERE path = ?1", [path], |r| r.get(0)).optional()?)
}

pub fn was_dropped(conn: &Connection, path: &str) -> Result<bool> {
    Ok(key_of(conn, path)?.is_some())
}

/// The content of an attached file. Only files the user chose or dropped are ever read.
pub fn read(db: &Db, path: &str) -> Result<Vec<u8>> {
    let (key, picked) = {
        let conn = db::lock(db);
        (key_of(&conn, path)?, db::was_picked(&conn, path)?)
    };
    let name = Path::new(path).file_name().and_then(|n| n.to_str()).unwrap_or("the file");
    let unreadable = |e: std::io::Error| Error(format!("Could not read {name}: {e}"));
    let (Some(key), Some(file)) = (key, sealed(path)) else {
        if !picked {
            return Err(Error(format!("{path} was not chosen with \"Attach\". Remove it and attach it again.")));
        }
        return std::fs::read(path).map_err(unreadable);
    };
    let mut content = std::fs::read(file).map_err(unreadable)?;
    let length = cipher(&key)?.open_in_place(nonce(), Aad::empty(), &mut content).map_err(|_| Error(format!("The copy of {name} is damaged. Remove it and attach it again.")))?.len();
    content.truncate(length);
    Ok(content)
}

fn paths(conn: &Connection, condition: &str, value: i64) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("SELECT path FROM dropped_files WHERE {condition}"))?;
    let found = stmt.query_map([value], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    Ok(found)
}

/// The dropped files a saved draft attaches.
pub fn in_draft(conn: &Connection, draft: i64) -> Result<Vec<String>> {
    paths(conn, "EXISTS (SELECT 1 FROM drafts d WHERE d.id = ?1 AND instr(d.content, json_quote(dropped_files.path)) > 0)", draft)
}

/// Delete those of these copies that nothing uses any more. The key goes first: without it
/// the content cannot be read, even if the file cannot be deleted until the next start.
pub fn release(conn: &Connection, paths: &[String]) -> Result<()> {
    for path in paths {
        if conn.execute(&format!("DELETE FROM dropped_files WHERE path = ?1 AND {UNUSED}"), [path])? > 0 {
            if let Some(file) = sealed(path) {
                let _ = std::fs::remove_file(file);
            }
        }
    }
    Ok(())
}

/// A message with these files waits to be sent. Sending can be undone, so their copies stay until then.
pub fn queued(conn: &Connection, paths: &[String], outbox_id: i64) -> Result<()> {
    for path in paths {
        conn.execute("UPDATE dropped_files SET outbox_id = ?2 WHERE path = ?1", params![path, outbox_id])?;
    }
    Ok(())
}

/// Sending was undone: the message becomes a draft again, which is saved in a moment.
pub fn unqueued(conn: &Connection, outbox_id: i64, now: i64) -> Result<()> {
    conn.execute("UPDATE dropped_files SET outbox_id = NULL, kept_at = ?2 WHERE outbox_id = ?1", [outbox_id, now])?;
    Ok(())
}

/// The message has left the outbox for good.
pub fn sent(conn: &Connection, outbox_id: i64) -> Result<()> {
    release(conn, &paths(conn, "outbox_id = ?1", outbox_id)?)
}

/// Delete copies that never got into a draft, for example when a new message was discarded at once.
pub fn forget_leftovers(conn: &Connection, now: i64) -> Result<()> {
    release(conn, &paths(conn, "kept_at < ?1", now - UNSAVED_FOR)?)
}

/// At the start no message is being written yet: delete every copy nothing uses, and files without a key.
pub fn clean(conn: &Connection, data: &Path) -> Result<()> {
    release(conn, &paths(conn, "?1 = 0", 0)?)?;
    let used = paths(conn, "?1 = 0", 0)?;
    let Ok(files) = std::fs::read_dir(dir(data)) else { return Ok(()) };
    for file in files.flatten() {
        if !used.iter().any(|path| sealed(path) == Some(&file.path())) {
            let _ = std::fs::remove_file(file.path());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::sync::{Arc, Mutex};

    /// A database with one account, and a folder of its own that is removed afterwards.
    struct Place(Db, PathBuf);
    impl Place {
        fn new(name: &str) -> Self {
            let conn = crate::store::open_in_memory().unwrap();
            conn.execute("INSERT INTO accounts (id, address, kind) VALUES (1, 'ann@example.test', 'imap')", []).unwrap();
            Place(Arc::new(Mutex::new(conn)), std::env::temp_dir().join(format!("openwren-{name}-{}", std::process::id())))
        }
        fn drop_file(&self, name: &str) -> String {
            keep(&self.0, &self.1, name, b"the secret plan".to_vec(), 1000).unwrap()
        }
        fn save(&self, draft: Option<i64>, files: &[&String]) -> i64 {
            let content = serde_json::json!({ "attachments": files }).to_string();
            db::save_draft(&db::lock(&self.0), draft, 1, &content, "m@example.test", 1000).unwrap()
        }
        fn files(&self) -> usize {
            std::fs::read_dir(dir(&self.1)).map_or(0, |d| d.count())
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.1);
        }
    }

    #[test]
    fn a_dropped_file_is_encrypted_on_disk_and_reads_back() {
        let place = Place::new("sealed");
        let path = place.drop_file("report.pdf");
        assert!(path.ends_with("report.pdf"));
        let on_disk = std::fs::read(sealed(&path).unwrap()).unwrap();
        assert!(!on_disk.windows(6).any(|w| w == b"secret"));
        assert!(!sealed(&path).unwrap().to_string_lossy().contains("report"));
        assert_eq!(read(&place.0, &path).unwrap(), b"the secret plan");
        // The same file again has another key.
        assert_ne!(on_disk, std::fs::read(sealed(&place.drop_file("report.pdf")).unwrap()).unwrap());
        // A changed copy is refused, not sent.
        std::fs::write(sealed(&path).unwrap(), &on_disk[1..]).unwrap();
        assert!(read(&place.0, &path).unwrap_err().0.contains("damaged"));
        let empty = keep(&place.0, &place.1, "empty.txt", Vec::new(), 1000).unwrap();
        assert!(read(&place.0, &empty).unwrap().is_empty());
    }

    #[test]
    fn a_picked_file_that_is_too_large_is_refused_without_reading_it_all() {
        const MB: u64 = 1024 * 1024;
        assert_eq!(read_limited(&mut std::io::repeat(1).take(MB), "fits.zip", MB).unwrap().len() as u64, MB);
        // Without an end, reading it all would never return.
        let refused = read_limited(&mut std::io::repeat(1), "film.mov", MB).unwrap_err();
        assert!(refused.0.contains("film.mov is larger than 1 MB"));
    }

    #[test]
    fn a_name_cannot_choose_the_folder_and_other_paths_are_not_read() {
        let place = Place::new("names");
        for sly in ["../../evil.sh", "..\\..\\evil.sh", "/etc/evil.sh"] {
            let path = place.drop_file(sly);
            assert_eq!(sealed(&path).unwrap().parent().unwrap(), dir(&place.1));
            assert!(path.ends_with("evil.sh"));
        }
        assert!(place.drop_file("..").ends_with("file"));
        assert!(read(&place.0, "/etc/hostname").unwrap_err().0.contains("was not chosen"));
    }

    #[test]
    fn a_copy_goes_when_its_draft_no_longer_attaches_it() {
        let place = Place::new("drafts");
        let (a, b) = (place.drop_file("a.txt"), place.drop_file("b.txt"));
        let draft = place.save(None, &[&a, &b]);
        let before = in_draft(&db::lock(&place.0), draft).unwrap();
        assert_eq!(before.len(), 2);
        place.save(Some(draft), &[&b]);
        release(&db::lock(&place.0), &before).unwrap();
        assert!(read(&place.0, &a).is_err());
        assert!(read(&place.0, &b).is_ok());
        db::delete_draft(&db::lock(&place.0), draft).unwrap();
        release(&db::lock(&place.0), &before).unwrap();
        assert_eq!(place.files(), 0);
    }

    #[test]
    fn a_copy_outlives_its_draft_until_the_message_is_sent() {
        let place = Place::new("outbox");
        let path = place.drop_file("a.txt");
        let queue = || {
            let conn = db::lock(&place.0);
            let id = db::queue_outgoing(&conn, 1, b"raw", "ann@example.test", &[], "", "", 0).unwrap();
            queued(&conn, std::slice::from_ref(&path), id).unwrap();
            release(&conn, std::slice::from_ref(&path)).unwrap(); // its draft is deleted
            id
        };
        let id = queue();
        assert_eq!(place.files(), 1);
        {
            let conn = db::lock(&place.0);
            assert!(db::remove_outgoing(&conn, id).unwrap());
            unqueued(&conn, id, 5000).unwrap();
            forget_leftovers(&conn, 5000 + UNSAVED_FOR).unwrap();
        }
        assert!(read(&place.0, &path).is_ok(), "undone: the message is written on");
        let id = queue();
        let conn = db::lock(&place.0);
        db::remove_outgoing(&conn, id).unwrap();
        sent(&conn, id).unwrap();
        drop(conn);
        assert_eq!(place.files(), 0);
    }

    #[test]
    fn leftovers_are_deleted_and_drafts_keep_theirs() {
        let place = Place::new("leftovers");
        let (kept, lost) = (place.drop_file("kept.txt"), place.drop_file("lost.txt"));
        place.save(None, &[&kept]);
        let conn = db::lock(&place.0);
        forget_leftovers(&conn, 1000 + UNSAVED_FOR).unwrap();
        assert!(was_dropped(&conn, &lost).unwrap(), "it may be in a message being written");
        forget_leftovers(&conn, 1001 + UNSAVED_FOR).unwrap();
        assert!(!was_dropped(&conn, &lost).unwrap());
        std::fs::write(dir(&place.1).join("no key"), b"").unwrap();
        clean(&conn, &place.1).unwrap();
        drop(conn);
        assert_eq!(place.files(), 1);
        assert!(read(&place.0, &kept).is_ok());
    }
}

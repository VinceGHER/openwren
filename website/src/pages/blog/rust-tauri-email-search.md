---
layout: ../../layouts/Post.astro
title: "Building an email client that searches years of mail instantly with Rust, Tauri and a local database"
description: "How OpenWren is built: a Rust engine, a React interface in Tauri 2, and an encrypted SQLite database with a full-text index. A 14 MB download, about half a second to start, and 30 ms to search 200,000 messages."
date: "2026-12-10"
image: /og.png
---

# Building an email client that searches years of mail instantly with Rust, Tauri and a local database

I built [OpenWren](https://openwren.app) because I could not find an email client for Linux that I liked. I wanted something modern, fast and private. It is now a free, open-source client for Linux, Windows and macOS, and this post is about how it is put together and what I learned building it.

The short version: a Rust engine, a React interface inside Tauri 2, and one encrypted SQLite file that holds the mail and its full-text index. The result is a 14 MB download that starts in about half a second and searches 200,000 messages in 30 ms for a typical word.

![OpenWren, the private, open-source email client](https://openwren.app/og.png)

## The shape of the app

There are three parts, and one rule between them.

| Part | What it does |
|---|---|
| **Rust** | The engine: sync, parsing, search, sending, encryption |
| **Tauri 2** | The window, using the system's web view (WebKitGTK on Linux) |
| **React 19 + TypeScript** | The interface |

The rule: **the interface never touches the network or the database.** It calls commands in the Rust engine and listens for events. Everything it shows is read from the local database, which is why lists and messages appear at once instead of waiting on a server.

Tauri is the reason the download is small. It does not bundle a browser engine; it uses the one the system already has. The `.deb` and `.rpm` are 14 MB.

## No server in between

OpenWren talks to your mail servers directly. There is no OpenWren server that sees your mail.

- **IMAP** through `async-imap` on `tokio`, with TLS from `rustls`.
- **SMTP** for sending through `lettre`.
- **Gmail** over IMAP with an app password, and **Outlook** with Microsoft sign-in.
- Passwords live in the system keyring (the Secret Service on Linux, the Keychain on macOS, the Credential Manager on Windows) through the `keyring` crate, never in OpenWren's files.

For each account, a background task keeps the local database in step with the server:

1. Send the changes you made (moves, flags, drafts), queued if you were offline.
2. Fetch the folder list, then every folder's headers and flags, inbox first.
3. Download the text of the newest messages straight away, the rest in the background.
4. Wait for the server to announce new mail with IMAP IDLE.

Mail HTML is cleaned in Rust with `ammonia`, then shown in a sandboxed frame with scripts off and network access blocked until you choose "Show images".

## One encrypted file

All mail lives in a single SQLite database, encrypted with SQLCipher. In `Cargo.toml` that is one line:

```toml
rusqlite = { version = "0.32", features = ["bundled-sqlcipher-vendored-openssl"] }
```

The key is 64 hex digits kept in the system keyring. Opening the database is a `PRAGMA key`, then a read to check the key was right, since a wrong key only shows when the file is first read. A database left unencrypted by an early version is converted in place with `sqlcipher_export`.

Encryption is cheap here: opening the encrypted database takes 0.35 ms on a 50,000-message mailbox.

## Full-text search in the same file

The search index is not a separate file next to the mail. It is an FTS5 table inside the same encrypted database, so there is no readable copy of your mail's text on the disk:

```sql
CREATE VIRTUAL TABLE search_index USING fts5 (
  subject, sender, recipients, body,
  tokenize = 'unicode61 remove_diacritics 2'
);
```

`remove_diacritics` means "resume" finds "résumé". The row id is the message id, so a search joins straight back to the message.

Headers arrive first, and each one is indexed immediately with an empty body. The body is filled in when the text is downloaded. So a new account is searchable by sender, recipient and subject within minutes, and the full text catches up in the background. Until it does, "Search the server for more" asks the mail server.

The search box has a small parser that turns what you type into an FTS5 expression. A single word becomes a prefix match, so `invoic` finds "invoices"; quotes keep a phrase together; and operators like `from:`, `subject:`, `has:attachment`, `before:2024-01-31` and `in:archive` become SQL conditions next to the `MATCH`.

Results in the search box are ordered newest first, not by relevance. Ranking them by how well they match is on the list of things search does not do yet.

There is a second, ranked search, used when you ask your mailbox a question with the optional AI. It ORs the words together, lets FTS5 order by `rank` (BM25), and checks dates and folders afterwards:

```rust
// The index ranks; folders and dates are checked after, one message at a time, since a
// ranked query cannot also group the copies of a message.
let mut ranked = conn.prepare(
    "SELECT rowid FROM search_index WHERE search_index MATCH ?1 ORDER BY rank LIMIT 200")?;
```

## The numbers

These come from the project's own benchmarks, on an encrypted, synthetic mailbox generated from a fixed seed, on an Intel Core Ultra 7 155H laptop with Ubuntu 26.04. The [benchmarks page](https://openwren.app/benchmarks/) has the method and the commands to rerun them.

**The app** (50,000 messages):

| What | Result |
|---|---|
| Start-up, first start | 0.64 s |
| Start-up, later starts | 0.57 s (median of 4) |
| Memory, idle with the inbox open | 288 MB |
| Processor while idle | 0.2% of one core |
| Download | 14 MB |

**The engine** (200,000 messages, 628 MB encrypted database, median):

| Operation | Time |
|---|---|
| Open the encrypted database | 0.32 ms |
| Show a folder (first 100 messages) | 0.12 ms |
| Open a message | 0.05 ms |
| Search: one rare word | 29 ms |
| Search: `from:kane invoice` | 30 ms |
| Search: one common word | 185 ms |
| Search: two words | 193 ms |

**Sync** from a local Dovecot server: 2,758 headers and 541 message texts per second. A real server over the internet is slower; this is what the app itself keeps up with.

No other mail app was measured, so there is no comparison table. A fair one needs the same mailbox in each app on the same machine.

## What I learned

**Measure before you optimise.** Writing the benchmarks found three slow spots I had not noticed. Showing a folder sorted the whole folder each time: 187 ms at 200,000 messages, now 0.12 ms. Pinned messages were found by walking the folder: 157 ms, now 0.01 ms. And a once-a-second check for snoozed mail read the whole mailbox, burning 20.6 s of processor time every 5 idle minutes; now 0.54 s.

**Search cost grows with the number of matches.** A word found in a few hundred messages takes 30 ms among 200,000. A word found in most of the mailbox takes 185 ms, because every match is found and then sorted by date. That worst case is known future work.

**The system web view is a trade-off.** It keeps the download at 14 MB, but most of the 288 MB of memory is WebKit, not the Rust engine.

**A dumb interface is a fast interface.** Because the UI only reads from the local database through commands, opening a message is a 0.05 ms query, and nothing waits on the network.

**Be honest about the gaps.** Search does not rank by relevance in the search box, does not correct typos, does not search inside attachments, and does not split Chinese, Japanese or Korean text into words yet. They are listed on the [search page](https://openwren.app/search/).

## Try it

OpenWren is free and open source (Apache-2.0). The mail app has no price and no account; there is an optional paid AI service, and you can also use your own model for free. Download it at [openwren.app](https://openwren.app), and read or build the code at [github.com/VinceGHER/openwren](https://github.com/VinceGHER/openwren). If you like it, a ⭐ helps it get found.

_Drafted with AI help, reviewed and edited by the author._

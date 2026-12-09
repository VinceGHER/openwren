---
layout: ../layouts/Base.astro
title: Docs
fullTitle: "OpenWren docs: accounts, AI features, search operators"
sidebar: true
description: How to use the OpenWren email client. Adding a Gmail or IMAP account, the AI features, Proton Mail Bridge, keyboard shortcuts and search operators.
---

# OpenWren docs

<p class="lead">Short answers for setting up and using OpenWren: accounts, the AI features, shortcuts and search operators.</p>

<div class="grid-4 docs-start">
  <a class="card" href="#adding-an-account"><h3>Add an account</h3><p>Gmail, Outlook, any IMAP</p></a>
  <a class="card" href="#ai-features"><h3>AI features</h3><p>Switch on, use, what is sent</p></a>
  <a class="card" href="#keyboard-shortcuts"><h3>Shortcuts</h3><p>Every key in one list</p></a>
  <a class="card" href="#search"><h3>Search operators</h3><p>from:, before:, has:</p></a>
</div>

## Adding an account

Choose "Add account" and pick the type. OpenWren supports IMAP accounts and Gmail. POP3 is not supported.

### IMAP

Enter your address and password. The server names are guessed from your address (`imap.` and `smtp.` plus your domain). Correct them if your provider uses other names.

Your password is kept in the system keyring.

To change an account's details later, remove the account and add it again.

## Gmail with an app password

Gmail does not accept your normal Google password in a mail app. Use an app password instead.

1. Turn on 2-step verification in your Google account, if it is not on yet.
2. Create an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords). You can name it "OpenWren".
3. In OpenWren, choose "Add account", pick Google, and enter your Gmail address and the 16-letter app password.

The app password is stored in your system keyring. You can remove it at any time in your Google account.

### Sign in with Google instead (advanced)

The add-account dialog also offers "Advanced: sign in with Google instead". This route needs your own Google OAuth client:

1. In the Google Cloud console, create a project and enable the Gmail API.
2. Configure the OAuth consent screen, add the scope `https://mail.google.com/`, and add your address as a test user.
3. Create credentials of type "OAuth client ID", application type "Desktop app".
4. Paste the client ID and secret into Settings, under Accounts.
5. Choose "Add account", Google, and sign in in the browser.

While the Google project is in "Testing" status, Google expires the sign-in after about a week.

### Gmail labels

Gmail labels are shown as folders. "All Mail", "Starred" and "Important" are left out to avoid duplicates, and a message with several labels appears once per label.

## Proton Mail with Proton Mail Bridge

Proton Mail works through [Proton Mail Bridge](https://proton.me/mail/bridge), a program from Proton that runs on your computer. Choose the IMAP account type and enter the values Bridge shows, with security set to "None":

| | Server | Port | Security |
|---|---|---|---|
| Incoming | `127.0.0.1` | `1143` | None |
| Outgoing | `127.0.0.1` | `1025` | None |

The password is the one Bridge shows for the account, not your Proton password. The ports are Bridge's defaults; use the ones it shows if you changed them.

"None" is safe here because the connection never leaves your computer, and OpenWren allows it only for a server on this computer. Choosing an encrypted connection to Bridge fails with a certificate error, because Bridge makes its own certificate.

## AI features

The AI features are off until you switch them on, in the welcome screens or with the switch beside the title in Settings → AI. The [AI page](/ai/) says what they send and what they cost.

### Switching them on

- **OpenWren AI:** pick one of your mail addresses and a plan, and press "Start the free trial". The service mails a code, which the app reads from your inbox by itself. Your browser then opens the payment page for the card. When that is done the app carries on; there is no password.
- **Your own server and key:** enter the server's address, the model's name and a key, then "Test". Any server that speaks the OpenAI API works. "Answer without thinking first" makes models that think before they answer faster; it works with OpenRouter.

### Using them

- **Summarise:** the button above an open message.
- **Write for me:** a switch in the reply box and in a new mail. Type what the mail should say and press Enter. "Discard" takes the draft out and brings your note back, so you can change it and ask again.
- **Rewrite:** select text you wrote, say what to change and press Enter. The change is shown in the mail with "Keep" and "Discard".

### What is sent

- Settings → AI → "What may be sent" shows the rules, your never-send list (senders, domains, folders, accounts) and every request of the last 30 days with its exact text.
- "Show me the text before it is sent" opens each request for you to read, edit or cancel.
- Settings → AI → "Memory" lists the notes the AI keeps about how you write and about the people you write to. Each can be deleted, and the memory can be switched off.
- "Show how long each answer took" is for comparing models.

## Keyboard shortcuts

| Action | Keys |
|---|---|
| Search | <kbd>Ctrl</kbd>+<kbd>K</kbd> |
| New mail | <kbd>Ctrl</kbd>+<kbd>N</kbd> |
| Send | <kbd>Ctrl</kbd>+<kbd>Enter</kbd> |
| Delete | <kbd>Delete</kbd> |
| Archive | <kbd>Backspace</kbd> |
| Reply | <kbd>Ctrl</kbd>+<kbd>R</kbd> |
| Reply all | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> |
| Forward | <kbd>Ctrl</kbd>+<kbd>F</kbd> |
| Mark read | <kbd>Ctrl</kbd>+<kbd>Q</kbd> |
| Mark unread | <kbd>Ctrl</kbd>+<kbd>U</kbd> |
| Flag | <kbd>Insert</kbd> |
| Next or previous message | <kbd>Down</kbd> or <kbd>Up</kbd> |
| Undo the last action | <kbd>Ctrl</kbd>+<kbd>Z</kbd> |
| Add to the selection | <kbd>Ctrl</kbd>+click |
| Select a range | <kbd>Shift</kbd>+click |

## Search

Search covers the whole mailbox, in all accounts at once, including mail that is many years old. The [search page](/search/) explains how it works. Filters narrow the results by account, attachments, or date: the past year, older than one or two years, or a range you choose.

"Search the server for more" also looks through mail text that has not been downloaded yet.

### Search operators

| Operator | Finds |
|---|---|
| `from:` | Mail from a sender, for example `from:anna` |
| `to:` | Mail sent to a recipient |
| `subject:` | Words in the subject |
| `has:attachment` | Mail with attachments |
| `is:unread` | Unread mail |
| `is:flagged` | Flagged mail |
| `before:2024-01-31` | Mail before a date |
| `after:` | Mail after a date, written the same way as `before:` |
| `in:folder` | Mail in a folder, for example `in:archive` |

## Privacy features

- **Remote images** are blocked until you click "Show images".
- **Trackers:** tracking pixels and tracking codes in links are removed.
- **Warnings:** suspicious mail is flagged.
- **Unsubscribe:** mailings can be unsubscribed from inside the app. The request is sent only after you confirm it.
- **Usage count:** the anonymous daily request can be switched off in Settings → Privacy.
- **New versions:** a few times a day OpenWren downloads one small public file that names the newest version. The request carries nothing about you; it can be switched off in Settings → Privacy.

The [privacy page](/privacy/) lists every network request the app makes.

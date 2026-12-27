---
layout: ../layouts/Base.astro
title: Privacy
wide: true
description: Every network request the OpenWren email client makes, what the daily usage request contains, and what is never collected.
---

# Privacy

<p class="lead">OpenWren has no server that sees your mail. This page lists every network request the app makes, and to whom.</p>

<div class="grid-4">
  <div class="card"><h3>Your mail stays with you</h3><p>Encrypted on your computer or phone. The app talks to your mail servers.</p></div>
  <div class="card"><h3>Two requests of its own</h3><p>A version check and an anonymous count. Each has a switch.</p></div>
  <div class="card"><h3>AI is off by default</h3><p>When on, it sends only what you ask about, with details masked.</p></div>
  <div class="card"><h3>Never collected</h3><p>No name, no address, no mail, no identifier.</p></div>
</div>

## Every network request

| Request | When | Goes to | Control |
|---|---|---|---|
| Mail sync and sending (IMAP and SMTP) | Whenever the app syncs or you send mail | Your mail servers | Always |
| Google sign-in | Only if you choose to sign in with Google, and once more when you remove that account, to cancel its access | Google | Your choice |
| Microsoft sign-in | Only if you add an Outlook account, and about once an hour while it is in use, to renew its access | Microsoft | Your choice |
| Remote images | Only when you click "Show images" on a message | The servers the message points to | You ask |
| Unsubscribe | Only when you confirm that you want to unsubscribe from a mailing | The mailing's sender | You ask |
| Anonymous usage request | Once a day, only if you chose to be counted | `stats.openwren.app` | Only if you said yes |
| Looking for a new version | A few times a day, unless you switch it off; not on Android | `packages.openwren.app` | Can be switched off |
| Installing an update | Only when you click "Install and restart" (AppImage, Windows, macOS) | `packages.openwren.app` | You ask |
| A summary, a draft, a rewrite or an answer from a model | Only if you entered a model server in Settings, AI, and only when you ask for one | The model server you entered, or OpenWren AI | Off until you switch it on |

There are no others. Sender logos for well-known companies are bundled with the app and are not fetched online.

<h2 id="delete-your-data">Deleting your data</h2>

You can have your data deleted at any time, without giving a reason, in the OpenWren app or by email.

- **Your OpenWren AI account, in the app.** Open Settings → AI, then the menu beside your address, and choose "Delete account". It ends the subscription and deletes the account at once.
- **Your OpenWren AI account, by email.** You do not need the app. Write to [info@openwren.app](mailto:info@openwren.app?subject=Delete%20my%20OpenWren%20AI%20account) from the address of the account, with the subject "Delete my OpenWren AI account". We end the subscription and delete the account within 30 days, and tell you when it is done.
- **What is deleted.** Your email address, whether you have a subscription, and your daily token counts. The count of codes mailed to your address that day, which cannot be read back, is removed separately, after that day.
- **What is kept.** Polar sells the subscription and keeps its own records of the sale; ask Polar about those. If you wrote to us, we keep that email only as long as we need it to answer you.
- **Mail on your computer or phone.** Remove the account in Settings → Accounts. This deletes its local mail and its saved password or sign-in token. Nothing changes on your mail server. We hold no copy, so there is nothing to ask us for.
- **The anonymous usage count.** It carries no identifier, so we cannot find or delete one person's share of it. You can stop it in Settings → Privacy.

<h2 id="contact">Contact</h2>

Questions about privacy: [info@openwren.app](mailto:info@openwren.app). For anything that may be public, there are also [GitHub issues](https://github.com/VinceGHER/openwren/issues).

## The details

The full text, section by section. Nothing is left out; it is only folded.

<details class="fold" id="google-user-data" open>
<summary><span>Google user data<small>What is accessed, how it is used, stored, shared and deleted. Limited Use.</small></span></summary>

This section describes how the OpenWren app accesses, uses, stores and shares Google user data when you add a Gmail account with "Sign in with Google". OpenWren is a mail program that runs on your own computer. It is an open-source project, maintained by VinceGHER on GitHub, and its source code is public at [github.com/VinceGHER/openwren](https://github.com/VinceGHER/openwren).

### What Google user data OpenWren accesses

With your permission, OpenWren asks Google for the Gmail scope `https://mail.google.com/`. Through it the app accesses:

- your Gmail messages: senders, recipients, subjects, dates, text and attachments
- your Gmail folders and labels, and whether a message is read, starred, a draft or deleted
- your Gmail address, which you type in yourself

It accesses nothing else in your Google account: not your contacts, calendar, files, photos or profile.

### How OpenWren uses Google user data

OpenWren uses this data only to work as your mail program:

- to download your mail to your computer and show it to you
- to search your mail, on your computer
- to send the messages you write, and to save your drafts
- to apply the changes you make: mark as read, star, move, archive, delete
- to protect you while you read: removing tracking pixels, warning about suspected phishing, and showing whether a sender was confirmed

All of this happens on your computer, with one exception that is off unless you switch it on: the AI features described under "The optional AI features" below. OpenWren does not use Google user data for advertising, for profiling, for market research or for any purpose other than these features.

### How Google user data is shared, transferred or disclosed

OpenWren does not share, transfer, sell or disclose Google user data to anyone, with one exception that you set up and start yourself: when you have switched the AI features on and ask for a summary, a draft or an answer, the text of the messages concerned is sent to the model server you entered or, if you chose OpenWren AI, to that service, which passes it to its model.

- Your mail travels directly between Google's servers and your computer. There is no OpenWren server in between, and the developer of OpenWren has no access to your mail, your address or your sign-in.
- No Google user data is included in the anonymous usage request or in the check for a new version, both described below.
- Data leaves your computer only when you ask for it yourself: when you send a message, it goes to Google's mail server for delivery; when you click "Show images", your computer loads the pictures from the servers the message names; when you confirm "Unsubscribe", a request goes to the mailing's sender; when you have switched the AI features on and ask for a summary, a draft or an answer, the text of the messages concerned goes to the model server you entered or to OpenWren AI, with names, email addresses, phone numbers, bank and card numbers replaced by placeholders.
- No person other than you reads your mail.

### How Google user data is stored and protected

- Your mail is stored only on your computer, in a database encrypted with SQLCipher (AES-256). The key of that database is kept in your system's password store (the Secret Service keyring on Linux, the Keychain on macOS, the Credential Manager on Windows).
- The sign-in token that Google gives OpenWren is kept in the same system password store, never in OpenWren's own files.
- Connections to Google use TLS encryption. OpenWren never sees your Google password: you enter it in your browser, on Google's own page.
- Attachments you open are written to a temporary folder readable by you only, which is emptied after 30 minutes and when OpenWren quits.

### How long Google user data is kept, and how to delete it

- Your mail stays in the database on your computer for as long as the account is added to OpenWren, so that you can read and search it without a connection.
- To delete it, remove the account in Settings → Accounts. This deletes the local copy of the account's mail and its sign-in token from your computer, and asks Google to cancel the token so that it stops working.
- You can also withdraw OpenWren's access at any time in your Google account, under [Third-party apps and services](https://myaccount.google.com/connections).
- Before you uninstall OpenWren, remove your accounts in Settings → Accounts, so that their sign-in tokens are deleted and cancelled as described above.
- Uninstalling OpenWren and deleting its data folder removes the mail it stored. On Linux the folder is `~/.local/share/org.openwren.app/`. The sign-in tokens of accounts you did not remove, and the key of the database, are not in that folder: they stay in your system's password store under the name "OpenWren". Delete those entries there (Passwords and Keys on Linux, Keychain Access on macOS, Credential Manager on Windows), or withdraw OpenWren's access in your Google account as described above.
- Because the developer never receives your data, there is nothing held elsewhere to delete. For questions about your data, open an issue at [github.com/VinceGHER/openwren/issues](https://github.com/VinceGHER/openwren/issues).

### Limited Use

OpenWren's use and transfer of information received from Google APIs to any other app adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

OpenWren does not use Google user data, or data obtained through Google Workspace APIs, to develop, improve or train artificial intelligence or machine learning models, and does not transfer it to anyone for that purpose. The optional AI features send text to the model server you chose only to produce the result you asked for. What that server keeps, and whether its provider uses it for training, is governed by your own agreement with that provider; OpenWren has no part in it. If you chose OpenWren AI instead, the service passes the text to its model and stores none of it, and the model's provider neither keeps it nor uses it for training.

### Changes

If the way OpenWren uses Google user data changes, this page is updated first, and the app asks for your consent again before using the data in a new way. The AI features are such a change: they stay off until you read what they send and switch them on, in Settings, AI or on the welcome screens. Last updated: 27 December 2026.

</details>

<details class="fold" id="the-optional-ai-features">
<summary><span>The optional AI features<small>What is sent, what is masked, what the service keeps.</small></span></summary>

OpenWren can summarise a conversation, draft a reply or a new mail from a short note, rewrite text you select, and answer a question from your mail. These features are off. They work only after you switch them on in Settings, AI or on the welcome screens, and either enter a model server that speaks the OpenAI API, with your own key, or sign in to OpenWren AI, a paid service described at the end of this section.

- **Nothing is sent on its own.** A request goes out only when you click "Summarise", press "Write" or "Change", or press Enter on a question. Before it goes, the app shows you the exact text, unless you switched that off.
- **To whom.** Only the server you entered, or OpenWren AI if you chose it. The key is kept in your system's password store. Plain `http://` is accepted only for a server on your own computer.
- **What is held back, always.** Mail from senders, domains, folders or accounts on your never-send list; mail with a sign-in code or a password reset; encrypted mail; mail that carries a warning; attached files.
- **What is cut or masked, always.** Quoted earlier messages and signatures are cut, and so is the part of every link after its question mark, where mailings put the codes that say who clicked. Names, email addresses, phone numbers, bank account and card numbers are replaced by placeholders such as `[NAME_1]` and put back into the answer on your computer. This is done on your computer without a model: addresses and numbers are found by their shape, and names are those of the people you have exchanged mail with. A name nobody wrote to you under is not found, and nothing hides what a message is about.
- **What is sent.** For a summary or a reply: the last messages of that conversation. For a new mail: your note and the recipients' names. For a rewrite: the selected text. For a question: first the question alone, so the model can say what to search for; then at most six messages that the search on your computer found. What the memory holds about a person goes along when that person is in the conversation, and what it holds about you goes along with every reply and new mail written for you. The memory is a list of short notes kept encrypted on your computer and nowhere else. A note is added when the model, in the same answer as a draft, names something lasting that your instruction revealed, such as "signs off with first name"; in the same way it can drop a note your instruction shows to be no longer true. You see each change, can undo it, and can switch this off under Settings, AI, Memory.
- **What you can check.** Settings, AI, "What may be sent" lists every request of the last 30 days with the exact text that was sent. The list stays on your computer.

### OpenWren AI, the optional paid service

OpenWren AI is a subscription for people who do not want to set up a model server. It is the only part of OpenWren that has an account and a server of ours. If you do not subscribe, none of this applies to you.

- **What the service keeps.** Your email address, from the moment you confirm it with the mailed code, also if you then do not subscribe; whether your subscription is running; how many tokens you used on each day, as one number a day, for the usage limits and for statistics on how much the service is used, kept until you delete the account; a sign-in code for up to 10 minutes, and how many codes were mailed to an address that day, both in a form that cannot be read back. There is no password.
- **Starting and signing in happen in the app.** You pick one of your mail addresses, the service mails it a 6-digit code, and OpenWren reads that code from your inbox on your computer: only the code's own mail is looked at, by its sender and subject, and nothing about your mailbox is sent. The card is entered on Polar's page in your browser; OpenWren never sees it.
- **What it does not keep.** The text you send and the answers, your requests, the address of your computer, and the region you chose. The text is in the service's memory for the one request and is written to no database and no log.
- **The path of your text.** After the rules and masking above, on your computer, the text goes to `ai.openwren.app`, which checks your subscription and your usage and passes the text on to the model, Claude Haiku, through OpenRouter. It is sent to OpenRouter's address for the region you chose in Settings: Europe (the EU and EEA, the United Kingdom and Switzerland) or the United States. A request that cannot be handled inside that region fails; it is not sent elsewhere. In Europe the model itself runs on Amazon's or Google's servers, under OpenRouter's contract with them. Every request demands that the provider keeps nothing of it and does not use it for training.
- **Who else is involved.** OpenRouter, a company in the United States, routes each request to a model provider in your region. On its regional addresses it does not log your text or the answers; it does screen what passes for child sexual abuse material and may keep content it flags. Its records about our account with it, such as billing, hold none of your text and may be kept in the United States. Cloudflare runs the service, holds its database in the EU, and delivers the mail with your sign-in code. Polar sells the subscription as merchant of record and holds your name, email address, billing address and what it needs of your card.
- **Deleting.** "Delete account" in OpenWren, under Settings, AI (the menu beside your address), ends the subscription and removes everything the service keeps about you, at once.
- **The code is public.** The service is in the `service/` folder of OpenWren's repository, under the AGPL-3.0 licence.

</details>

<details class="fold" id="microsoft-account-data">
<summary><span>Microsoft account data<small>For Outlook accounts.</small></span></summary>

When you add an Outlook account, you sign in with Microsoft in your browser and OpenWren receives access to your Outlook mail over IMAP and SMTP. It is handled in the same way as described above for Google: the mail goes directly between Microsoft's servers and your computer, it is stored only in the encrypted database on your computer, the sign-in token is kept in your system's password store, and nothing is shared with anyone or used for advertising or for training AI models. Removing the account in OpenWren deletes its mail and token from your computer. You can withdraw access in your Microsoft account, under apps and services with access.

</details>

<details class="fold" id="looking-for-a-new-version">
<summary><span>Looking for a new version<small>The one small file the app downloads.</small></span></summary>

A few times a day the app checks whether a newer version exists. It is on by default. The check downloads one small public file that names the newest version; the request carries nothing about you or your computer, not even the version you have. You can switch it off in Settings, under Privacy. An update the app installs itself must be signed with the OpenWren update key, or it is refused.

</details>

<details class="fold" id="the-anonymous-usage-request">
<summary><span>The anonymous usage request<small>Exactly what it carries, and what the server keeps.</small></span></summary>

Once a day the app sends one small request so the project can count how many people use it; knowing that people rely on it is what motivates the maintainer to keep the code maintained in the long term. It is sent only if you choose to: the welcome screen asks, with neither answer picked in advance. Until you say yes, nothing is sent. An installation set up before version 0.1.12 keeps the setting it had then: on, unless it was switched off. To change your answer later, open Settings → Privacy.

The request carries:

- the app version
- the package type (for example `deb`)
- the distribution and its major version
- the processor type
- whether this is the first request today, this week, this month, and ever
- the month the app was installed

It carries no identifier of any kind, and the IP address is not stored. The facts are kept coarse so that many installations share them; on an uncommon system the combination may be shared by only a few, and then requests on different days could be told to come from one of those few. The server adds one to its counters. The totals are public on the [stats page](/stats/).

This is the whole request body:

```json
{ "v": "0.1.0", "pkg": "deb", "os": "ubuntu-24", "arch": "x86_64", "d": true, "w": true, "m": false, "first": false, "iw": "2026-11" }
```

| Field | Meaning |
|---|---|
| `v` | App version |
| `pkg` | Package type |
| `os` | Distribution and major version |
| `arch` | Processor type |
| `d`, `w`, `m` | First request today, this week, this month |
| `first` | First request ever from this installation |
| `iw` | Month of installation |

</details>

<details class="fold" id="never-collected">
<summary><span>Never collected<small>What OpenWren has no way of knowing.</small></span></summary>

OpenWren never collects:

- mail addresses
- names
- subjects
- mail text
- contacts
- folder names or server names

</details>

<details class="fold" id="android">
<summary><span>On Android<small>What differs on a phone.</small></span></summary>

OpenWren for Android is published on Google Play by Hamnet. This page covers it too: where it says "your computer", the same is true of your phone. These points differ:

- **Keys and passwords.** The key of the encrypted mail database, your passwords and your sign-in tokens are protected by Android's key store. OpenWren's data is left out of Android's backups.
- **New mail while the app is closed.** About every 15 minutes the phone itself asks your mail servers for new mail and shows a notification. No push service is involved, neither ours nor Google's. You can switch this off in Settings → Notifications.
- **New versions.** They come from Google Play. The app does not look for them itself.
- **OpenWren AI.** It is not sold in the Android app. If you already subscribe, you can sign in, and the app reads the sign-in code from your inbox on the phone.

</details>

<details class="fold" id="on-your-computer">
<summary><span>On your computer<small>The encrypted database, the keyring, the list of AI requests.</small></span></summary>

- The mail database is encrypted with SQLCipher. Its key is kept in the system keyring.
- Passwords and sign-in tokens are kept in the system keyring.
- Tracking pixels and tracking codes in links are removed from mail before it is shown.

</details>

<details class="fold" id="this-website">
<summary><span>This website<small>What openwren.app itself records.</small></span></summary>

This site sets no cookies and uses no analytics, no third-party scripts and no third-party fonts. The stats page fetches public totals from `stats.openwren.app`. The home page shows one picture, the chart of GitHub stars, that your browser loads from `api.star-history.com`.

</details>

<script>
  // A link to one section opens it.
  const show = () => {
    const section = document.getElementById(location.hash.slice(1));
    if (section instanceof HTMLDetailsElement) section.open = true;
  };
  show();
  addEventListener('hashchange', show);
</script>

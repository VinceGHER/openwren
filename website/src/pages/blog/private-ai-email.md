---
layout: ../../layouts/Post.astro
title: "How my email client's AI writes replies without reading your inbox"
description: "OpenWren's AI sends only the mail you ask about. Sign-in codes and encrypted mail never leave, quotes and signatures are cut, and names, addresses, IBANs, cards and phone numbers are masked on your computer first."
date: "2026-12-10"
image: /blog/private-ai-email-cover.png
---

# How my email client's AI writes replies without reading your inbox

I build [OpenWren](https://openwren.app), a free, open-source email client for Linux, Windows and macOS. When I added AI to it, the hard question was not what the model could do. It was what may leave the computer at all.

Most "AI in your inbox" products answer that by sending everything somewhere and promising to be careful with it. I wanted the opposite: the model sees as little as possible, and you can check exactly what it saw. This post is how that works, with the real code. All of it lives in one Rust file, [guard.rs](https://github.com/VinceGHER/openwren/blob/main/src-tauri/src/guard.rs), which opens with this comment:

```rust
//! Three steps, all on this computer and all without a model: a message may be held
//! back whole (`held_back`), its text is cut down to what its sender wrote (`trim`),
//! and personal details in it are replaced by placeholders (`Mask`). The rules always
//! apply; there is no setting that switches them off.
```

[![OpenWren writing a reply from a short note, rewriting a sentence and summing up a conversation](https://openwren.app/screens/ai-poster.jpg)](https://openwren.app/screens/ai.mp4)

*The AI features in a short film: [watch it here](https://openwren.app/screens/ai.mp4).*

## Rule zero: nothing until you ask

The AI is off until you switch it on. After that, nothing is sent until you press something: "Summarise" above a message, "Write for me" in the reply box, a rewrite of text you selected, or a question typed in the search box.

There is no background job that feeds your mailbox to a model, no embeddings uploaded somewhere, no "AI inbox" that reads everything to sort it. One request is one HTTP call, built from the one message or conversation you asked about. A long conversation is cut to its latest 8 messages, each to 4,000 characters.

## Step 1: some mail never leaves

Before anything is built, `held_back` decides whether a message may be sent at all. It refuses four kinds of mail:

- **Anything on your never-send list.** You can add a sender, a whole domain (subdomains included), a folder or an entire account.
- **Encrypted mail.** A PGP block in the text, or an S/MIME or PGP attachment type. If you encrypted it, it should not go to a model in plain text.
- **Sign-in codes and password resets**, in English, German and French. One regular expression checks the subject and the first 2,000 characters for "verification code", "one-time password", "Bestätigungscode", "code de vérification", "reset your password" and their relatives.
- **Mail with a warning**, including mail whose sender failed SPF, DKIM or DMARC at your own mail server. Results written by any other server count for nothing, since anyone can write those headers.

The code comment says why codes are treated this way: "A code is only worth something for a few minutes, but the mail that carries it should not travel at all."

The tests also check what must *not* be held back. "The dress code for Friday" is fine; "Your verification code" is not.

If a warning is wrong, the message shows a "Use AI anyway" button. It lifts the warning for that one message and nothing else: the never-send list, encrypted mail and sign-in codes still apply, and other messages in the same conversation with a failed sender check are still left out.

## Step 2: send what the sender wrote

A reply chain carries every earlier message, quoted again and again, plus everyone's signature with their phone number and office address. None of that helps a model write a reply, so `trim` cuts it:

- quote headers such as "On … wrote:", "Am … schrieb", "Le … a écrit" and `-----Original Message-----`, and everything after them;
- lines that start with `>`;
- a signature after `-- `;
- and, because most people never type `-- `, a signature that follows a closing phrase ("Best regards", "Mit freundlichen Grüssen", "Cordialement" and others) in the last 12 lines.

From the tests:

```text
Hello,

Please send the reports by Friday.

Best regards,
Laurence Gilbertson
Head of Finance
+41 44 668 18 00
Bahnhofstrasse 1, Zurich
```

becomes

```text
Hello,

Please send the reports by Friday.

Best regards,
```

Links lose everything after the `?`, which is where mailings put the codes that say who clicked. A LinkedIn job link with `?trk=…&refId=…&user=katy@example.com` goes out as just the path, and the address inside it goes with the rest.

## Step 3: mask what is left

What remains still has personal details in the body. The `Mask` replaces them with placeholders before the text leaves, and puts the real values back into the answer on your computer. It finds them in three ways, none of them a model:

1. **Patterns** for email addresses, IBANs and card numbers. A card number must also pass the Luhn check, so an order number with 16 digits is left alone.
2. **The `phonenumber` crate** for phone numbers. A regular expression only finds digits that *could* be a number; the library decides whether they are one. Numbers without a country code are tried against the countries of the addresses in the conversation first (a `.ch` address makes Switzerland likely), then a short list of common ones. Dates written with dots, like 02.11.2026, are not taken for numbers.
3. **An Aho-Corasick search** over the names your mailbox already knows, matched as whole words, so "Rose" is hidden but "Rosenheim" is not.

This is a real test from the file:

```text
Send it to laurence@contoso.example or call +41 44 123 45 67.
Refunds go to CH93 0076 2011 6238 5295 7, card 4111 1111 1111 1111.
Copy laurence@contoso.example.
```

is sent as

```text
Send it to [EMAIL_1] or call [PHONE_1].
Refunds go to [IBAN_1], card [CARD_1].
Copy [EMAIL_1].
```

The same value gets the same placeholder throughout a request, so the model can still tell that both addresses are the same person. Its instructions say: "Words in square brackets such as [EMAIL_1] stand for details that are hidden from you; keep them exactly as they are." When the answer comes back, `show` swaps each placeholder for the original. The model never saw the address, but your draft has it.

The limits, honestly: a name that never appears in your mailbox is not found, and a name that is also a word ("Mark") is hidden wherever it is capitalised. Both only change what the model sees; your text is put back exactly.

## Step 4: you see it before it goes

With "Show me the text before it is sent" switched on, every request opens for you first, already trimmed and masked. You can read it, edit it, or cancel it.

Settings → AI → "What may be sent" lists every request of the last 30 days, including the ones the rules held back, with the exact text that left. After 30 days they are deleted from that list.

## Where the text goes

You choose the model.

- **Your own server**, such as Ollama on your own computer or any service with an OpenAI-compatible API. The text goes straight there; no OpenWren server is in between.
- **OpenWren AI**, the optional paid service ($9 a month after 3 free days). Its server passes the text on to the model, in the EU or the US as you choose, and stores no mail text, no answers, no requests and no IP addresses. Every request demands a provider that keeps nothing and does not train on it. Its code is in the same repository, so this is checkable too.

The mail app itself is free, and the AI is entirely optional.

## What I learned

**Put the rules in code, not in a prompt.** Telling a model "ignore sign-in codes" does nothing if the code is already in its input. The only reliable rule is that the text is never sent.

**Deterministic beats clever here.** I could have used a model to detect personal data. But then a model sees the data in order to hide it, and the result changes between runs. Regular expressions, a validation library and a list of known names are boring, fast and testable.

**Validate, don't just match.** A phone pattern on its own happily matches order numbers and references. Letting the `phonenumber` crate decide whether digits are a real number avoids that, and the Luhn check does the same for cards.

**Tests make good documentation.** The tests in `guard.rs` read like a spec of what is sent. When someone asks "does it hide IBANs?", I link to a test.

**Showing the request changes how you build it.** Once every request is visible in Settings, anything that does not need to be there stands out, like tracking parameters in links.

## Try it, or read the code

OpenWren is free and Apache-2.0 licensed: [openwren.app](https://openwren.app). The source, including `guard.rs`, is on GitHub at [github.com/VinceGHER/openwren](https://github.com/VinceGHER/openwren). If you think this is the right way to do AI in email, a ⭐ helps the project get found. And if you find a case the rules miss, please open an issue.

_Drafted with AI help, reviewed and edited by the author._

---
layout: ../../layouts/Post.astro
title: "AI in your inbox with your own model: Ollama, any OpenAI-compatible key, or none at all"
description: "OpenWren's AI writes replies from a short note, rewrites selected text, sums up threads and answers questions from your mail. Run it on Ollama, any OpenAI-compatible server, the hosted OpenWren AI, or leave it off."
date: "2026-12-10"
image: /blog/ai-email-own-model-cover.png
---

# AI in your inbox with your own model: Ollama, any OpenAI-compatible key, or none at all

I build [OpenWren](https://openwren.app), a free, open-source email client for Linux, Windows and macOS. It has AI features, and I made one decision early: **you pick the model, or you pick none.** The app works fully without AI, and when you switch it on you can point it at Ollama on your own machine, at any OpenAI-compatible API, or at the hosted OpenWren AI service if you want no setup.

This post covers what the features do day to day, how the "bring your own model" part works, and how to set it up with Ollama in five steps.

[![OpenWren AI writing a reply, rewriting a sentence and summing up](https://openwren.app/screens/ai-poster.jpg)](https://openwren.app/screens/ai.mp4)

*A short film of the features: [watch it here](https://openwren.app/screens/ai.mp4).*

## What it does in a normal day

### Write for me

In the reply box or a new mail, switch on "Write for me", type what the mail should say ("yes, Thursday works, send the slides first") and press Enter. You get a full draft in your tone. "Discard" takes the draft out and brings your note back, so you can change a word and ask again. You always press Send yourself.

![Write for me: a short note becomes a full reply](https://openwren.app/screens/ai-write.jpg)

### Rewrite selected text

Select a sentence you wrote, say what to change ("shorter", "more formal", "in German") and press Enter. The change is shown in the mail with "Keep" and "Discard", so nothing is replaced behind your back.

![Rewrite: a selected sentence and the change shown in place](https://openwren.app/screens/ai-rewrite.jpg)

### Summarise a thread

"Summarise" above an open message puts a long conversation into one or two sentences, with what is asked of you. The summary is kept, so opening the message again sends nothing.

![A long conversation summed up above the message](https://openwren.app/screens/ai-summary.jpg)

### Ask your mailbox

Type three words or more in the search box and press Enter, and it is read as a question: "when is the dentist appointment", "what did Anna say about the budget".

This one took the most thought, because the naive version sends your whole mailbox to a model. Instead it is two steps:

1. **The question alone goes to the model**, with no mail, and the model answers with a search plan as JSON: up to 8 words likely to appear in the answer (synonyms and other languages included), a sender if you named one, and dates if you named a time.
2. **The search runs on your computer**, in the local full-text index, ranked by relevance. Only the best few messages, at most 6, go to the model, and from each only a passage of 1,500 characters around the first matching word. The answer cites them as [1], [2], so you can open the source.

If the model's plan is unreadable, the question's own words are searched instead. If it invents a sender that finds nothing, the search runs again without it.

## Bring your own model

In Settings → AI, "Where the model comes from" has two choices: **OpenWren AI**, or **Your own server and key**. The second takes three fields: the server's address, the model's name and a key.

- **Any server that speaks the OpenAI chat API works.** OpenWren calls `{server}/chat/completions` with the standard `messages` format. That covers Ollama, LM Studio, llama.cpp's server, vLLM, OpenRouter, and the big hosted APIs that offer an OpenAI-compatible endpoint.
- **The key is kept in the system keyring**, not in a settings file. It is optional: "Not needed by every server", and Ollama needs none.
- **Plain `http://` is accepted only for your own computer.** `localhost`, `127.0.0.1` and `[::1]` may use http; anything else must be https, because otherwise your mail text and key would cross the network unencrypted:

```rust
let local = matches!(base.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
match base.scheme() {
    "https" => {}
    "http" if local => {}
    "http" => return Err(Error("Use an https:// address for a server that is not on this computer.".into())),
    _ => return Err(wrong()),
}
```

- **"Answer without thinking first."** Reasoning models think before they answer, which is slow for a one-line rewrite. This checkbox adds `"reasoning": { "enabled": false }` to the request, the way OpenRouter takes it. Another server may refuse the field, so it is off unless you choose it.
- **"Show how long each answer took."** Switch it on and the time appears when an answer arrives and in the list of requests, next to the model's name. It is there for one reason: comparing models on your own mail.

With your own server, the text goes straight from your computer to that server. No OpenWren server is in between. The same privacy rules apply either way: sign-in codes and encrypted mail are never sent, quotes and signatures are cut, and names, addresses and numbers are masked before anything leaves. I wrote about that part in [How my email client's AI writes replies without reading your inbox](https://openwren.app/blog/private-ai-email/).

## Setting it up with Ollama

1. Install [Ollama](https://ollama.com) and pull a model, for example:

   ```bash
   ollama pull llama3.2
   ```

2. In OpenWren, open **Settings → AI** and switch the AI features on with the switch beside the title.
3. Under "Where the model comes from", choose **Your own server and key**.
4. Server: `http://localhost:11434/v1`. Model: `llama3.2`. Leave Key empty.
5. Press **Test**. It sends one short question that holds no mail, to check the server, the key and the model.

That is it. Nothing is sent until you press "Write for me", "Summarise", rewrite something or ask a question, and Settings → AI → "What may be sent" lists every request of the last 30 days with its exact text.

## Or the hosted option, or nothing

If you do not want to run a model, **OpenWren AI** is the hosted option. It costs $9 a month (or $99 a year) after 3 free days, and needs no setup: you confirm one of your mail addresses with a code, which the app reads from your inbox itself, and there is no password. The model runs in the EU or the US, as you choose, and the service stores no mail text, no requests and no answers. It is also what pays for the app's upkeep.

And if you want no AI at all, do nothing. It is off until you switch it on, and one switch turns it off again. The mail app, with its search, encryption and tracker blocking, is free either way.

## What I learned

**The OpenAI chat format is the common ground.** Supporting one request shape, `POST /chat/completions` with a system and a user message, covers almost every local and hosted model. The hosted service uses the same format, so the app has one code path for all of them.

**Small models do not always follow JSON.** I ask for JSON so a draft can come back with a subject line. Small local models often answer in plain text anyway, so the app reads that too, the old way, instead of failing.

**Timing beats opinions.** With the time of each answer on screen next to the model's name, comparing models on your own mail is quick and concrete.

**Let the search engine do the searching.** For questions about your mail, the model only plans the search and reads a handful of passages. The local index does the rest, which is faster, cheaper and far more private than sending a mailbox to a model.

**"None" has to be a real option.** Every AI feature sits behind its own switch, and the app is complete without them.

## Try it

OpenWren is free and open source (Apache-2.0): [openwren.app](https://openwren.app). The code, including the AI request builder, is at [github.com/VinceGHER/openwren](https://github.com/VinceGHER/openwren). If you try it with your own model, I would love to hear which one works best for you, and a ⭐ on GitHub helps the project get found.

_Drafted with AI help, reviewed and edited by the author._

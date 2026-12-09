# OpenWren AI service

The server behind OpenWren AI, the optional paid way to use the mail app's AI
features without setting up a model. It is a Cloudflare Worker with a D1
database. It sells nothing itself (Polar does), runs no model itself (it reaches one
through OpenRouter) and stores no mail.

It runs at `https://ai.openwren.app`. People start, pay for and manage it from
inside the mail app; the address serves the app's requests and four static
pages (what it is, privacy, terms, and "all set" after a payment). Licence: [AGPL-3.0](LICENSE). The rest
of this repository is Apache-2.0; the mail app talks to this service over
HTTPS and contains none of its code.

## What is stored, and what is not

Four tables, in `migrations/`:

| Table   | Holds |
|---------|-------|
| `users` | An id, the email address, whether a subscription is running, and a number that "Sign out everywhere" raises |
| `codes` | One waiting sign-in code per address, for 10 minutes at most: the code as an HMAC, under an HMAC of the address. An address that never becomes an account is stored nowhere readable |
| `mailed` | How many code mails went to an address today, under an HMAC of the address; deleted the next day |
| `usage` | Tokens used per account per day: one number a day, kept until the account is deleted |

Not stored: a password (there is none), the text sent to the model, the
answers, the requests, IP addresses, the region chosen. Workers logs are
switched off in `wrangler.toml` and must stay off: mail text passes through
this Worker's memory.

## How it works

- **An account is an email address.** The app sends the address to
  `POST /api/code`, which mails it a 6-digit code, and then the address and
  the code to `POST /api/token`. A right code gives the app a token; for an
  address seen for the first time it also creates the row in `users`, not yet
  paid. The mail app reads the code from the inbox itself when the address is
  one of its accounts.
- **Code mails are limited** three ways, since any address can be asked for:
  requests per network address (`BY_IP`), one mail a minute per address, and
  five mails a day per address (`DAILY_CODES` in `src/codes.ts`).
- **Paying.** `POST /api/checkout`, with the token, opens a Polar checkout for
  that account and returns its address, which the app opens in the browser.
  Polar sends the customer on to `/done`. The body names the plan and the
  period, `{ "plan": "ai" | "plus", "period": "month" | "year" }`: four
  products at Polar, $9 and $99 for OpenWren AI, $20 and $199 for OpenWren AI Plus, which has five times the usage limits,
  each with 3 free days. A subscription to any of them makes the account paid.
- **Paid when Polar says so.** Polar's webhook (`customer.state_changed`) is
  checked for its signature and its age, and then not believed: it only makes
  the service ask Polar for the customer's state, which sets the paid flag and
  the trial's end. The app asks `GET /api/account` while it waits; with
  `?check=1` the service asks Polar directly, in case the webhook is late.
- **Billing and the account.** With the token: `POST /api/portal` returns a
  link into Polar's own pages, already signed in; `POST /api/sign-out-everywhere`
  ends every token; `POST /api/delete` ends the subscription and deletes the
  account.
- **Tokens** last 90 days and are not stored: each is signed with the Worker's
  secret and the account's version number. There are no cookies and no
  browser sign-in.
- **The model.** `POST /eu/v1/chat/completions` and `POST /us/v1/chat/completions`
  take the OpenAI chat format, check the token, the subscription and the
  limits, and pass the texts on to OpenRouter in the same format. The "eu"
  route goes to `eu.openrouter.ai` and the "us" route to `us.openrouter.ai`:
  OpenRouter answers a request sent there inside that region, or fails. Every
  request demands a provider that keeps nothing (`zdr`) and does not train on
  it. The Worker sets the model and the answer's longest length; nothing else
  in the request is used but the texts.
- **Limits.** A number of tokens a day and in seven days per account, set in
  `wrangler.toml`. An output token counts `OUTPUT_WEIGHT` times (output price
  divided by input price), so an account at its limit costs the same whatever
  its share of input and output. A request whose texts are over 72,000 bytes
  (about 18,000 tokens of English, a little more than the mail app ever
  builds) is refused with 413 before anything is sent. That also keeps every
  prompt far under 100,000 tokens, above which the model is billed at several
  times its price. Over a limit the answer is 429 with the day it lifts.

`src/index.ts` holds the routes. The other files in `src/` have no Cloudflare
in them and are tested on their own: `codes.ts`, `tokens.ts`, `limits.ts`,
`chat.ts` (the chat format), `webhook.ts`, and `outside.ts` (the calls to
Polar and OpenRouter, and the code mail through Cloudflare Email Sending).

## Run and test

```bash
pnpm install
pnpm test
pnpm typecheck
```

The tests run the Worker against Node's own SQLite with stand-ins for Polar,
OpenRouter and the mail binding. To run it:

```bash
pnpm migrate:local
pnpm dev
```

with a `.dev.vars` file (never committed). Everything can run on your own
computer, with Polar's sandbox as the only outside service:

```
ORIGIN=http://localhost:8788
SECRET=any-long-text
# No mail is sent: this is the sign-in code.
DEV_CODE=123456
# No OpenRouter: model requests go to an OpenAI-compatible server here, such as Ollama.
DEV_MODEL_URL=http://localhost:11434/v1
DEV_MODEL_NAME=llama3.2
# Polar's sandbox (https://sandbox.polar.sh): a token, the four products' ids, the webhook's secret.
POLAR_API=https://sandbox-api.polar.sh
POLAR_TOKEN=...
POLAR_AI_MONTH=...
POLAR_AI_YEAR=...
POLAR_PLUS_MONTH=...
POLAR_PLUS_YEAR=...
POLAR_WEBHOOK_SECRET=whsec_...
```

The `DEV_` variables count only while `ORIGIN` is a localhost address. Polar's webhook cannot reach
`localhost`, so `pnpm dev:tunnel` also opens a Cloudflare quick tunnel and
prints its address: point the sandbox webhook at `<address>/webhooks/polar`
(event `customer.state_changed`). The address changes on every start.

The mail app uses a local copy when started with
`OPENWREN_AI_URL=http://localhost:8788 pnpm tauri dev`.

## Not yet confirmed against the real services

The code was written from the services' documentation and tested against
stand-ins. Before the first deployment, check each of these once:

1. **OpenRouter.** One request from a deployed Worker to each regional
   address. They need the Business plan; check that the model named in
   `wrangler.toml` is listed for both regions, and that zero data retention is
   enforced in the account's privacy settings too.
2. **Mail.** Codes are sent through Cloudflare Email Sending (`mailCode` in
   `src/outside.ts`), which is in beta. `openwren.app` must be onboarded for
   sending, the account must be on Workers Paid to mail any address, and a new
   account starts with a small daily quota.
3. **Polar.** In the sandbox: that a subscription in its trial is listed under
   `active_subscriptions` in the customer state; that the webhook signature is
   made with the secret's own characters as the key; and what a second checkout
   for an address Polar already knows does.
4. **Workers plan.** Whether the free plan's CPU limit is enough for a request.

## Staging

`ai-staging.openwren.app` is a separate Worker (`openwren-ai-staging`) with its
own D1 database in the EU jurisdiction and Polar's sandbox. Its settings are the `[env.staging]` part of `wrangler.toml`.

```bash
npx wrangler deploy --env staging
npx wrangler d1 migrations apply openwren-ai-staging --remote --env staging
npx wrangler secret put <NAME> --env staging
```

Staging is kept private with Cloudflare Access (Zero Trust, Free plan), in two
applications on `ai-staging.openwren.app`:

- **"OpenWren AI staging"**: the whole address; policy "Only me" allows one email
  address, which signs in with a one-time code.
- **"OpenWren AI staging open routes"**: policy Bypass for `/webhooks/polar`,
  `/api/*`, `/eu/*` and `/us/*`, the routes
  Polar and the mail app must reach. They are protected by a signature, a
  token or a code, not by the login. The more specific path wins.

A new route that something other than a browser must call has to be added to
the second application, or Access answers it with a login redirect.

Its secrets: `SECRET` (random), `POLAR_TOKEN`, `POLAR_WEBHOOK_SECRET` (the
sandbox webhook points at `https://ai-staging.openwren.app/webhooks/polar`),
and `OPENROUTER_KEY`. Until that key is set the model cannot answer.

## Deploy

By hand, as for `stats/`: create the database with
`wrangler d1 create openwren-ai --jurisdiction=eu`, put its id and the other
values marked `REPLACE` into `wrangler.toml`, set the secrets it lists with
`wrangler secret put`, apply the migration, then `wrangler deploy`.
Give the OpenRouter key a spending limit, and use one key per environment so
each can be revoked on its own.

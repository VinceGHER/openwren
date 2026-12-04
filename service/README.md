# OpenWren AI service

The server behind OpenWren AI, the optional paid way to use the mail app's AI
features without setting up a model. It is a Cloudflare Worker with a D1
database. It sells nothing itself (Polar does), runs no model itself (Amazon
Bedrock does) and stores no mail.

It runs at `https://ai.openwren.app`. Licence: [AGPL-3.0](LICENSE). The rest
of this repository is Apache-2.0; the mail app talks to this service over
HTTPS and contains none of its code.

## What is stored, and what is not

Three tables, in `migrations/0001_accounts.sql`:

| Table   | Holds |
|---------|-------|
| `users` | An id, the email address, whether a subscription is running, and a number that "Sign out everywhere" raises |
| `codes` | One waiting sign-in code per address, as an HMAC, for 10 minutes at most |
| `usage` | Tokens used per account per day: one number a day, kept until the account is deleted |

Not stored: a password (there is none), the text sent to the model, the
answers, the requests, IP addresses, the region chosen. Workers logs are
switched off in `wrangler.toml` and must stay off: mail text passes through
this Worker's memory.

## How it works

- **Signing up.** `/sign-up` asks for an email address and mails it a 6-digit
  code. Only with the right code does the service open a Polar checkout for
  that address (3 days free, then $12 a month). No account exists yet.
- **The account appears when Polar says so.** Polar's webhook
  (`customer.state_changed`) is checked for its signature and its age, and then
  not believed: it only makes the service ask Polar for the customer's state.
  A running trial or subscription creates or updates the row in `users`.
  Nothing else creates an account.
- **From the browser to the app.** After the checkout the welcome page waits
  for that account to exist, then signs this browser in and offers "Open
  OpenWren": a link (`openwren://ai/sign-in?...`) that carries a fresh
  one-time code. The mail app shows the address and asks before it uses it.
- **Signing in.** An email address, then the code mailed to it. The browser
  gets a cookie; the mail app gets a token that only reaches the model routes
  and the account's status. Tokens last 90 days and are not stored: each is
  signed with the Worker's secret and the account's version number.
- **The model.** `POST /eu/v1/chat/completions` and `POST /us/v1/chat/completions`
  take the OpenAI chat format, check the token, the subscription and the
  limits, translate to Bedrock's Converse API, and translate the answer back.
  The Worker sets the model and the answer's longest length; nothing else in
  the request is used but the texts.
- **Limits.** A number of tokens a day and in seven days per account, set in
  `wrangler.toml`. Over a limit the answer is 429 with the day it lifts.

`src/index.ts` holds the routes. The other files in `src/` have no Cloudflare
in them and are tested on their own: `codes.ts`, `tokens.ts`, `limits.ts`,
`converse.ts`, `sigv4.ts` (AWS request signing), `webhook.ts`, and
`outside.ts` (the calls to Polar, Bedrock, SES and Turnstile).

## Run and test

```bash
pnpm install
pnpm test
pnpm typecheck
```

The tests run the Worker against Node's own SQLite with stand-ins for Polar,
Amazon and Turnstile. To look at the pages:

```bash
pnpm migrate:local
pnpm dev
```

with a `.dev.vars` file (never committed). Everything can run on your own
computer, with Polar's sandbox as the only outside service:

```
ORIGIN=http://localhost:8788
SECRET=any-long-text
TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
# No mail is sent: this is the sign-in code.
DEV_CODE=123456
# No Bedrock: model requests go to an OpenAI-compatible server here, such as Ollama.
DEV_MODEL_URL=http://localhost:11434/v1
DEV_MODEL_NAME=llama3.2
# Polar's sandbox (https://sandbox.polar.sh): a token, the product's id, the webhook's secret.
POLAR_API=https://sandbox-api.polar.sh
POLAR_TOKEN=...
POLAR_PRODUCT=...
POLAR_WEBHOOK_SECRET=whsec_...
```

The Turnstile keys are Cloudflare's public test keys. The `DEV_` variables
count only while `ORIGIN` is a localhost address. Polar's webhook cannot reach
`localhost`, so `pnpm dev:tunnel` also opens a Cloudflare quick tunnel and
prints its address: point the sandbox webhook at `<address>/webhooks/polar`
(event `customer.state_changed`). The address changes on every start.

The mail app uses a local copy when started with
`OPENWREN_AI_URL=http://localhost:8788 pnpm tauri dev`.

## Not yet confirmed against the real services

The code was written from the services' documentation and tested against
stand-ins. Before the first deployment, check each of these once:

1. **Bedrock.** One signed request from a deployed Worker to each region. The
   model ids in `wrangler.toml` must match the inference profiles your AWS
   account lists; set data retention to none in both regions.
2. **Mail.** Codes are sent through Amazon SES (`mailCode` in `src/outside.ts`).
   The sending domain needs SPF, DKIM and DMARC, and the SES account must be
   out of its sandbox.
3. **Polar.** In the sandbox: that a subscription in its trial is listed under
   `active_subscriptions` in the customer state; that the webhook signature is
   made with the secret's own characters as the key; and what a second checkout
   for an address Polar already knows does.
4. **Workers plan.** Whether the free plan's CPU limit is enough for a request.

## Staging

`ai-staging.openwren.app` is a separate Worker (`openwren-ai-staging`) with its
own D1 database in the EU jurisdiction, its own Turnstile widget, and Polar's
sandbox. Its settings are the `[env.staging]` part of `wrangler.toml`.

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
  `/api/token`, `/api/code`, `/api/account`, `/eu/*` and `/us/*`, the routes
  Polar and the mail app must reach. They are protected by a signature, a
  token or a code, not by the login. The more specific path wins.

A new route that something other than a browser must call has to be added to
the second application, or Access answers it with a login redirect.

Its secrets: `SECRET` (random), `POLAR_TOKEN`, `POLAR_WEBHOOK_SECRET` (the
sandbox webhook points at `https://ai-staging.openwren.app/webhooks/polar`),
`TURNSTILE_SECRET`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Until the
AWS keys are set, codes cannot be mailed and the model cannot answer.

## AWS permissions

`aws/iam-policy.json` is the policy for the IAM user whose access key the
Worker holds: invoke the two Claude Haiku profiles (the EU one and the US one,
and the models behind them only when reached through those profiles), and send
mail from `no-reply@openwren.app`. Nothing else. Replace `ACCOUNT_ID` with the
AWS account number. Use one IAM user per environment (staging, production), so
a key can be revoked on its own.

## Deploy

By hand, as for `stats/`: create the database with
`wrangler d1 create openwren-ai --jurisdiction=eu`, put its id and the other
values marked `REPLACE` into `wrangler.toml`, set the secrets it lists with
`wrangler secret put`, apply the migration, then `wrangler deploy`.
The AWS user behind the keys should be allowed two things only: invoking the
two models, and sending mail from the one address.

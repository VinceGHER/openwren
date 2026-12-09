// Worker entry: the routes of the OpenWren AI service.
//
// What passes through and what stays: mail text arrives on the model routes,
// goes to the model and comes back. It is held in memory for that request and
// written nowhere: not to the database, not to a log, not into an error.
// The database holds accounts, waiting sign-in codes, how many codes an address
// was mailed today, and token counts only.
//
// Every route here is called by the mail app. The service has no sign-in pages:
// an account is an email address, proven with a mailed code, and the app holds
// the token that proof gives.

import { CODE_SECONDS, DAILY_CODES, MAX_TRIES, RESEND_SECONDS, cleanEmail, codeHash, matches, newCode, type Waiting } from "./codes";
import { hex, hmac } from "./crypto";
import { PROMPT_BYTES, promptBytes, readAnswer, readChat, toOpenAi, weighed } from "./chat";
import { blockedUntil, setting, shift, used, utcDay } from "./limits";
import { ask, createCheckout, customerState, endSubscription, isOffer, isUuid, mailCode, portalUrl, type Fetch, type Mailer, type Polar } from "./outside";
import { makeToken, readToken, tokenHolds } from "./tokens";
import { fromPolar } from "./webhook";

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  BY_IP: Limiter;
  MODEL: Limiter;
  ORIGIN: string;
  SECRET: string;
  POLAR_API: string;
  /** The four products at Polar: OpenWren AI and OpenWren AI Plus, each by the month and by the year. */
  POLAR_AI_MONTH: string;
  POLAR_AI_YEAR: string;
  POLAR_PLUS_MONTH: string;
  POLAR_PLUS_YEAR: string;
  POLAR_TOKEN: string;
  POLAR_WEBHOOK_SECRET: string;
  /** Cloudflare Email Sending, for the code mails. */
  EMAIL: Mailer;
  OPENROUTER_KEY: string;
  /** OpenRouter's regional addresses: a request sent to one is answered inside that region or not at all. */
  MODEL_URL_EU: string;
  MODEL_URL_US: string;
  MODEL_NAME: string;
  MAX_OUTPUT_TOKENS?: string;
  DAILY_TOKENS?: string;
  WEEKLY_TOKENS?: string;
  /** How many times the daily and weekly limits an OpenWren AI Plus account has. */
  PLUS_TIMES?: string;
  /** How many input tokens one output token costs: the model's output price divided by its input price. */
  OUTPUT_WEIGHT?: string;
  MAIL_FROM: string;
  /** Local development only, and honoured only while ORIGIN is a localhost address: see `onThisComputer`. */
  DEV_CODE?: string;
  DEV_MODEL_URL?: string;
  DEV_MODEL_NAME?: string;
  /** "yes" on a test copy that only its own testers may use: the addresses in ALLOWED_EMAILS. */
  ONLY_ALLOWED?: string;
  /** A secret, so the addresses are not in the repository: separated by commas or spaces. */
  ALLOWED_EMAILS?: string;
}

/** The clock and the network, as parameters so tests can set both. */
export interface World {
  now: Date;
  fetch: Fetch;
}

interface User {
  id: string;
  email: string;
  paid: number;
  token_version: number;
  trial_end: string | null;
  plan: string | null;
  renews: string | null;
}

/**
 * True for a copy of the service running on a developer's own computer. Only then do the DEV_
 * variables count: DEV_CODE in place of a mailed code, DEV_MODEL_URL in place of OpenRouter.
 * On the real service ORIGIN is its https address, so setting them there does nothing.
 */
const onThisComputer = (env: Env) => env.ORIGIN.startsWith("http://localhost");
const SMALL_BODY = 4 * 1024;
/** The largest model request. The mail app sends far less; this stops the service being used as a general relay for huge texts. */
const MODEL_BODY = 256 * 1024;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
const sorry = (status: number, error: string, headers: Record<string, string> = {}) => json(status, { error }, headers);
/** An error on the model routes, shaped the way OpenAI-compatible clients read one. */
const refused = (status: number, message: string) => json(status, { error: { message } });

const TOO_MANY = "Too many tries. Wait a minute and try again.";
const CLOSED = "This test copy of OpenWren AI is only open to its testers.";
const WRONG_CODE = "That code is not right, or it has run out. Ask for a new one.";

/** The body as JSON, or null when it is too large or not JSON. */
async function readJson(request: Request, limit: number): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > limit) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(all));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---------- the database ----------

async function rows<T>(env: Env, sql: string, ...values: (string | number | null)[]): Promise<T[]> {
  return (await env.DB.prepare(sql).bind(...values).all<T>()).results;
}
async function run(env: Env, sql: string, ...values: (string | number | null)[]): Promise<number> {
  return (await env.DB.prepare(sql).bind(...values).run()).meta?.changes ?? 0;
}
const userById = async (env: Env, id: string) => (await rows<User>(env, "SELECT id, email, paid, token_version, trial_end, plan, renews FROM users WHERE id = ?", id))[0];
const userByEmail = async (env: Env, email: string) => (await rows<User>(env, "SELECT id, email, paid, token_version, trial_end, plan, renews FROM users WHERE email = ?", email))[0];
const usageOf = (env: Env, id: string, today: string) => rows<{ day: string; tokens: number }>(env, "SELECT day, tokens FROM usage WHERE user_id = ? AND day >= ?", id, shift(today, -6));

// ---------- who is asking ----------

const seconds = (now: Date) => Math.floor(now.getTime() / 1000);
const ipOf = (request: Request) => request.headers.get("CF-Connecting-IP") ?? "unknown";
/**
 * True when this address may use the service. Production lets every address in. A test copy with
 * ONLY_ALLOWED lets in only the listed ones, and nobody while the list is missing: its payments are
 * fake but its model requests are paid for.
 */
function admits(env: Env, email: string): boolean {
  if (env.ONLY_ALLOWED !== "yes") return true;
  return (env.ALLOWED_EMAILS ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean).includes(email.toLowerCase());
}

/** The account a request is signed in to: the mail app's token, in the Authorization header. */
async function signedIn(request: Request, env: Env, now: Date): Promise<User | null> {
  const bearer = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const token = bearer ? readToken(bearer, seconds(now)) : null;
  if (!token) return null;
  const user = await userById(env, token.id);
  return user && admits(env, user.email) && (await tokenHolds(env.SECRET, token, user.token_version)) ? user : null;
}

// ---------- codes ----------

/** The key of an address's waiting code: an HMAC of the address, so the table does not list who asked. */
const codeRow = async (env: Env, email: string) => hex(await hmac(env.SECRET, `code-row:${email}`));

/**
 * Checks a guess against the waiting code. A right code is used up.
 *
 * The try is counted before the guess is checked, in one statement that only succeeds while the
 * code is alive and has tries left. Requests sent at the same moment cannot all read "no tries yet":
 * each one takes a try, and once MAX_TRIES are taken no further guess is even compared.
 */
async function codeIsRight(env: Env, email: string, guess: unknown, now: Date): Promise<boolean> {
  const at = seconds(now);
  const who = await codeRow(env, email);
  const claimed = (await rows<Waiting>(env, "UPDATE codes SET tries = tries + 1 WHERE who = ? AND expires > ? AND tries < ? RETURNING hash, expires, tries", who, at, MAX_TRIES))[0];
  if (!claimed) {
    // Expired or out of tries (or none waiting): drop what is left.
    await run(env, "DELETE FROM codes WHERE who = ? AND (expires <= ? OR tries >= ?)", who, at, MAX_TRIES);
    return false;
  }
  if (await matches(env.SECRET, email, guess, claimed.hash)) {
    // Only one request can use up a right code, even when two send it at once.
    return (await run(env, "DELETE FROM codes WHERE who = ? AND hash = ?", who, claimed.hash)) === 1;
  }
  if (claimed.tries >= MAX_TRIES) await run(env, "DELETE FROM codes WHERE who = ? AND hash = ?", who, claimed.hash);
  return false;
}

/**
 * Mails a code to any address: it is how a new customer proves theirs. What keeps the route from
 * being used to fill someone's inbox is three limits: requests per network address, one mail a
 * minute per address, and DAILY_CODES mails a day per address.
 */
async function sendCode(request: Request, env: Env, world: World): Promise<Response> {
  const body = await readJson(request, SMALL_BODY);
  const email = cleanEmail(body?.email);
  if (!email) return sorry(400, "Enter an email address.");
  if (!admits(env, email)) return sorry(403, CLOSED);
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  const sent = { sent: true };
  const now = seconds(world.now);
  await run(env, "DELETE FROM codes WHERE expires <= ?", now);
  const row = await codeRow(env, email);
  // On a developer's own computer there is no mail sender: DEV_CODE is the code, and nothing is mailed.
  const local = onThisComputer(env) && /^\d{6}$/.test(env.DEV_CODE ?? "") ? env.DEV_CODE! : null;
  const code = local ?? newCode();
  const hash = await codeHash(env.SECRET, email, code);
  // Writes the new code only when none was sent in the last RESEND_SECONDS, in one statement: of
  // requests sent together for one address, one gets a row back and mails; the others mail nothing.
  const claim = () =>
    rows<{ who: string }>(
      env,
      "INSERT INTO codes (who, hash, expires, tries) VALUES (?, ?, ?, 0) ON CONFLICT (who) DO UPDATE SET hash = excluded.hash, expires = excluded.expires, tries = 0 WHERE codes.expires - ? + ? <= ? RETURNING who",
      row,
      hash,
      now + CODE_SECONDS,
      CODE_SECONDS,
      RESEND_SECONDS,
      now,
    );
  if (local !== null) {
    await claim();
    return json(200, sent);
  }
  const today = utcDay(world.now);
  // The count is kept under an HMAC of the address, so the table does not list who asked.
  const who = hex(await hmac(env.SECRET, `mailed:${email}`));
  await run(env, "DELETE FROM mailed WHERE day < ?", today);
  // The day's allowance is taken before mailing, in one statement that fails once DAILY_CODES are
  // taken, so requests sent together cannot all read a count under the limit. It is given back
  // when no mail goes out.
  const counted = await rows<{ count: number }>(env, "INSERT INTO mailed (day, who, count) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count", today, who, DAILY_CODES);
  if (counted.length === 0) return sorry(429, "Too many codes were mailed to this address today. Try again tomorrow.");
  const giveBack = async () => {
    await run(env, "UPDATE mailed SET count = count - 1 WHERE day = ? AND who = ? AND count > 0", today, who);
    await run(env, "DELETE FROM mailed WHERE day = ? AND who = ? AND count <= 0", today, who);
  };
  if ((await claim()).length === 0) {
    // A code went out less than a minute ago: that one stands.
    await giveBack();
    return json(200, sent);
  }
  if (!(await mailCode(env.EMAIL, env.MAIL_FROM, email, code))) {
    // Only this request's code goes; one written since by another request stays.
    await run(env, "DELETE FROM codes WHERE who = ? AND hash = ?", row, hash);
    await giveBack();
    return sorry(502, "The code could not be mailed. Try again in a minute.");
  }
  return json(200, sent);
}

// ---------- Polar ----------

const polarOf = (env: Env, world: World): Polar => ({
  api: env.POLAR_API,
  token: env.POLAR_TOKEN,
  products: { "ai-month": env.POLAR_AI_MONTH, "ai-year": env.POLAR_AI_YEAR, "plus-month": env.POLAR_PLUS_MONTH, "plus-year": env.POLAR_PLUS_YEAR },
  fetch: world.fetch,
});

/**
 * Brings one account in line with what Polar says about it now. This is the
 * only place an account's paid flag changes: a webhook is never believed on
 * its own, it only causes this read.
 * False when Polar could not be asked.
 */
async function refresh(env: Env, world: World, id: string): Promise<boolean> {
  const state = await customerState(polarOf(env, world), id);
  if (state === "failed") return false;
  if (state === "none") {
    await run(env, "UPDATE users SET paid = 0, trial_end = NULL, plan = NULL, renews = NULL WHERE id = ?", id);
    return true;
  }
  const paid = state.subscriptions.length > 0 ? 1 : 0;
  // The address is never taken from Polar. It is the one proven here with a mailed code; Polar may
  // let a customer change theirs without proof, and copying it could put someone else's address on
  // this account, who would then be signed in to it. An account is only ever created by signing in,
  // so a state for an id that is not here (a deleted account) changes nothing.
  await run(env, "UPDATE users SET paid = ?, trial_end = ?, plan = ?, renews = ? WHERE id = ?", paid, state.trialEnd, state.offer, state.renews, id);
  return true;
}

/**
 * Polar's payment page for the signed-in account: the card, then the free days. The app opens it
 * in the browser. The body says what to buy, as { plan: "ai" | "plus", period: "month" | "year" };
 * without one it is OpenWren AI by the month.
 */
async function checkout(request: Request, env: Env, world: World): Promise<Response> {
  const user = await signedIn(request, env, world.now);
  if (!user) return sorry(401, "Sign in first.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  const body = await readJson(request, SMALL_BODY);
  const offer = `${body?.plan ?? "ai"}-${body?.period ?? "month"}`;
  const polar = polarOf(env, world);
  if (!isOffer(offer)) return sorry(400, "There is no such plan.");
  if (!isUuid(polar.products[offer])) return sorry(503, "This plan cannot be bought yet. Choose another one.");
  // Polar is asked first, so someone who has just paid is not sent to pay again.
  await refresh(env, world, user.id);
  if ((await userById(env, user.id))?.paid) return json(200, { paid: true });
  const url = await createCheckout(polar, offer, user.id, user.email, `${env.ORIGIN}/done`);
  return url ? json(200, { url }) : sorry(502, "The payment page could not be opened. Try again in a minute.");
}

async function webhook(request: Request, env: Env, world: World): Promise<Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > 256 * 1024) return sorry(413, "Too large.");
  const body = await request.text();
  if (!(await fromPolar(env.POLAR_WEBHOOK_SECRET, request.headers, body, seconds(world.now)))) return sorry(403, "The signature is not right.");
  let event: { type?: unknown; data?: { external_id?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    return sorry(400, "Not JSON.");
  }
  const id = event?.data?.external_id;
  if (event?.type !== "customer.state_changed" || !isUuid(id)) return json(200, { ignored: true });
  // Polar sends the delivery again later when it does not get a success answer.
  return (await refresh(env, world, id)) ? json(200, { done: true }) : sorry(503, "Polar could not be asked.");
}

// ---------- signing in and the account ----------

/**
 * Trades a mailed code for the app's token. An address seen for the first time gets its account
 * here, not yet paid: the app then opens the payment page for it.
 */
async function signIn(request: Request, env: Env, world: World): Promise<Response> {
  const body = await readJson(request, SMALL_BODY);
  const email = cleanEmail(body?.email);
  if (!email) return sorry(400, "Enter an email address.");
  if (!admits(env, email)) return sorry(403, CLOSED);
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  if (!(await codeIsRight(env, email, body?.code, world.now))) return sorry(403, WRONG_CODE);
  let user = await userByEmail(env, email);
  if (!user) {
    const id = crypto.randomUUID();
    await run(env, "INSERT INTO users (id, email, paid) VALUES (?, ?, 0)", id, email);
    user = await userById(env, id);
    if (!user) return sorry(500, "Something went wrong on our side.");
  }
  const token = await makeToken(env.SECRET, user.id, user.token_version, seconds(world.now));
  return json(200, { token, email: user.email, paid: user.paid === 1 });
}

/** What a running subscription is for and when it renews, as the app shows it. */
function planOf(user: User): { plan: "ai" | "plus" | null; period: "month" | "year" | null; renews: string | null } {
  if (user.paid !== 1 || !isOffer(user.plan)) return { plan: null, period: null, renews: null };
  const [plan, period] = user.plan.split("-") as ["ai" | "plus", "month" | "year"];
  return { plan, period, renews: user.renews };
}

/**
 * How much an account may use in a day and in a week. OpenWren AI Plus has PLUS_TIMES as much of
 * both: with only the week raised, the day's limit would keep it out of reach.
 */
function limitsOf(env: Env, user: User) {
  const times = user.plan?.startsWith("plus-") ? setting(env.PLUS_TIMES, 5) : 1;
  return { daily: setting(env.DAILY_TOKENS, 1_500_000) * times, weekly: setting(env.WEEKLY_TOKENS, 5_000_000) * times };
}

async function account(request: Request, env: Env, world: World): Promise<Response> {
  let user = await signedIn(request, env, world.now);
  if (!user) return sorry(401, "Sign in first.");
  // While the app waits for a payment it asks with ?check=1 now and then: Polar is read directly, in case its webhook is late.
  if (!user.paid && new URL(request.url).searchParams.get("check") === "1") {
    await refresh(env, world, user.id);
    user = (await userById(env, user.id)) ?? user;
  }
  const today = utcDay(world.now);
  const usage = await usageOf(env, user.id, today);
  const limits = limitsOf(env, user);
  return json(200, { email: user.email, paid: user.paid === 1, trialEnds: user.paid === 1 ? user.trial_end : null, ...planOf(user), usedToday: used(usage, today).today, usedThisWeek: used(usage, today).week, dailyLimit: limits.daily, weeklyLimit: limits.weekly });
}

/** A link into Polar's own pages for the signed-in customer, already signed in there: card, invoices, cancel. */
async function portal(request: Request, env: Env, world: World): Promise<Response> {
  const user = await signedIn(request, env, world.now);
  if (!user) return sorry(401, "Sign in first.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  const url = await portalUrl(polarOf(env, world), user.id);
  return url ? json(200, { url }) : sorry(502, "The billing page could not be opened. Try again in a minute.");
}

async function signOutEverywhere(request: Request, env: Env, world: World): Promise<Response> {
  const user = await signedIn(request, env, world.now);
  if (!user) return sorry(401, "Sign in first.");
  // Every token, on every computer, was signed with the old number.
  await run(env, "UPDATE users SET token_version = token_version + 1 WHERE id = ?", user.id);
  return json(200, { signedOut: true });
}

async function deleteAccount(request: Request, env: Env, world: World): Promise<Response> {
  const user = await signedIn(request, env, world.now);
  if (!user) return sorry(401, "Sign in first.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  // First end the subscription, so nobody is charged for an account that is gone. If that cannot be done, nothing is deleted.
  const polar = polarOf(env, world);
  const state = await customerState(polar, user.id);
  const failed = sorry(502, "Polar could not be reached to end the subscription, so nothing was deleted. Try again in a minute.");
  if (state === "failed") return failed;
  if (state !== "none") for (const subscription of state.subscriptions) if (!(await endSubscription(polar, subscription))) return failed;
  await run(env, "DELETE FROM usage WHERE user_id = ?", user.id);
  await run(env, "DELETE FROM codes WHERE who = ?", await codeRow(env, user.email));
  await run(env, "DELETE FROM users WHERE id = ?", user.id);
  return json(200, { deleted: true });
}

// ---------- the model ----------

async function model(request: Request, env: Env, world: World, where: "eu" | "us"): Promise<Response> {
  const user = await signedIn(request, env, world.now);
  if (!user) return refused(401, "Sign in to OpenWren AI again.");
  if (!user.paid) return refused(402, "This account has no running subscription.");
  if (!(await env.MODEL.limit({ key: user.id })).success) return refused(429, "Too many requests at once. Wait a minute and try again.");
  const today = utcDay(world.now);
  const until = blockedUntil(await usageOf(env, user.id, today), today, limitsOf(env, user));
  if (until) return refused(429, `This account has reached its usage limit. It can be used again on ${until} (UTC).`);
  const body = await readJson(request, MODEL_BODY);
  const asked = body && readChat(body, setting(env.MAX_OUTPUT_TOKENS, 2048));
  if (!asked) return refused(400, "The request could not be read, or it is too long.");
  // Refused before anything is sent: a prompt past 100,000 tokens is billed at several times the price.
  if (promptBytes(asked) > PROMPT_BYTES) return refused(413, "This is too much text for one request. Select less, or ask about a shorter conversation.");
  const local = onThisComputer(env) && !!env.DEV_MODEL_URL;
  const result = local
    ? await ask({ url: env.DEV_MODEL_URL!, key: "", name: env.DEV_MODEL_NAME ?? "local", fetch: world.fetch }, asked, false)
    : await ask({ url: where === "eu" ? env.MODEL_URL_EU : env.MODEL_URL_US, key: env.OPENROUTER_KEY, name: env.MODEL_NAME, fetch: world.fetch }, asked, true);
  // The model service's own error text is never passed on: it could quote the request.
  if (!result.ok) return result.status === 429 || result.status === 503 ? refused(503, "The model is busy. Try again in a moment.") : refused(502, "The model could not be reached.");
  const answer = readAnswer(result.json, asked);
  if (!answer) return refused(502, "The model's answer could not be read.");
  // Thinking is switched off in every request. If the model thought anyway, the log says so: a number only, never text.
  const thought = Number((result.json as { usage?: { completion_tokens_details?: { reasoning_tokens?: unknown } } } | null)?.usage?.completion_tokens_details?.reasoning_tokens ?? 0);
  console.log(thought > 0 ? `the model thought although asked not to: ${thought} tokens` : "the model answered without thinking");
  await run(
    env,
    "INSERT INTO usage (day, user_id, tokens) VALUES (?, ?, ?) ON CONFLICT (day, user_id) DO UPDATE SET tokens = tokens + excluded.tokens",
    today,
    user.id,
    weighed(answer, setting(env.OUTPUT_WEIGHT, 5)),
  );
  return json(200, toOpenAi(answer, env.MODEL_NAME, seconds(world.now)));
}

// ---------- routes ----------

type Route = (request: Request, env: Env, world: World) => Promise<Response>;

const ROUTES: Record<string, Route> = {
  "POST /api/code": sendCode,
  "POST /api/token": signIn,
  "POST /api/checkout": checkout,
  "GET /api/account": account,
  "POST /api/portal": portal,
  "POST /api/sign-out-everywhere": signOutEverywhere,
  "POST /api/delete": deleteAccount,
  "POST /webhooks/polar": webhook,
  "POST /eu/v1/chat/completions": (request, env, world) => model(request, env, world, "eu"),
  "POST /us/v1/chat/completions": (request, env, world) => model(request, env, world, "us"),
};

export async function handle(request: Request, env: Env, world: World = { now: new Date(), fetch: (input, init) => fetch(input, init) }): Promise<Response> {
  const { pathname } = new URL(request.url);
  const route = ROUTES[`${request.method} ${pathname}`];
  if (route) return route(request, env, world);
  const known = Object.keys(ROUTES).some((key) => key.endsWith(` ${pathname}`));
  return known ? sorry(405, "Method not allowed.") : sorry(404, "Not found.");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // Never answer over plain HTTP. (On a developer's computer ORIGIN is an http://localhost address, and this is skipped.)
    if (url.protocol === "http:" && env.ORIGIN.startsWith("https:")) {
      url.protocol = "https:";
      return new Response(null, { status: 301, headers: { Location: url.toString() } });
    }
    let response: Response;
    try {
      response = await handle(request, env);
    } catch {
      // The error itself is dropped on purpose: it must not reach a log or the caller.
      response = sorry(500, "Something went wrong on our side.");
    }
    const headers = new Headers(response.headers);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  },
} satisfies ExportedHandler<Env>;

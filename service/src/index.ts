// Worker entry: the routes of the OpenWren AI service.
//
// What passes through and what stays: mail text arrives on the model routes,
// goes to the model and comes back. It is held in memory for that request and
// written nowhere: not to the database, not to a log, not into an error.
// The database holds accounts, waiting sign-in codes and token counts only.

import { CODE_SECONDS, RESEND_SECONDS, cleanEmail, codeHash, judge, newCode, type Waiting } from "./codes";
import { hex, hmac, same } from "./crypto";
import { fromConverse, toConverse, toOpenAi } from "./converse";
import { blockedUntil, setting, shift, used, utcDay } from "./limits";
import { converse, createCheckout, customerState, endSubscription, isUuid, localModel, mailCode, passedTurnstile, portalUrl, type Aws, type Fetch, type Polar } from "./outside";
import { TOKEN_SECONDS, makeToken, readToken, tokenHolds, type Kind } from "./tokens";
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
  POLAR_PRODUCT: string;
  POLAR_TOKEN: string;
  POLAR_WEBHOOK_SECRET: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  REGION_EU: string;
  MODEL_EU: string;
  REGION_US: string;
  MODEL_US: string;
  MAX_OUTPUT_TOKENS?: string;
  DAILY_TOKENS?: string;
  WEEKLY_TOKENS?: string;
  MAIL_REGION: string;
  MAIL_FROM: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET: string;
  /** Local development only, and honoured only while ORIGIN is a localhost address: see `onThisComputer`. */
  DEV_CODE?: string;
  DEV_MODEL_URL?: string;
  DEV_MODEL_NAME?: string;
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
}

const COOKIE = "__Host-openwren";

/**
 * True for a copy of the service running on a developer's own computer. Only then do the DEV_
 * variables count: DEV_CODE in place of a mailed code, DEV_MODEL_URL in place of Bedrock.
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
const userById = async (env: Env, id: string) => (await rows<User>(env, "SELECT id, email, paid, token_version, trial_end FROM users WHERE id = ?", id))[0];
const userByEmail = async (env: Env, email: string) => (await rows<User>(env, "SELECT id, email, paid, token_version, trial_end FROM users WHERE email = ?", email))[0];
const usageOf = (env: Env, id: string, today: string) => rows<{ day: string; tokens: number }>(env, "SELECT day, tokens FROM usage WHERE user_id = ? AND day >= ?", id, shift(today, -6));

// ---------- who is asking ----------

const seconds = (now: Date) => Math.floor(now.getTime() / 1000);
const ipOf = (request: Request) => request.headers.get("CF-Connecting-IP") ?? "unknown";
/** True for a request the browser sent from this service's own pages. Other sites, and the other openwren.app sites, fail this. */
const fromOwnPage = (request: Request, env: Env) => request.headers.get("Origin") === env.ORIGIN;

function cookieValue(request: Request, wanted: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === wanted) return value.join("=");
  }
  return null;
}

/**
 * The account a request is signed in to, for the kind of token the route accepts.
 * A browser's token is read only from its cookie and the app's only from the
 * Authorization header, so neither can be used in the other's place.
 */
async function signedIn(request: Request, env: Env, now: Date, kind: Kind): Promise<User | null> {
  const bearer = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const raw = kind === "web" ? cookieValue(request, COOKIE) : bearer;
  const token = raw ? readToken(raw, seconds(now)) : null;
  if (!token || token.kind !== kind) return null;
  const user = await userById(env, token.id);
  return user && (await tokenHolds(env.SECRET, token, user.token_version)) ? user : null;
}

/**
 * After the code step of sign-up the browser carries this for an hour: the id the checkout was
 * made for, signed. It is no sign-in. Once Polar's webhook has created that account, the welcome
 * page trades it for one (see `handover`), so a new customer is not asked for a second code.
 */
const PENDING = "__Host-openwren-new";
const PENDING_SECONDS = 60 * 60;
const pendingSignature = async (env: Env, id: string, expires: number) => hex(await hmac(env.SECRET, `pending:${id}:${expires}`));
const pendingCookie = (value: string, maxAge: number) => `${PENDING}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

const cookie = (token: string, maxAge: number) => `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// ---------- codes ----------

/** Checks a guess against the waiting code and records the outcome. A right code is used up. */
async function codeIsRight(env: Env, email: string, guess: unknown, now: Date): Promise<boolean> {
  const waiting = (await rows<Waiting>(env, "SELECT hash, expires, tries FROM codes WHERE email = ?", email))[0];
  const verdict = await judge(env.SECRET, email, guess, waiting, seconds(now));
  if (verdict === "wrong") await run(env, "UPDATE codes SET tries = tries + 1 WHERE email = ?", email);
  else if (verdict !== "none") await run(env, "DELETE FROM codes WHERE email = ?", email);
  return verdict === "right";
}

async function sendCode(request: Request, env: Env, world: World): Promise<Response> {
  const body = await readJson(request, SMALL_BODY);
  const email = cleanEmail(body?.email);
  const purpose = body?.purpose;
  if (!email || (purpose !== "sign-up" && purpose !== "sign-in")) return sorry(400, "Enter an email address.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  const sent = { sent: true };
  if (purpose === "sign-up") {
    // A sign-up code goes to any address, so it is asked for only from our own page, after Turnstile's check.
    if (!fromOwnPage(request, env)) return sorry(403, "Start from the sign-up page.");
    if (!(await passedTurnstile(world.fetch, env.TURNSTILE_SECRET, body?.turnstile, ipOf(request)))) return sorry(403, "The check that you are a person did not pass. Reload the page and try again.");
  } else if (!(await userByEmail(env, email))) {
    // The same answer whether or not the address has an account, so the route does not say who is a customer.
    return json(200, sent);
  }
  const now = seconds(world.now);
  await run(env, "DELETE FROM codes WHERE expires <= ?", now);
  const waiting = (await rows<Waiting>(env, "SELECT hash, expires, tries FROM codes WHERE email = ?", email))[0];
  // One mail a minute per address at most, so the route cannot be used to fill someone's inbox.
  if (waiting && waiting.expires - CODE_SECONDS + RESEND_SECONDS > now) return json(200, sent);
  // On a developer's own computer there is no mail sender: DEV_CODE is the code, and nothing is mailed.
  const local = onThisComputer(env) && /^\d{6}$/.test(env.DEV_CODE ?? "") ? env.DEV_CODE! : null;
  const code = local ?? newCode();
  await run(
    env,
    "INSERT INTO codes (email, hash, expires, tries) VALUES (?, ?, ?, 0) ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, expires = excluded.expires, tries = 0",
    email,
    await codeHash(env.SECRET, email, code),
    now + CODE_SECONDS,
  );
  const mailed = local !== null || (await mailCode(awsOf(env, world), env.MAIL_REGION, env.MAIL_FROM, email, code));
  if (!mailed) {
    await run(env, "DELETE FROM codes WHERE email = ?", email);
    // For a sign-in this would reveal that the address has an account, so only a sign-up is told.
    if (purpose === "sign-up") return sorry(502, "The code could not be mailed. Try again in a minute.");
  }
  return json(200, sent);
}

// ---------- Polar ----------

const polarOf = (env: Env, world: World): Polar => ({ api: env.POLAR_API, token: env.POLAR_TOKEN, product: env.POLAR_PRODUCT, fetch: world.fetch });
const awsOf = (env: Env, world: World): Aws => ({ keys: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }, fetch: world.fetch, now: world.now });

/**
 * Brings one account in line with what Polar says about it now. This is the
 * only place an account is created or its paid flag changes: a webhook is
 * never believed on its own, it only causes this read.
 * False when Polar could not be asked.
 */
async function refresh(env: Env, world: World, id: string): Promise<boolean> {
  const state = await customerState(polarOf(env, world), id);
  if (state === "failed") return false;
  if (state === "none") {
    await run(env, "UPDATE users SET paid = 0, trial_end = NULL WHERE id = ?", id);
    return true;
  }
  const paid = state.subscriptions.length > 0 ? 1 : 0;
  const user = await userById(env, id);
  try {
    if (user) await run(env, "UPDATE users SET email = ?, paid = ?, trial_end = ? WHERE id = ?", state.email, paid, state.trialEnd, id);
    else if (paid) await run(env, "INSERT INTO users (id, email, paid, trial_end) VALUES (?, ?, 1, ?)", id, state.email, state.trialEnd);
  } catch {
    // The address at Polar already belongs to another account here. Keep the addresses as they are.
    if (user) await run(env, "UPDATE users SET paid = ?, trial_end = ? WHERE id = ?", paid, state.trialEnd, id);
  }
  return true;
}

async function checkout(request: Request, env: Env, world: World): Promise<Response> {
  if (!fromOwnPage(request, env)) return sorry(403, "Start from the sign-up page.");
  const body = await readJson(request, SMALL_BODY);
  const email = cleanEmail(body?.email);
  if (!email) return sorry(400, "Enter an email address.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  // Only someone who can read mail at the address may start a checkout for it.
  if (!(await codeIsRight(env, email, body?.code, world.now))) return sorry(403, WRONG_CODE);
  const user = await userByEmail(env, email);
  if (user?.paid) return json(200, { signIn: true });
  // Someone who was a customer before keeps their id; a new one gets an id that is stored only once Polar reports the subscription.
  const id = user?.id ?? crypto.randomUUID();
  const url = await createCheckout(polarOf(env, world), id, email, `${env.ORIGIN}/welcome`);
  if (!url) return sorry(502, "The payment page could not be opened. Try again in a minute.");
  const expires = seconds(world.now) + PENDING_SECONDS;
  return json(200, { url }, { "Set-Cookie": pendingCookie(`${id}.${expires}.${await pendingSignature(env, id, expires)}`, PENDING_SECONDS) });
}

/**
 * The welcome page asks this until the account exists. Then the browser that proved the address
 * before the checkout is signed in, and gets a link that signs the mail app in: it carries a
 * fresh sign-in code, which works once and for 10 minutes like a mailed one.
 */
async function handover(request: Request, env: Env, world: World): Promise<Response> {
  if (!fromOwnPage(request, env)) return sorry(403, "Start from the sign-up page.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  const [id, expiry, signature] = (cookieValue(request, PENDING) ?? "").split(".");
  const expires = Number(expiry);
  const now = seconds(world.now);
  if (!isUuid(id) || !Number.isSafeInteger(expires) || expires <= now || !signature || !same(signature, await pendingSignature(env, id, expires))) return json(200, { known: false });
  const user = await userById(env, id);
  // Polar's webhook has not arrived yet: the page asks again in a moment.
  if (!user?.paid) return json(200, { known: true, ready: false });
  const code = newCode();
  await run(
    env,
    "INSERT INTO codes (email, hash, expires, tries) VALUES (?, ?, ?, 0) ON CONFLICT (email) DO UPDATE SET hash = excluded.hash, expires = excluded.expires, tries = 0",
    user.email,
    await codeHash(env.SECRET, user.email, code),
    now + CODE_SECONDS,
  );
  const link = `openwren://ai/sign-in?${new URLSearchParams({ email: user.email, code })}`;
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookie(await makeToken(env.SECRET, "web", user.id, user.token_version, now), TOKEN_SECONDS));
  headers.append("Set-Cookie", pendingCookie("", 0));
  return new Response(JSON.stringify({ known: true, ready: true, email: user.email, trialEnds: user.trial_end, link }), { status: 200, headers });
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

async function signIn(request: Request, env: Env, world: World, kind: Kind): Promise<Response> {
  // The browser's sign-in sets a cookie, so it must come from our own page. The app's has no page.
  if (kind === "web" && !fromOwnPage(request, env)) return sorry(403, "Start from the sign-in page.");
  const body = await readJson(request, SMALL_BODY);
  const email = cleanEmail(body?.email);
  if (!email) return sorry(400, "Enter an email address.");
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  if (!(await codeIsRight(env, email, body?.code, world.now))) return sorry(403, WRONG_CODE);
  const user = await userByEmail(env, email);
  if (!user) return sorry(403, WRONG_CODE);
  const token = await makeToken(env.SECRET, kind, user.id, user.token_version, seconds(world.now));
  if (kind === "web") return json(200, { signedIn: true }, { "Set-Cookie": cookie(token, TOKEN_SECONDS) });
  return json(200, { token, email: user.email, paid: user.paid === 1 });
}

const limitsOf = (env: Env) => ({ daily: setting(env.DAILY_TOKENS, 1_500_000), weekly: setting(env.WEEKLY_TOKENS, 5_000_000) });

async function account(request: Request, env: Env, world: World): Promise<Response> {
  const user = (await signedIn(request, env, world.now, "web")) ?? (await signedIn(request, env, world.now, "app"));
  if (!user) return sorry(401, "Sign in first.");
  const today = utcDay(world.now);
  const usage = await usageOf(env, user.id, today);
  const limits = limitsOf(env);
  return json(200, { email: user.email, paid: user.paid === 1, trialEnds: user.paid === 1 ? user.trial_end : null, usedToday: used(usage, today).today, usedThisWeek: used(usage, today).week, dailyLimit: limits.daily, weeklyLimit: limits.weekly });
}

/** The signed-in browser account for a route that changes something, or the refusal to send instead. */
async function fromBrowser(request: Request, env: Env, world: World): Promise<User | Response> {
  if (!fromOwnPage(request, env)) return sorry(403, "This request did not come from the account page.");
  return (await signedIn(request, env, world.now, "web")) ?? sorry(401, "Sign in first.");
}

async function portal(request: Request, env: Env, world: World): Promise<Response> {
  const user = await fromBrowser(request, env, world);
  if (user instanceof Response) return user;
  const url = await portalUrl(polarOf(env, world), user.id);
  return url ? json(200, { url }) : sorry(502, "The billing page could not be opened. Try again in a minute.");
}

async function signOut(request: Request, env: Env, world: World, everywhere: boolean): Promise<Response> {
  if (!fromOwnPage(request, env)) return sorry(403, "This request did not come from the account page.");
  if (everywhere) {
    const user = await signedIn(request, env, world.now, "web");
    if (!user) return sorry(401, "Sign in first.");
    // Every token, in every browser and in the mail app, was signed with the old number.
    await run(env, "UPDATE users SET token_version = token_version + 1 WHERE id = ?", user.id);
  }
  return json(200, { signedOut: true }, { "Set-Cookie": cookie("", 0) });
}

async function deleteAccount(request: Request, env: Env, world: World): Promise<Response> {
  const user = await fromBrowser(request, env, world);
  if (user instanceof Response) return user;
  const body = await readJson(request, SMALL_BODY);
  if (!(await env.BY_IP.limit({ key: ipOf(request) })).success) return sorry(429, TOO_MANY);
  // A cookie alone is not enough to delete an account: it needs a code mailed just now.
  if (!(await codeIsRight(env, user.email, body?.code, world.now))) return sorry(403, WRONG_CODE);
  // First end the subscription, so nobody is charged for an account that is gone. If that cannot be done, nothing is deleted.
  const polar = polarOf(env, world);
  const state = await customerState(polar, user.id);
  const failed = sorry(502, "Polar could not be reached to end the subscription, so nothing was deleted. Try again in a minute.");
  if (state === "failed") return failed;
  if (state !== "none") for (const subscription of state.subscriptions) if (!(await endSubscription(polar, subscription))) return failed;
  await run(env, "DELETE FROM usage WHERE user_id = ?", user.id);
  await run(env, "DELETE FROM codes WHERE email = ?", user.email);
  await run(env, "DELETE FROM users WHERE id = ?", user.id);
  return json(200, { deleted: true }, { "Set-Cookie": cookie("", 0) });
}

// ---------- the model ----------

async function model(request: Request, env: Env, world: World, where: "eu" | "us"): Promise<Response> {
  const user = await signedIn(request, env, world.now, "app");
  if (!user) return refused(401, "Sign in to OpenWren AI again.");
  if (!user.paid) return refused(402, "This account has no running subscription.");
  if (!(await env.MODEL.limit({ key: user.id })).success) return refused(429, "Too many requests at once. Wait a minute and try again.");
  const today = utcDay(world.now);
  const until = blockedUntil(await usageOf(env, user.id, today), today, limitsOf(env));
  if (until) return refused(429, `This account has reached its usage limit. It can be used again on ${until} (UTC).`);
  const body = await readJson(request, MODEL_BODY);
  const asked = body && toConverse(body, setting(env.MAX_OUTPUT_TOKENS, 2048));
  if (!asked) return refused(400, "The request could not be read, or it is too long.");
  const [region, profile] = where === "eu" ? [env.REGION_EU, env.MODEL_EU] : [env.REGION_US, env.MODEL_US];
  const result = onThisComputer(env) && env.DEV_MODEL_URL ? await localModel(world.fetch, env.DEV_MODEL_URL, env.DEV_MODEL_NAME ?? "local", asked) : await converse(awsOf(env, world), region, profile, asked);
  // Bedrock's own error text is never passed on: it could quote the request.
  if (!result.ok) return result.status === 429 || result.status === 503 ? refused(503, "The model is busy. Try again in a moment.") : refused(502, "The model could not be reached.");
  const answer = fromConverse(result.json);
  if (!answer) return refused(502, "The model's answer could not be read.");
  await run(
    env,
    "INSERT INTO usage (day, user_id, tokens) VALUES (?, ?, ?) ON CONFLICT (day, user_id) DO UPDATE SET tokens = tokens + excluded.tokens",
    today,
    user.id,
    answer.inputTokens + answer.outputTokens,
  );
  return json(200, toOpenAi(answer, profile, seconds(world.now)));
}

// ---------- routes ----------

type Route = (request: Request, env: Env, world: World) => Promise<Response>;

const ROUTES: Record<string, Route> = {
  "GET /api/config": async (_request, env) => json(200, { turnstileSiteKey: env.TURNSTILE_SITE_KEY }),
  "POST /api/code": sendCode,
  "POST /api/checkout": checkout,
  "POST /api/handover": handover,
  "POST /api/sign-in": (request, env, world) => signIn(request, env, world, "web"),
  "POST /api/token": (request, env, world) => signIn(request, env, world, "app"),
  "POST /api/sign-out": (request, env, world) => signOut(request, env, world, false),
  "POST /api/sign-out-everywhere": (request, env, world) => signOut(request, env, world, true),
  "GET /api/account": account,
  "POST /api/portal": portal,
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

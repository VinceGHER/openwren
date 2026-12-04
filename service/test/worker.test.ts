// The Worker entry against a real SQLite database (Node's own), created from
// the same migration file that D1 gets, with stand-ins for Polar, Amazon and Turnstile.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { base64, hmac } from "../src/crypto";
import { signingKey } from "../src/webhook";
import { handle, type Env, type World } from "../src/index";

function fakeD1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      let values: (string | number)[] = [];
      const statement = {
        bind(...args: (string | number)[]) {
          values = args;
          return statement;
        },
        async run() {
          const done = db.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(done.changes) } };
        },
        async all() {
          return { results: db.prepare(sql).all(...values), success: true };
        },
      };
      return statement;
    },
  };
}

const ORIGIN = "https://ai.openwren.app";
const PRODUCT = "11111111-2222-4333-8444-555555555555";
const ADA = "aaaaaaaa-0000-4000-8000-000000000001";

/** The outside world as the Worker sees it. Tests change these fields to set the scene. */
interface Outside {
  /** Mails Amazon accepted: the address and the code in each. */
  mails: { to: string; code: string }[];
  mailWorks: boolean;
  turnstilePasses: boolean;
  /** Polar's customers by our id. */
  customers: Record<string, { email: string; subscriptions: { id: string; product_id: string; status?: string; trial_end?: string }[] }>;
  /** Checkouts Polar was asked to make, and the customer each is for. */
  checkouts: { id: string; external_customer_id: string; customer_email: string; success_url: string }[];
  ended: string[];
  polarWorks: boolean;
  /** Requests that reached the model: the address and the body. */
  modelCalls: { url: string; body: any; headers: Record<string, string> }[];
  modelAnswer: { status: number; body: unknown };
  /** Requests that reached a model on the developer's computer. */
  localCalls: any[];
}

let db: DatabaseSync;
let env: Env;
let out: Outside;
let clock: Date;
let limited: Set<string>;

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function outside(url: string, init?: RequestInit): Promise<Response> {
  const { hostname, pathname } = new URL(url);
  const body = typeof init?.body === "string" ? init.body : "";
  if (hostname === "challenges.cloudflare.com") return answer(200, { success: out.turnstilePasses && new URLSearchParams(body).get("response") === "human" });
  if (hostname.startsWith("email.")) {
    if (!out.mailWorks) return answer(500, {});
    const mail = JSON.parse(body);
    out.mails.push({ to: mail.Destination.ToAddresses[0], code: /code is (\d{6})/.exec(mail.Content.Simple.Body.Text.Data)![1] });
    return answer(200, { MessageId: "m" });
  }
  if (hostname.startsWith("bedrock-runtime.")) {
    out.modelCalls.push({ url, body: JSON.parse(body), headers: init!.headers as Record<string, string> });
    return answer(out.modelAnswer.status, out.modelAnswer.body);
  }
  if (hostname === "localhost" && pathname === "/v1/chat/completions") {
    out.localCalls.push(JSON.parse(body));
    return answer(200, { choices: [{ message: { role: "assistant", content: "A local answer." } }] });
  }
  if (hostname === "polar.test") {
    if (!out.polarWorks) return answer(500, {});
    if ((init!.headers as Record<string, string>).Authorization !== "Bearer polar-token") return answer(401, {});
    const state = /^\/v1\/customers\/external\/([^/]+)\/state$/.exec(pathname);
    if (state) {
      const customer = out.customers[state[1]];
      return customer ? answer(200, { email: customer.email, external_id: state[1], active_subscriptions: customer.subscriptions }) : answer(404, {});
    }
    if (pathname === "/v1/checkouts/" && init?.method === "POST") {
      const asked = JSON.parse(body);
      const id = `cccccccc-0000-4000-8000-00000000000${out.checkouts.length + 1}`;
      out.checkouts.push({ id, ...asked });
      return answer(201, { id, url: `https://polar.test/pay/${id}` });
    }
    if (pathname === "/v1/customer-sessions/") return answer(201, { customer_portal_url: `https://polar.test/portal/${JSON.parse(body).external_customer_id}` });
    const sub = /^\/v1\/subscriptions\/([^/]+)$/.exec(pathname);
    if (sub && init?.method === "DELETE") {
      out.ended.push(sub[1]);
      return answer(200, {});
    }
  }
  return answer(404, {});
}

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const file of ["0001_accounts.sql", "0002_trial_end.sql"]) db.exec(readFileSync(join(import.meta.dirname, "../migrations", file), "utf8"));
  limited = new Set();
  const limiter = { limit: async ({ key }: { key: string }) => ({ success: !limited.has(key) }) };
  env = {
    DB: fakeD1(db) as unknown as D1Database,
    BY_IP: limiter,
    MODEL: limiter,
    ORIGIN,
    SECRET: "test-secret-test-secret-test-secret",
    POLAR_API: "https://polar.test",
    POLAR_PRODUCT: PRODUCT,
    POLAR_TOKEN: "polar-token",
    POLAR_WEBHOOK_SECRET: "whsec_d2hz",
    AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
    AWS_SECRET_ACCESS_KEY: "secret",
    REGION_EU: "eu-central-1",
    MODEL_EU: "eu.model-v1:0",
    REGION_US: "us-east-1",
    MODEL_US: "us.model-v1:0",
    DAILY_TOKENS: "1000",
    WEEKLY_TOKENS: "3000",
    MAIL_REGION: "eu-central-1",
    MAIL_FROM: "OpenWren AI <no-reply@openwren.app>",
    TURNSTILE_SITE_KEY: "site",
    TURNSTILE_SECRET: "turnstile",
  };
  out = {
    mails: [],
    mailWorks: true,
    turnstilePasses: true,
    customers: {},
    checkouts: [],
    ended: [],
    polarWorks: true,
    modelCalls: [],
    localCalls: [],
    modelAnswer: { status: 200, body: { output: { message: { role: "assistant", content: [{ text: "A short summary." }] } }, stopReason: "end_turn", usage: { inputTokens: 90, outputTokens: 10 } } },
  };
  clock = new Date("2026-12-04T10:00:00Z");
});

const world = (): World => ({ now: clock, fetch: outside });
const later = (secondsOn: number) => (clock = new Date(clock.getTime() + secondsOn * 1000));

/** A request as the service's own page in a browser would send it. */
const page = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handle(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.5", ...headers }, body: JSON.stringify(body) }), env, world());
/** A request as the mail app sends it: no Origin, no cookie. */
const app = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handle(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5", ...headers }, body: JSON.stringify(body) }), env, world());
const get = (path: string, headers: Record<string, string> = {}) => handle(new Request(`${ORIGIN}${path}`, { headers }), env, world());

const users = () => db.prepare("SELECT * FROM users ORDER BY email").all() as Record<string, unknown>[];
const usage = () => db.prepare("SELECT day, tokens FROM usage ORDER BY day").all() as Record<string, unknown>[];
const codes = () => db.prepare("SELECT email, tries FROM codes").all() as Record<string, unknown>[];

/** Polar tells the service that a customer changed, signed the way Polar signs. */
async function polarSays(id: string, options: { secret?: string; at?: number } = {}) {
  const body = JSON.stringify({ type: "customer.state_changed", data: { external_id: id, email: "from-the-payload@example.org", active_subscriptions: [{ id: "forged", product_id: PRODUCT }] } });
  const timestamp = String(options.at ?? Math.floor(clock.getTime() / 1000));
  const signature = base64(await hmac(signingKey(options.secret ?? "whsec_d2hz")!, `msg_1.${timestamp}.${body}`));
  return handle(new Request(`${ORIGIN}/webhooks/polar`, { method: "POST", headers: { "webhook-id": "msg_1", "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` }, body }), env, world());
}

/** Ada is a customer with a running trial, as after a finished checkout. */
async function adaSubscribes() {
  out.customers[ADA] = { email: "ada@example.org", subscriptions: [{ id: "sub_1", product_id: PRODUCT }] };
  expect((await polarSays(ADA)).status).toBe(200);
}
/** Asks for a sign-in code and returns the one that was mailed. */
async function codeFor(email: string) {
  await app("/api/code", { email, purpose: "sign-in" });
  return out.mails[out.mails.length - 1].code;
}
async function appToken() {
  const response = await app("/api/token", { email: "ada@example.org", code: await codeFor("ada@example.org") });
  expect(response.status).toBe(200);
  later(61);
  return ((await response.json()) as { token: string }).token;
}
async function browserCookie() {
  const response = await page("/api/sign-in", { email: "ada@example.org", code: await codeFor("ada@example.org") });
  expect(response.status).toBe(200);
  later(61);
  return response.headers.get("Set-Cookie")!.split(";")[0];
}
const ask = (token: string, where = "eu", body: unknown = { model: "x", messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }] }) =>
  app(`/${where}/v1/chat/completions`, body, { Authorization: `Bearer ${token}` });

describe("signing up", () => {
  it("mails a code to a new address, from our page and after the person check only", async () => {
    expect((await page("/api/code", { email: "New@Example.org", purpose: "sign-up", turnstile: "human" })).status).toBe(200);
    expect(out.mails).toHaveLength(1);
    expect(out.mails[0].to).toBe("new@example.org");
    later(61);
    expect((await page("/api/code", { email: "b@example.org", purpose: "sign-up", turnstile: "robot" })).status).toBe(403);
    expect((await app("/api/code", { email: "c@example.org", purpose: "sign-up", turnstile: "human" })).status).toBe(403);
    expect((await page("/api/code", { email: "d@example.org", purpose: "sign-up", turnstile: "human" }, { Origin: "https://openwren.app" })).status).toBe(403);
    expect(out.mails).toHaveLength(1);
  });

  it("opens a checkout only with the right code, and creates no account", async () => {
    await page("/api/code", { email: "new@example.org", purpose: "sign-up", turnstile: "human" });
    expect((await page("/api/checkout", { email: "new@example.org", code: "000000" === out.mails[0].code ? "111111" : "000000" })).status).toBe(403);
    expect(out.checkouts).toHaveLength(0);
    const response = await page("/api/checkout", { email: "new@example.org", code: out.mails[0].code });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    expect(url).toBe(`https://polar.test/pay/${out.checkouts[0].id}`);
    expect(out.checkouts[0]).toMatchObject({ customer_email: "new@example.org", products: [PRODUCT], success_url: `${ORIGIN}/welcome` });
    expect(users()).toHaveLength(0);
    // The code is used up.
    expect((await page("/api/checkout", { email: "new@example.org", code: out.mails[0].code })).status).toBe(403);
  });

  it("creates the account when Polar reports the subscription, believing Polar and not the delivery", async () => {
    await page("/api/code", { email: "new@example.org", purpose: "sign-up", turnstile: "human" });
    await page("/api/checkout", { email: "new@example.org", code: out.mails[0].code });
    const id = out.checkouts[0].external_customer_id;
    // The delivery claims a subscription, but Polar itself knows of none yet.
    out.customers[id] = { email: "new@example.org", subscriptions: [] };
    expect((await polarSays(id)).status).toBe(200);
    expect(users()).toHaveLength(0);
    out.customers[id].subscriptions = [{ id: "sub_9", product_id: PRODUCT }];
    expect((await polarSays(id)).status).toBe(200);
    expect(users()).toEqual([{ id, email: "new@example.org", paid: 1, token_version: 0, trial_end: null }]);
    // The same delivery again changes nothing.
    await polarSays(id);
    expect(users()).toHaveLength(1);
  });

  it("signs the new customer in from the welcome page once the account exists, and hands the app a code", async () => {
    await page("/api/code", { email: "new@example.org", purpose: "sign-up", turnstile: "human" });
    const started = await page("/api/checkout", { email: "new@example.org", code: out.mails[0].code });
    const pending = started.headers.get("Set-Cookie")!.split(";")[0];
    expect(pending).toMatch(/^__Host-openwren-new=/);
    const id = out.checkouts[0].external_customer_id;
    // Before Polar's webhook: known, not ready, nothing granted.
    const early = await page("/api/handover", {}, { Cookie: pending });
    expect(await early.json()).toEqual({ known: true, ready: false });
    expect(early.headers.get("Set-Cookie")).toBeNull();
    out.customers[id] = { email: "new@example.org", subscriptions: [{ id: "sub_9", product_id: PRODUCT, status: "trialing", trial_end: "2026-12-07T10:00:00Z" }] };
    await polarSays(id);
    const done = await page("/api/handover", {}, { Cookie: pending });
    const body = (await done.json()) as { ready: boolean; email: string; trialEnds: string; link: string };
    expect(body).toMatchObject({ ready: true, email: "new@example.org", trialEnds: "2026-12-07T10:00:00.000Z" });
    // The browser is signed in.
    const session = (done.headers as unknown as { getSetCookie(): string[] }).getSetCookie().find((c) => c.startsWith("__Host-openwren="))!.split(";")[0];
    expect(((await (await get("/api/account", { Cookie: session })).json()) as any).trialEnds).toBe("2026-12-07T10:00:00.000Z");
    // The link's code signs the app in, once.
    const link = new URL(body.link);
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe("openwren://ai/sign-in");
    const fromLink = { email: link.searchParams.get("email"), code: link.searchParams.get("code") };
    expect((await app("/api/token", fromLink)).status).toBe(200);
    expect((await app("/api/token", fromLink)).status).toBe(403);
  });

  it("hands nothing over without the cookie from this browser's own sign-up, or from another site", async () => {
    await adaSubscribes();
    expect(await (await page("/api/handover", {})).json()).toEqual({ known: false });
    expect(await (await page("/api/handover", {}, { Cookie: `__Host-openwren-new=${ADA}.9999999999.${"0".repeat(64)}` })).json()).toEqual({ known: false });
    expect((await page("/api/handover", {}, { Origin: "https://evil.example" })).status).toBe(403);
    expect(codes()).toHaveLength(0);
  });

  it("forgets the trial's end once the trial is over", async () => {
    out.customers[ADA] = { email: "ada@example.org", subscriptions: [{ id: "sub_1", product_id: PRODUCT, status: "trialing", trial_end: "2026-12-07T10:00:00Z" }] };
    await polarSays(ADA);
    expect(users()[0].trial_end).toBe("2026-12-07T10:00:00.000Z");
    out.customers[ADA].subscriptions = [{ id: "sub_1", product_id: PRODUCT, status: "active" }];
    await polarSays(ADA);
    expect(users()[0]).toMatchObject({ paid: 1, trial_end: null });
  });

  it("does not count a subscription to some other product", async () => {
    out.customers[ADA] = { email: "ada@example.org", subscriptions: [{ id: "sub_1", product_id: "another-product" }] };
    await polarSays(ADA);
    expect(users()).toHaveLength(0);
  });

  it("refuses a forged or stale webhook", async () => {
    out.customers[ADA] = { email: "ada@example.org", subscriptions: [{ id: "sub_1", product_id: PRODUCT }] };
    expect((await polarSays(ADA, { secret: "whsec_Z3Vlc3NlZA==" })).status).toBe(403);
    expect((await polarSays(ADA, { at: Math.floor(clock.getTime() / 1000) - 3600 })).status).toBe(403);
    expect(users()).toHaveLength(0);
  });

  it("asks Polar to deliver again when Polar could not be asked", async () => {
    out.polarWorks = false;
    expect((await polarSays(ADA)).status).toBe(503);
  });

  it("clears the paid flag when the subscription ends, and keeps the same account on return", async () => {
    await adaSubscribes();
    out.customers[ADA].subscriptions = [];
    await polarSays(ADA);
    expect(users()).toMatchObject([{ id: ADA, paid: 0 }]);
    await page("/api/code", { email: "ada@example.org", purpose: "sign-up", turnstile: "human" });
    await page("/api/checkout", { email: "ada@example.org", code: out.mails[0].code });
    expect(out.checkouts[0].external_customer_id).toBe(ADA);
  });

  it("sends someone who already pays to sign in instead of a second checkout", async () => {
    await adaSubscribes();
    await page("/api/code", { email: "ada@example.org", purpose: "sign-up", turnstile: "human" });
    const response = await page("/api/checkout", { email: "ada@example.org", code: out.mails[0].code });
    expect(await response.json()).toEqual({ signIn: true });
    expect(out.checkouts).toHaveLength(0);
  });
});

describe("signing in with a code", () => {
  beforeEach(adaSubscribes);

  it("gives the same answer for an unknown address, and mails nothing", async () => {
    const known = await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    const unknown = await app("/api/code", { email: "nobody@example.org", purpose: "sign-in" });
    expect(await unknown.json()).toEqual(await known.json());
    expect(unknown.status).toBe(known.status);
    expect(out.mails.map((m) => m.to)).toEqual(["ada@example.org"]);
  });

  it("mails one address at most once a minute", async () => {
    await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    expect(out.mails).toHaveLength(1);
    later(61);
    await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    expect(out.mails).toHaveLength(2);
  });

  it("signs the app in once with a code, and not twice", async () => {
    const code = await codeFor("ada@example.org");
    const first = await app("/api/token", { email: "ada@example.org", code });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ email: "ada@example.org", paid: true });
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
    expect(codes()).toHaveLength(0);
  });

  it("kills a code after five wrong guesses", async () => {
    const code = await codeFor("ada@example.org");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await app("/api/token", { email: "ada@example.org", code: wrong })).status).toBe(403);
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
  });

  it("refuses a code after ten minutes", async () => {
    const code = await codeFor("ada@example.org");
    later(601);
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
  });

  it("does not sign in an address that has a sign-up code but no account", async () => {
    await page("/api/code", { email: "new@example.org", purpose: "sign-up", turnstile: "human" });
    expect((await app("/api/token", { email: "new@example.org", code: out.mails[0].code })).status).toBe(403);
  });

  it("uses a fixed code without mailing on a developer's computer, and never on the real service", async () => {
    env.DEV_CODE = "424242";
    await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    expect(out.mails).toHaveLength(1); // the real address: mailed as always
    expect((await app("/api/token", { email: "ada@example.org", code: "424242" })).status).toBe(403);
    later(61);
    env.ORIGIN = "http://localhost:8788";
    await app("/api/code", { email: "ada@example.org", purpose: "sign-in" });
    expect(out.mails).toHaveLength(1);
    expect((await app("/api/token", { email: "ada@example.org", code: "424242" })).status).toBe(200);
  });

  it("stops when the address asks too often", async () => {
    limited.add("203.0.113.5");
    expect((await app("/api/code", { email: "ada@example.org", purpose: "sign-in" })).status).toBe(429);
    expect((await app("/api/token", { email: "ada@example.org", code: "123456" })).status).toBe(429);
  });

  it("signs a browser in with a cookie that other sites cannot use or set", async () => {
    const code = await codeFor("ada@example.org");
    expect((await page("/api/sign-in", { email: "ada@example.org", code }, { Origin: "https://evil.example" })).status).toBe(403);
    const response = await page("/api/sign-in", { email: "ada@example.org", code });
    const set = response.headers.get("Set-Cookie")!;
    expect(set).toMatch(/^__Host-openwren=v1\.web\./);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(set).toContain(flag);
    const account = await get("/api/account", { Cookie: set.split(";")[0] });
    expect(await account.json()).toEqual({ email: "ada@example.org", paid: true, trialEnds: null, usedToday: 0, usedThisWeek: 0, dailyLimit: 1000, weeklyLimit: 3000 });
  });
});

describe("the account", () => {
  beforeEach(adaSubscribes);

  it("is not shown without signing in", async () => {
    expect((await get("/api/account")).status).toBe(401);
    expect((await get("/api/account", { Cookie: "__Host-openwren=v1.web.x.1.y" })).status).toBe(401);
  });

  it("keeps the app's token away from everything but the model and the account's status", async () => {
    const token = await appToken();
    expect((await get("/api/account", { Authorization: `Bearer ${token}` })).status).toBe(200);
    // Neither as a bearer nor placed in the cookie does it reach the routes that change the account.
    for (const headers of [{ Authorization: `Bearer ${token}` }, { Cookie: `__Host-openwren=${token}` }] as Record<string, string>[]) {
      expect((await page("/api/delete", { code: "123456" }, headers)).status).toBe(401);
      expect((await page("/api/portal", {}, headers)).status).toBe(401);
      expect((await page("/api/sign-out-everywhere", {}, headers)).status).toBe(401);
    }
    expect(users()).toHaveLength(1);
  });

  it("opens Polar's billing pages for the signed-in customer only", async () => {
    const Cookie = await browserCookie();
    expect(await (await page("/api/portal", {}, { Cookie })).json()).toEqual({ url: `https://polar.test/portal/${ADA}` });
    expect((await page("/api/portal", {}, { Cookie, Origin: "https://openwren.app" })).status).toBe(403);
  });

  it("ends every token with Sign out everywhere", async () => {
    const token = await appToken();
    const Cookie = await browserCookie();
    expect((await ask(token)).status).toBe(200);
    expect((await page("/api/sign-out-everywhere", {}, { Cookie })).status).toBe(200);
    expect((await ask(token)).status).toBe(401);
    expect((await get("/api/account", { Cookie })).status).toBe(401);
  });

  it("deletes the account with a fresh code, ending the subscription first", async () => {
    const token = await appToken();
    await ask(token);
    const Cookie = await browserCookie();
    expect((await page("/api/delete", { code: "nope" }, { Cookie })).status).toBe(403);
    later(61);
    const code = await codeFor("ada@example.org");
    expect((await page("/api/delete", { code }, { Cookie })).status).toBe(200);
    expect(out.ended).toEqual(["sub_1"]);
    expect(users()).toHaveLength(0);
    expect(usage()).toHaveLength(0);
    expect(codes()).toHaveLength(0);
    expect((await ask(token)).status).toBe(401);
  });

  it("deletes nothing when Polar cannot be reached", async () => {
    const Cookie = await browserCookie();
    const code = await codeFor("ada@example.org");
    out.polarWorks = false;
    expect((await page("/api/delete", { code }, { Cookie })).status).toBe(502);
    expect(users()).toHaveLength(1);
    expect(out.ended).toEqual([]);
  });
});

describe("the model", () => {
  beforeEach(adaSubscribes);

  it("answers in the OpenAI format, from the region in the address, and counts the tokens", async () => {
    const token = await appToken();
    const response = await ask(token, "eu");
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.choices[0].message).toEqual({ role: "assistant", content: "A short summary." });
    expect(out.modelCalls[0].url).toBe("https://bedrock-runtime.eu-central-1.amazonaws.com/model/eu.model-v1%3A0/converse");
    expect(out.modelCalls[0].body).toEqual({ system: [{ text: "Summarise." }], messages: [{ role: "user", content: [{ text: "The mail." }] }], inferenceConfig: { maxTokens: 2048 } });
    expect(out.modelCalls[0].headers.Authorization).toContain("/eu-central-1/bedrock/aws4_request");
    await ask(token, "us");
    expect(out.modelCalls[1].url).toBe("https://bedrock-runtime.us-east-1.amazonaws.com/model/us.model-v1%3A0/converse");
    expect(usage()).toEqual([{ day: "2026-12-04", tokens: 200 }]);
  });

  it("uses a model on the developer's computer when told to, and never on the real service", async () => {
    const token = await appToken();
    env.DEV_MODEL_URL = "http://localhost:11434/v1";
    await ask(token);
    expect(out.modelCalls).toHaveLength(1); // the real address: Bedrock as always
    env.ORIGIN = "http://localhost:8788";
    const response = await ask(token);
    expect(((await response.json()) as any).choices[0].message.content).toBe("A local answer.");
    expect(out.modelCalls).toHaveLength(1);
    expect(out.localCalls[0]).toMatchObject({ model: "local", messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }] });
    expect(usage()[0].tokens).toBeGreaterThan(100);
  });

  it("stores nothing of the request or the answer", async () => {
    await ask(await appToken(), "eu", { messages: [{ role: "user", content: "A very private sentence." }] });
    const everything = JSON.stringify(["users", "codes", "usage"].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
    expect(everything).not.toContain("private");
    expect(everything).not.toContain("summary");
  });

  it("needs the app's token", async () => {
    expect((await ask("")).status).toBe(401);
    expect((await ask("v1.app.not-a-token.1.x")).status).toBe(401);
    const Cookie = await browserCookie();
    expect((await app("/eu/v1/chat/completions", { messages: [{ role: "user", content: "x" }] }, { Cookie })).status).toBe(401);
    expect(out.modelCalls).toHaveLength(0);
  });

  it("answers 402 once the subscription has ended", async () => {
    const token = await appToken();
    out.customers[ADA].subscriptions = [];
    await polarSays(ADA);
    const response = await ask(token);
    expect(response.status).toBe(402);
    expect(out.modelCalls).toHaveLength(0);
  });

  it("answers 429 at the daily limit, saying when it lifts", async () => {
    const token = await appToken();
    db.prepare("INSERT INTO usage (day, user_id, tokens) VALUES ('2026-12-04', ?, 1000)").run(ADA);
    const response = await ask(token);
    expect(response.status).toBe(429);
    expect(((await response.json()) as any).error.message).toContain("2026-12-05");
    expect(out.modelCalls).toHaveLength(0);
  });

  it("answers 429 at the weekly limit", async () => {
    const token = await appToken();
    for (const day of ["2026-12-01", "2026-12-02", "2026-12-03"]) db.prepare("INSERT INTO usage (day, user_id, tokens) VALUES (?, ?, 1000)").run(day, ADA);
    const response = await ask(token);
    expect(response.status).toBe(429);
    expect(((await response.json()) as any).error.message).toContain("2026-12-08");
  });

  it("answers 429 when one account asks too fast", async () => {
    const token = await appToken();
    limited.add(ADA);
    expect((await ask(token)).status).toBe(429);
  });

  it("keeps earlier days' usage, which is not counted against the limits", async () => {
    const token = await appToken();
    db.prepare("INSERT INTO usage (day, user_id, tokens) VALUES ('2026-10-01', ?, 999999)").run(ADA);
    expect((await ask(token)).status).toBe(200);
    expect(usage().map((row) => row.day)).toEqual(["2026-10-01", "2026-12-04"]);
  });

  it("refuses a request it cannot read or that is too large", async () => {
    const token = await appToken();
    expect((await ask(token, "eu", { messages: [] })).status).toBe(400);
    expect((await ask(token, "eu", { messages: [{ role: "user", content: "x".repeat(300 * 1024) }] })).status).toBe(400);
    expect(out.modelCalls).toHaveLength(0);
  });

  it("never passes on what the model's server said in an error", async () => {
    const token = await appToken();
    out.modelAnswer = { status: 400, body: { message: "Malformed input: The mail." } };
    const failed = await ask(token);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("The mail");
    out.modelAnswer = { status: 429, body: { message: "Too many requests" } };
    expect((await ask(token)).status).toBe(503);
    expect(usage()).toHaveLength(0);
  });
});

describe("routes", () => {
  it("answers 404 for what it does not know and 405 for the wrong method", async () => {
    expect((await get("/api/nothing")).status).toBe(404);
    expect((await get("/api/code")).status).toBe(405);
    expect((await get("/eu/v1/chat/completions")).status).toBe(405);
  });

  it("gives the page the public Turnstile key", async () => {
    expect(await (await get("/api/config")).json()).toEqual({ turnstileSiteKey: "site" });
  });
});

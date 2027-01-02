// The Worker entry against a real SQLite database (Node's own), created from
// the same migration file that D1 gets, with stand-ins for Polar, OpenRouter and Cloudflare's mail binding.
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
const AI_YEAR = "11111111-2222-4333-8444-555555555556";
const PLUS_YEAR = "11111111-2222-4333-8444-555555555558";
const ADA = "aaaaaaaa-0000-4000-8000-000000000001";

/** The outside world as the Worker sees it. Tests change these fields to set the scene. */
interface Outside {
  /** Mails Cloudflare accepted: the address and the code in each. */
  mails: { to: string; code: string }[];
  mailWorks: boolean;
  /** Polar's customers by our id. */
  customers: Record<string, { email: string; subscriptions: { id: string; product_id: string; status?: string; trial_end?: string; current_period_end?: string }[] }>;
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
  if (hostname.endsWith(".openrouter.ai") && pathname === "/api/v1/chat/completions") {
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
  for (const file of ["0001_accounts.sql", "0002_trial_end.sql", "0003_app_only.sql", "0004_plans.sql", "0005_codes_by_hmac.sql"]) db.exec(readFileSync(join(import.meta.dirname, "../migrations", file), "utf8"));
  limited = new Set();
  const limiter = { limit: async ({ key }: { key: string }) => ({ success: !limited.has(key) }) };
  env = {
    DB: fakeD1(db) as unknown as D1Database,
    BY_IP: limiter,
    MODEL: limiter,
    ORIGIN,
    SECRET: "test-secret-test-secret-test-secret",
    POLAR_API: "https://polar.test",
    POLAR_AI_MONTH: PRODUCT,
    POLAR_AI_YEAR: AI_YEAR,
    // Not created at Polar yet: this plan cannot be bought.
    POLAR_PLUS_MONTH: "REPLACE-WITH-THE-PRODUCT-ID",
    POLAR_PLUS_YEAR: PLUS_YEAR,
    POLAR_TOKEN: "polar-token",
    POLAR_WEBHOOK_SECRET: "whsec_d2hz",
    EMAIL: {
      send: async (mail) => {
        if (!out.mailWorks) throw Object.assign(new Error("refused"), { code: "E_DAILY_LIMIT_EXCEEDED" });
        out.mails.push({ to: mail.to, code: /code is (\d{6})/.exec(mail.text)![1] });
        expect(mail.from).toEqual({ email: "no-reply@openwren.app", name: "OpenWren AI" });
        expect(mail.subject).toBe(`${out.mails[out.mails.length - 1].code} is your OpenWren AI code`);
        return { messageId: "m" };
      },
    },
    OPENROUTER_KEY: "or-key",
    MODEL_URL_EU: "https://eu.openrouter.ai/api/v1",
    MODEL_URL_US: "https://us.openrouter.ai/api/v1",
    MODEL_NAME: "vendor/model-1",
    DAILY_TOKENS: "1000",
    WEEKLY_TOKENS: "3000",
    MAIL_FROM: "no-reply@openwren.app",
  };
  out = {
    mails: [],
    mailWorks: true,
    customers: {},
    checkouts: [],
    ended: [],
    polarWorks: true,
    modelCalls: [],
    localCalls: [],
    modelAnswer: { status: 200, body: { choices: [{ message: { role: "assistant", content: "A short summary." }, finish_reason: "stop" }], usage: { prompt_tokens: 90, completion_tokens: 10 } } },
  };
  clock = new Date("2026-12-04T10:00:00Z");
});

const world = (): World => ({ now: clock, fetch: outside });
const later = (secondsOn: number) => (clock = new Date(clock.getTime() + secondsOn * 1000));

/** A request as the mail app sends it. */
const app = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  handle(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5", ...headers }, body: JSON.stringify(body) }), env, world());
const get = (path: string, headers: Record<string, string> = {}) => handle(new Request(`${ORIGIN}${path}`, { headers }), env, world());
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

const users = () => db.prepare("SELECT * FROM users ORDER BY email").all() as Record<string, unknown>[];
const usage = () => db.prepare("SELECT day, tokens FROM usage ORDER BY day").all() as Record<string, unknown>[];
const mailed = () => db.prepare("SELECT day, who, count FROM mailed").all() as Record<string, unknown>[];
const codes = () => db.prepare("SELECT who, tries FROM codes").all() as Record<string, unknown>[];

/** Polar tells the service that a customer changed, signed the way Polar signs. */
async function polarSays(id: string, options: { secret?: string; at?: number } = {}) {
  const body = JSON.stringify({ type: "customer.state_changed", data: { external_id: id, email: "from-the-payload@example.org", active_subscriptions: [{ id: "forged", product_id: PRODUCT }] } });
  const timestamp = String(options.at ?? Math.floor(clock.getTime() / 1000));
  const signature = base64(await hmac(signingKey(options.secret ?? "whsec_d2hz")!, `msg_1.${timestamp}.${body}`));
  return handle(new Request(`${ORIGIN}/webhooks/polar`, { method: "POST", headers: { "webhook-id": "msg_1", "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` }, body }), env, world());
}

/** Ada is a customer with a running trial, as after she signed in and finished a checkout. */
async function adaSubscribes() {
  db.prepare("INSERT INTO users (id, email, paid) VALUES (?, ?, 0)").run(ADA, "ada@example.org");
  out.customers[ADA] = { email: "ada@example.org", subscriptions: [{ id: "sub_1", product_id: PRODUCT }] };
  expect((await polarSays(ADA)).status).toBe(200);
}
/** Asks for a code and returns the one that was mailed. */
async function codeFor(email: string) {
  expect((await app("/api/code", { email })).status).toBe(200);
  return out.mails[out.mails.length - 1].code;
}
/** Proves an address from the app and returns its token. A minute passes, so the next code can be mailed. */
async function tokenFor(email: string) {
  const response = await app("/api/token", { email, code: await codeFor(email) });
  expect(response.status).toBe(200);
  later(61);
  return ((await response.json()) as { token: string }).token;
}
const appToken = () => tokenFor("ada@example.org");
const ask = (token: string, where = "eu", body: unknown = { model: "x", messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }] }) =>
  app(`/${where}/v1/chat/completions`, body, { Authorization: `Bearer ${token}` });

describe("starting from the app", () => {
  it("mails a code to any address, and creates the unpaid account once the code is given back", async () => {
    const code = await codeFor("New@Example.org");
    expect(out.mails[0].to).toBe("new@example.org");
    expect(users()).toHaveLength(0);
    const response = await app("/api/token", { email: "new@example.org", code });
    expect(await response.json()).toMatchObject({ email: "new@example.org", paid: false });
    expect(users()).toMatchObject([{ email: "new@example.org", paid: 0, trial_end: null }]);
    // The code is used up.
    expect((await app("/api/token", { email: "new@example.org", code })).status).toBe(403);
    expect(users()).toHaveLength(1);
  });

  it("creates no account for a wrong code", async () => {
    const code = await codeFor("new@example.org");
    expect((await app("/api/token", { email: "new@example.org", code: code === "000000" ? "111111" : "000000" })).status).toBe(403);
    expect(users()).toHaveLength(0);
  });

  it("opens Polar's payment page for the signed-in account only", async () => {
    expect((await app("/api/checkout", {})).status).toBe(401);
    const token = await tokenFor("new@example.org");
    const response = await app("/api/checkout", {}, as(token));
    expect(await response.json()).toEqual({ url: `https://polar.test/pay/${out.checkouts[0].id}` });
    expect(out.checkouts[0]).toMatchObject({ external_customer_id: users()[0].id, customer_email: "new@example.org", products: [PRODUCT], success_url: `${ORIGIN}/done` });
  });

  it("sells the plan and the period the app asks for", async () => {
    const token = await tokenFor("new@example.org");
    await app("/api/checkout", { plan: "plus", period: "year" }, as(token));
    await app("/api/checkout", { plan: "ai", period: "year" }, as(token));
    expect(out.checkouts.map((checkout) => (checkout as any).products)).toEqual([[PLUS_YEAR], [AI_YEAR]]);
    expect((await app("/api/checkout", { plan: "gold", period: "year" }, as(token))).status).toBe(400);
    expect((await app("/api/checkout", { plan: "ai", period: "week" }, as(token))).status).toBe(400);
    // A plan whose product does not exist at Polar yet.
    expect((await app("/api/checkout", { plan: "plus", period: "month" }, as(token))).status).toBe(503);
    expect(out.checkouts).toHaveLength(2);
  });

  it("tells the app which plan runs and when it renews", async () => {
    const token = await tokenFor("new@example.org");
    const id = users()[0].id as string;
    expect(await (await get("/api/account", as(token))).json()).toMatchObject({ plan: null, period: null, renews: null });
    out.customers[id] = { email: "new@example.org", subscriptions: [{ id: "sub_9", product_id: PLUS_YEAR, status: "active", current_period_end: "2027-12-09T10:00:00Z" }] };
    expect(await (await get("/api/account?check=1", as(token))).json()).toMatchObject({ paid: true, plan: "plus", period: "year", renews: "2027-12-09T10:00:00.000Z" });
    // Once it has ended, nothing of it is left on the account.
    out.customers[id].subscriptions = [];
    await polarSays(id);
    expect(users()[0]).toMatchObject({ paid: 0, plan: null, renews: null });
    expect(await (await get("/api/account", as(token))).json()).toMatchObject({ paid: false, plan: null, period: null, renews: null });
  });

  it("gives OpenWren AI Plus five times the daily and weekly limits", async () => {
    const token = await tokenFor("new@example.org");
    const id = users()[0].id as string;
    out.customers[id] = { email: "new@example.org", subscriptions: [{ id: "sub_9", product_id: PRODUCT, status: "active" }] };
    expect(await (await get("/api/account?check=1", as(token))).json()).toMatchObject({ plan: "ai", dailyLimit: 1000, weeklyLimit: 3000 });
    out.customers[id].subscriptions = [{ id: "sub_9", product_id: PLUS_YEAR, status: "active" }];
    await polarSays(id);
    expect(await (await get("/api/account", as(token))).json()).toMatchObject({ plan: "plus", dailyLimit: 5000, weeklyLimit: 15000 });
    // A request that would be refused on the smaller plan goes through.
    db.prepare("INSERT INTO usage (day, user_id, tokens) VALUES (?, ?, ?)").run("2026-12-04", id, 1200);
    expect((await ask(token)).status).toBe(200);
    out.customers[id].subscriptions = [{ id: "sub_9", product_id: PRODUCT, status: "active" }];
    await polarSays(id);
    expect((await ask(token)).status).toBe(429);
  });

  it("marks the account paid when Polar reports the subscription, believing Polar and not the delivery", async () => {
    const token = await tokenFor("new@example.org");
    await app("/api/checkout", {}, as(token));
    const id = out.checkouts[0].external_customer_id;
    expect((await ask(token)).status).toBe(402);
    // The delivery claims a subscription, but Polar itself knows of none yet.
    out.customers[id] = { email: "new@example.org", subscriptions: [] };
    expect((await polarSays(id)).status).toBe(200);
    expect(users()).toMatchObject([{ id, paid: 0 }]);
    out.customers[id].subscriptions = [{ id: "sub_9", product_id: PRODUCT, status: "trialing", trial_end: "2026-12-07T10:00:00Z" }];
    expect((await polarSays(id)).status).toBe(200);
    expect(users()).toEqual([{ id, email: "new@example.org", paid: 1, token_version: 0, trial_end: "2026-12-07T10:00:00.000Z", plan: "ai-month", renews: null }]);
    // The app, which was asking the account how it stands, now sees the trial and can use the model.
    expect(await (await get("/api/account", as(token))).json()).toMatchObject({ paid: true, trialEnds: "2026-12-07T10:00:00.000Z" });
    expect((await ask(token)).status).toBe(200);
  });

  it("reads Polar directly when the app asks to check, in case the webhook is late", async () => {
    const token = await tokenFor("new@example.org");
    const id = users()[0].id as string;
    out.customers[id] = { email: "new@example.org", subscriptions: [{ id: "sub_9", product_id: PRODUCT }] };
    expect(await (await get("/api/account", as(token))).json()).toMatchObject({ paid: false });
    expect(await (await get("/api/account?check=1", as(token))).json()).toMatchObject({ paid: true });
  });

  it("does not open a second payment page for someone who already pays", async () => {
    await adaSubscribes();
    const token = await appToken();
    expect(await (await app("/api/checkout", {}, as(token))).json()).toEqual({ paid: true });
    // Nor for someone whose payment Polar knows of but has not reported yet.
    const other = await tokenFor("new@example.org");
    const id = users().find((user) => user.email === "new@example.org")!.id as string;
    out.customers[id] = { email: "new@example.org", subscriptions: [{ id: "sub_9", product_id: PRODUCT }] };
    expect(await (await app("/api/checkout", {}, as(other))).json()).toEqual({ paid: true });
    expect(out.checkouts).toHaveLength(0);
  });

  it("forgets the trial's end once the trial is over", async () => {
    db.prepare("INSERT INTO users (id, email, paid) VALUES (?, ?, 0)").run(ADA, "ada@example.org");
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

  it("never takes the address from Polar, and creates no account from a webhook", async () => {
    await adaSubscribes();
    out.customers[ADA].email = "eve@example.org";
    await polarSays(ADA);
    expect(users()).toMatchObject([{ id: ADA, email: "ada@example.org", paid: 1 }]);
    const stranger = "bbbbbbbb-0000-4000-8000-000000000002";
    out.customers[stranger] = { email: "eve@example.org", subscriptions: [{ id: "sub_2", product_id: PRODUCT }] };
    expect((await polarSays(stranger)).status).toBe(200);
    expect(users()).toHaveLength(1);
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
    const token = await appToken();
    out.customers[ADA].subscriptions = [];
    await polarSays(ADA);
    expect(users()).toMatchObject([{ id: ADA, paid: 0 }]);
    await app("/api/checkout", {}, as(token));
    expect(out.checkouts[0].external_customer_id).toBe(ADA);
  });
});

describe("a test copy closed to all but its testers", () => {
  beforeEach(() => {
    env.ONLY_ALLOWED = "yes";
    env.ALLOWED_EMAILS = "Tester@example.org, other@example.org";
  });

  it("mails no code to an address that is not listed, and signs nobody in with one", async () => {
    expect((await app("/api/code", { email: "stranger@example.org" })).status).toBe(403);
    expect(out.mails).toHaveLength(0);
    expect((await app("/api/token", { email: "stranger@example.org", code: "123456" })).status).toBe(403);
    expect(users()).toHaveLength(0);
  });

  it("lets a listed address in, whatever its case", async () => {
    const token = await tokenFor("tester@example.org");
    expect((await get("/api/account", as(token))).status).toBe(200);
  });

  it("ends the sign-in of an address taken off the list", async () => {
    const token = await tokenFor("tester@example.org");
    env.ALLOWED_EMAILS = "other@example.org";
    expect((await get("/api/account", as(token))).status).toBe(401);
    expect((await ask(token)).status).toBe(401);
  });

  it("lets nobody in while the list is missing", async () => {
    env.ALLOWED_EMAILS = undefined;
    expect((await app("/api/code", { email: "tester@example.org" })).status).toBe(403);
  });
});

describe("the code mails", () => {
  it("go out once when many are asked for one address at the same moment", async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => app("/api/code", { email: "ada@example.org" })));
    expect(answers.every((response) => response.status === 200)).toBe(true);
    expect(out.mails).toHaveLength(1);
    expect(mailed()).toMatchObject([{ count: 1 }]);
    // The one mailed is the one that works.
    expect((await app("/api/token", { email: "ada@example.org", code: out.mails[0].code })).status).toBe(200);
  });

  it("never go past five a day, even when asked for at the same moment", async () => {
    for (let i = 0; i < 5; i++) {
      await app("/api/code", { email: "ada@example.org" });
      later(61);
    }
    const answers = await Promise.all(Array.from({ length: 10 }, () => app("/api/code", { email: "ada@example.org" })));
    expect(answers.every((response) => response.status === 429)).toBe(true);
    expect(out.mails).toHaveLength(5);
  });

  it("go to one address at most once a minute", async () => {
    await app("/api/code", { email: "ada@example.org" });
    await app("/api/code", { email: "ada@example.org" });
    expect(out.mails).toHaveLength(1);
    later(61);
    await app("/api/code", { email: "ada@example.org" });
    expect(out.mails).toHaveLength(2);
  });

  it("go to one address at most five times a day, counted without storing the address", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await app("/api/code", { email: "ada@example.org" })).status).toBe(200);
      later(61);
    }
    expect((await app("/api/code", { email: "ada@example.org" })).status).toBe(429);
    expect(out.mails).toHaveLength(5);
    expect(JSON.stringify(mailed())).not.toContain("ada@");
    // Another address is not held back, and the next day the first one is free again.
    expect((await app("/api/code", { email: "bob@example.org" })).status).toBe(200);
    later(24 * 60 * 60);
    expect((await app("/api/code", { email: "ada@example.org" })).status).toBe(200);
    expect(mailed()).toHaveLength(1);
  });

  it("say so when the mail could not be sent, and count nothing", async () => {
    out.mailWorks = false;
    expect((await app("/api/code", { email: "ada@example.org" })).status).toBe(502);
    expect(codes()).toHaveLength(0);
    expect(mailed()).toHaveLength(0);
  });

  it("stop when one network address asks too often", async () => {
    limited.add("203.0.113.5");
    expect((await app("/api/code", { email: "ada@example.org" })).status).toBe(429);
    expect((await app("/api/token", { email: "ada@example.org", code: "123456" })).status).toBe(429);
  });

  it("refuse what is not an address", async () => {
    expect((await app("/api/code", { email: "not an address" })).status).toBe(400);
    expect(out.mails).toHaveLength(0);
  });
});

describe("signing in with a code", () => {
  beforeEach(adaSubscribes);

  it("signs the app in once with a code, and not twice", async () => {
    const code = await codeFor("ada@example.org");
    const first = await app("/api/token", { email: "ada@example.org", code });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ email: "ada@example.org", paid: true });
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
    expect(codes()).toHaveLength(0);
    expect(users()).toHaveLength(1);
  });

  it("kills a code after five wrong guesses", async () => {
    const code = await codeFor("ada@example.org");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await app("/api/token", { email: "ada@example.org", code: wrong })).status).toBe(403);
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
  });

  it("keeps a waiting code without the address in readable form", async () => {
    await codeFor("ada@example.org");
    const rows = db.prepare("SELECT * FROM codes").all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("ada@"); // with the @: a hash can hold the letters "ada"
    expect(rows[0].who).toMatch(/^[0-9a-f]{64}$/);
  });

  it("counts guesses sent at the same moment, so they cannot get past the five-guess limit", async () => {
    const code = await codeFor("ada@example.org");
    const wrong = (n: number) => String((Number(code) + 1 + n) % 1_000_000).padStart(6, "0");
    const answers = await Promise.all(Array.from({ length: 20 }, (_, n) => app("/api/token", { email: "ada@example.org", code: wrong(n) })));
    expect(answers.every((response) => response.status === 403)).toBe(true);
    expect(codes()).toHaveLength(0);
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
  });

  it("lets a right code sign in once, even when it is sent twice at the same moment", async () => {
    const code = await codeFor("ada@example.org");
    const answers = await Promise.all([1, 2].map(() => app("/api/token", { email: "ada@example.org", code })));
    expect(answers.map((response) => response.status).sort()).toEqual([200, 403]);
  });

  it("refuses a code after ten minutes", async () => {
    const code = await codeFor("ada@example.org");
    later(601);
    expect((await app("/api/token", { email: "ada@example.org", code })).status).toBe(403);
  });

  it("uses a fixed code without mailing on a developer's computer, and never on the real service", async () => {
    env.DEV_CODE = "424242";
    await app("/api/code", { email: "ada@example.org" });
    expect(out.mails).toHaveLength(1); // the real address: mailed as always
    expect((await app("/api/token", { email: "ada@example.org", code: "424242" })).status).toBe(403);
    later(61);
    env.ORIGIN = "http://localhost:8788";
    await app("/api/code", { email: "ada@example.org" });
    expect(out.mails).toHaveLength(1);
    expect((await app("/api/token", { email: "ada@example.org", code: "424242" })).status).toBe(200);
  });
});

describe("the account", () => {
  beforeEach(adaSubscribes);

  it("is shown to the app's token and to nothing else", async () => {
    expect((await get("/api/account")).status).toBe(401);
    expect((await get("/api/account", { Cookie: "__Host-openwren=v1.web.x.1.y" })).status).toBe(401);
    const token = await appToken();
    expect((await get("/api/account", { Cookie: `__Host-openwren=${token}` })).status).toBe(401);
    expect(await (await get("/api/account", as(token))).json()).toEqual({ email: "ada@example.org", paid: true, trialEnds: null, plan: "ai", period: "month", renews: null, usedToday: 0, usedThisWeek: 0, dailyLimit: 1000, weeklyLimit: 3000 });
  });

  it("changes nothing without a token", async () => {
    for (const path of ["/api/portal", "/api/sign-out-everywhere", "/api/delete", "/api/checkout"]) expect((await app(path, {})).status).toBe(401);
    expect(users()).toHaveLength(1);
  });

  it("opens Polar's billing pages for the signed-in customer", async () => {
    expect(await (await app("/api/portal", {}, as(await appToken()))).json()).toEqual({ url: `https://polar.test/portal/${ADA}` });
  });

  it("ends every token with Sign out everywhere", async () => {
    const first = await appToken();
    const second = await appToken();
    expect((await ask(first)).status).toBe(200);
    expect((await app("/api/sign-out-everywhere", {}, as(second))).status).toBe(200);
    expect((await ask(first)).status).toBe(401);
    expect((await get("/api/account", as(second))).status).toBe(401);
  });

  it("deletes the account, ending the subscription first", async () => {
    const token = await appToken();
    await ask(token);
    expect((await app("/api/delete", {}, as(token))).status).toBe(200);
    expect(out.ended).toEqual(["sub_1"]);
    expect(users()).toHaveLength(0);
    expect(usage()).toHaveLength(0);
    expect(codes()).toHaveLength(0);
    expect((await ask(token)).status).toBe(401);
  });

  it("deletes nothing when Polar cannot be reached", async () => {
    const token = await appToken();
    out.polarWorks = false;
    expect((await app("/api/delete", {}, as(token))).status).toBe(502);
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
    // Sent to the region's own address, which answers inside that region or not at all.
    expect(out.modelCalls[0].url).toBe("https://eu.openrouter.ai/api/v1/chat/completions");
    // Only the texts are the caller's; the model, the length and the demand that nothing is kept are the service's.
    expect(out.modelCalls[0].body).toEqual({ model: "vendor/model-1", messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }], max_tokens: 2048, provider: { zdr: true, data_collection: "deny" }, reasoning: { enabled: false } });
    expect(out.modelCalls[0].headers.Authorization).toBe("Bearer or-key");
    expect(body.model).toBe("vendor/model-1");
    await ask(token, "us");
    expect(out.modelCalls[1].url).toBe("https://us.openrouter.ai/api/v1/chat/completions");
    // Each request: 90 input tokens, and 10 output tokens counted five times, as they cost five times as much.
    expect(usage()).toEqual([{ day: "2026-12-04", tokens: 280 }]);
  });

  it("uses a model on the developer's computer when told to, and never on the real service", async () => {
    const token = await appToken();
    env.DEV_MODEL_URL = "http://localhost:11434/v1";
    await ask(token);
    expect(out.modelCalls).toHaveLength(1); // the real address: OpenRouter as always
    env.ORIGIN = "http://localhost:8788";
    const response = await ask(token);
    expect(((await response.json()) as any).choices[0].message.content).toBe("A local answer.");
    expect(out.modelCalls).toHaveLength(1);
    expect(out.localCalls[0]).toMatchObject({ model: "local", messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }] });
    expect(usage()[0].tokens).toBeGreaterThan(100);
  });

  it("stores nothing of the request or the answer", async () => {
    await ask(await appToken(), "eu", { messages: [{ role: "user", content: "A very private sentence." }] });
    const everything = JSON.stringify(["users", "codes", "usage", "mailed"].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
    expect(everything).not.toContain("private");
    expect(everything).not.toContain("summary");
  });

  it("needs the app's token", async () => {
    expect((await ask("")).status).toBe(401);
    expect((await ask("v1.app.not-a-token.1.x")).status).toBe(401);
    const token = await appToken();
    expect((await app("/eu/v1/chat/completions", { messages: [{ role: "user", content: "x" }] }, { Cookie: `__Host-openwren=${token}` })).status).toBe(401);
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

  it("refuses a prompt larger than the mail app ever builds, before anything is sent", async () => {
    const token = await appToken();
    const refusal = await ask(token, "eu", { messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "x".repeat(72_000) }] });
    expect(refusal.status).toBe(413);
    expect(((await refusal.json()) as any).error.message).toContain("too much text");
    // Counted in bytes, so text in a script of several bytes a letter is not let through at three times the size.
    expect((await ask(token, "eu", { messages: [{ role: "user", content: "漢".repeat(25_000) }] })).status).toBe(413);
    expect(out.modelCalls).toHaveLength(0);
    expect((await ask(token, "eu", { messages: [{ role: "user", content: "x".repeat(71_000) }] })).status).toBe(200);
    expect(usage()).toHaveLength(1);
  });

  it("refuses a request it cannot read or that is too large", async () => {
    const token = await appToken();
    expect((await ask(token, "eu", { messages: [] })).status).toBe(400);
    expect((await ask(token, "eu", { messages: [{ role: "user", content: "x".repeat(300 * 1024) }] })).status).toBe(400);
    expect(out.modelCalls).toHaveLength(0);
  });

  it("never passes on what the model's server said in an error", async () => {
    const token = await appToken();
    out.modelAnswer = { status: 400, body: { error: { message: "Malformed input: The mail." } } };
    const failed = await ask(token);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("The mail");
    out.modelAnswer = { status: 429, body: { error: { message: "Too many requests" } } };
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

  it("has no routes left for a browser to sign in with", async () => {
    for (const path of ["/api/sign-in", "/api/handover", "/api/sign-out", "/api/config"]) expect((await app(path, {})).status).toBe(404);
  });
});

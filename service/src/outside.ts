// The three services this Worker calls: Polar (payment), OpenRouter (the
// model, at its regional addresses) and Cloudflare Email Sending (the code
// mails). Each goes through the `fetch` or the binding it is given, so tests
// can stand in for the real services.

import type { Chat } from "./chat";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// ---------- Polar ----------

/** What can be bought: one of two plans, paid by the month or by the year. Each is a product at Polar. */
export const OFFERS = ["ai-month", "ai-year", "plus-month", "plus-year"] as const;
export type Offer = (typeof OFFERS)[number];
export const isOffer = (value: unknown): value is Offer => OFFERS.includes(value as Offer);

export interface Polar {
  api: string;
  token: string;
  /** The product id of each offer. One that is not a UUID is not for sale here. */
  products: Record<Offer, string>;
  fetch: Fetch;
}

/** The offer a Polar product stands for, if it is one of ours. */
const offerOf = (p: Polar, product: unknown): Offer | null => OFFERS.find((offer) => isUuid(p.products[offer]) && p.products[offer] === product) ?? null;

async function polar(p: Polar, method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  try {
    const response = await p.fetch(`${p.api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${p.token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: response.status, json: json ?? {} };
  } catch {
    return { status: 0, json: {} };
  }
}

/** The address of a new checkout of one offer for this customer, or null when Polar did not make one. */
export async function createCheckout(p: Polar, offer: Offer, id: string, email: string, successUrl: string): Promise<string | null> {
  const { status, json } = await polar(p, "POST", "/v1/checkouts/", { products: [p.products[offer]], external_customer_id: id, customer_email: email, success_url: successUrl });
  return status >= 200 && status < 300 && typeof json.url === "string" ? json.url : null;
}

export interface CustomerState {
  email: string;
  /** Ids of this customer's subscriptions to our products that are running (trial or paid). */
  subscriptions: string[];
  /** What the first of them is for. */
  offer: Offer | null;
  /** When it renews, or ends if it was cancelled. */
  renews: string | null;
  /** When the free trial ends, while one is running. */
  trialEnd: string | null;
}

/** What Polar knows of a customer: "none" when it has no such customer, "failed" when it could not be asked. */
export async function customerState(p: Polar, id: string): Promise<CustomerState | "none" | "failed"> {
  const { status, json } = await polar(p, "GET", `/v1/customers/external/${id}/state`);
  if (status === 404) return "none";
  if (status !== 200 || typeof json.email !== "string") return "failed";
  const active = Array.isArray(json.active_subscriptions) ? (json.active_subscriptions as { id?: unknown; product_id?: unknown; status?: unknown; trial_end?: unknown; current_period_end?: unknown }[]) : [];
  const ours = active.filter((s) => offerOf(p, s?.product_id) && typeof s.id === "string");
  const date = (value: unknown) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
  const trial = ours.find((s) => s.status === "trialing" && date(s.trial_end));
  return {
    email: json.email.trim().toLowerCase(),
    subscriptions: ours.map((s) => s.id as string),
    offer: ours.length ? offerOf(p, ours[0].product_id) : null,
    renews: ours.length ? date(ours[0].current_period_end) : null,
    trialEnd: trial ? date(trial.trial_end) : null,
  };
}

/** A link into Polar's own pages for this customer: invoices, card, cancel. */
export async function portalUrl(p: Polar, id: string): Promise<string | null> {
  const { status, json } = await polar(p, "POST", "/v1/customer-sessions/", { external_customer_id: id });
  return status >= 200 && status < 300 && typeof json.customer_portal_url === "string" ? json.customer_portal_url : null;
}

/** Ends a subscription now. */
export async function endSubscription(p: Polar, subscriptionId: string): Promise<boolean> {
  const { status } = await polar(p, "DELETE", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
  return status >= 200 && status < 300;
}

// ---------- the model ----------

export interface Model {
  /** The address of an OpenAI-compatible API, up to and including "/v1". For OpenRouter, the host decides the region. */
  url: string;
  /** Empty for a model on the developer's own computer. */
  key: string;
  name: string;
  fetch: Fetch;
}

/**
 * One answer from the model. On OpenRouter the regional host ("eu." or "us.") keeps the
 * request inside that region or fails, and every request also demands a provider that keeps
 * nothing of it and may not use it for training, and switches the model's thinking off: these are
 * short writing tasks, and thinking first made every answer slow. Returns the answer's JSON, or the status that
 * came instead (0 when the service could not be reached). Nothing of the request or the
 * answer is kept or logged here.
 */
export async function ask(m: Model, chat: Chat, strict: boolean): Promise<{ ok: true; json: unknown } | { ok: false; status: number }> {
  const body = { model: m.name, messages: chat.messages, max_tokens: chat.maxTokens, ...(strict ? { provider: { zdr: true, data_collection: "deny" }, reasoning: { enabled: false } } : {}) };
  try {
    const response = await m.fetch(`${m.url.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(m.key ? { Authorization: `Bearer ${m.key}` } : {}) },
      body: JSON.stringify(body),
    });
    // Only the status goes to the Worker's log: the service's own error text could quote the request.
    if (!response.ok) console.error(`the model service refused: ${response.status}`);
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, json: await response.json().catch(() => null) };
  } catch {
    console.error("the model service could not be reached");
    return { ok: false, status: 0 };
  }
}

// ---------- mail ----------

/** Cloudflare's Email Sending binding, as far as this service uses it. */
export interface Mailer {
  send(message: { to: string; from: { email: string; name: string }; subject: string; text: string }): Promise<unknown>;
}

/** Mails a sign-in code. True when Cloudflare accepted the mail. */
export async function mailCode(mailer: Mailer, from: string, to: string, code: string): Promise<boolean> {
  try {
    await mailer.send({
      to,
      from: { email: from, name: "OpenWren AI" },
      subject: `${code} is your OpenWren AI code`,
      text: `Your OpenWren AI code is ${code}\n\nIt works for 10 minutes and only once. If you did not ask for it, you can ignore this mail: nobody can sign in without the code.\n`,
    });
    return true;
  } catch (error) {
    // The kind of refusal only, such as "E_DAILY_LIMIT_EXCEEDED": its text can name the address.
    console.error(`the code mail was refused: ${(error as { code?: unknown } | null)?.code ?? "no code"}`);
    return false;
  }
}

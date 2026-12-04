// The three services this Worker calls: Polar (payment), Amazon Bedrock (the
// model) and Amazon SES (the code mails). Each call goes through the `fetch`
// it is given, so tests can stand in for the real services.

import type { ConverseRequest } from "./converse";
import { signedHeaders, type Keys } from "./sigv4";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// ---------- Polar ----------

export interface Polar {
  api: string;
  token: string;
  product: string;
  fetch: Fetch;
}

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

/** The address of a new checkout for this customer, or null when Polar did not make one. */
export async function createCheckout(p: Polar, id: string, email: string, successUrl: string): Promise<string | null> {
  const { status, json } = await polar(p, "POST", "/v1/checkouts/", { products: [p.product], external_customer_id: id, customer_email: email, success_url: successUrl });
  return status >= 200 && status < 300 && typeof json.url === "string" ? json.url : null;
}

export interface CustomerState {
  email: string;
  /** Ids of this customer's subscriptions to our product that are running (trial or paid). */
  subscriptions: string[];
  /** When the free trial ends, while one is running. */
  trialEnd: string | null;
}

/** What Polar knows of a customer: "none" when it has no such customer, "failed" when it could not be asked. */
export async function customerState(p: Polar, id: string): Promise<CustomerState | "none" | "failed"> {
  const { status, json } = await polar(p, "GET", `/v1/customers/external/${id}/state`);
  if (status === 404) return "none";
  if (status !== 200 || typeof json.email !== "string") return "failed";
  const active = Array.isArray(json.active_subscriptions) ? (json.active_subscriptions as { id?: unknown; product_id?: unknown; status?: unknown; trial_end?: unknown }[]) : [];
  const ours = active.filter((s) => s?.product_id === p.product && typeof s.id === "string");
  const trial = ours.find((s) => s.status === "trialing" && typeof s.trial_end === "string" && !Number.isNaN(Date.parse(s.trial_end)));
  return { email: json.email.trim().toLowerCase(), subscriptions: ours.map((s) => s.id as string), trialEnd: trial ? new Date(trial.trial_end as string).toISOString() : null };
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

// ---------- Amazon ----------

export interface Aws {
  keys: Keys;
  fetch: Fetch;
  now: Date;
}

async function aws(a: Aws, region: string, service: string, url: string, body: unknown): Promise<Response | null> {
  const text = JSON.stringify(body);
  try {
    const headers = await signedHeaders(a.keys, region, service, "POST", url, { "Content-Type": "application/json" }, text, a.now);
    return await a.fetch(url, { method: "POST", headers, body: text });
  } catch {
    return null;
  }
}

/**
 * One answer from the model. `model` is a Bedrock inference profile, whose
 * first letters ("eu." or "us.") decide where the request may be handled.
 * Returns the answer's JSON, or the status that came instead (0 when Bedrock
 * could not be reached). Nothing of the request or the answer is kept here.
 */
export async function converse(a: Aws, region: string, model: string, request: ConverseRequest): Promise<{ ok: true; json: unknown } | { ok: false; status: number }> {
  const response = await aws(a, region, "bedrock", `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(model)}/converse`, request);
  if (!response) return { ok: false, status: 0 };
  if (!response.ok) return { ok: false, status: response.status };
  return { ok: true, json: await response.json().catch(() => null) };
}

/**
 * Local development only: the same request sent to an OpenAI-compatible server on the
 * developer's computer (Ollama, llama.cpp, a stand-in), answered in Converse's shape so
 * the rest of the route is the same. Tokens the server does not count are estimated.
 */
export async function localModel(fetch: Fetch, server: string, model: string, request: ConverseRequest): Promise<{ ok: true; json: unknown } | { ok: false; status: number }> {
  const join = (parts: { text: string }[]) => parts.map((part) => part.text).join("\n\n");
  const messages = [...(request.system ? [{ role: "system", content: join(request.system) }] : []), ...request.messages.map((turn) => ({ role: turn.role, content: join(turn.content) }))];
  try {
    const response = await fetch(`${server.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, messages, max_tokens: request.inferenceConfig.maxTokens }) });
    if (!response.ok) return { ok: false, status: response.status };
    const answer = (await response.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const text = answer.choices?.[0]?.message?.content;
    if (typeof text !== "string") return { ok: true, json: null };
    const estimate = (chars: number) => Math.ceil(chars / 4);
    const sent = messages.reduce((sum, message) => sum + message.content.length, 0);
    return { ok: true, json: { output: { message: { content: [{ text }] } }, usage: { inputTokens: answer.usage?.prompt_tokens ?? estimate(sent), outputTokens: answer.usage?.completion_tokens ?? estimate(text.length) } } };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Mails a sign-in code. True when Amazon accepted the mail. */
export async function mailCode(a: Aws, region: string, from: string, to: string, code: string): Promise<boolean> {
  const response = await aws(a, region, "ses", `https://email.${region}.amazonaws.com/v2/email/outbound-emails`, {
    FromEmailAddress: from,
    Destination: { ToAddresses: [to] },
    Content: {
      Simple: {
        Subject: { Data: `${code} is your OpenWren AI code` },
        Body: { Text: { Data: `Your OpenWren AI code is ${code}\n\nIt works for 10 minutes and only once. If you did not ask for it, you can ignore this mail: nobody can sign in without the code.\n` } },
      },
    },
  });
  return response?.ok ?? false;
}

/** True when Cloudflare Turnstile confirms the page's check was passed. */
export async function passedTurnstile(fetch: Fetch, secret: string, response: unknown, ip: string): Promise<boolean> {
  if (typeof response !== "string" || response === "" || response.length > 2048) return false;
  try {
    const answer = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response, remoteip: ip }).toString(),
    });
    return ((await answer.json()) as { success?: unknown }).success === true;
  } catch {
    return false;
  }
}

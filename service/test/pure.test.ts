import { describe, expect, it } from "vitest";
import { CODE_SECONDS, cleanEmail, codeHash, judge, newCode } from "../src/codes";
import { fromConverse, toConverse, toOpenAi } from "../src/converse";
import { base64, hmac } from "../src/crypto";
import { blockedUntil, setting, shift, used } from "../src/limits";
import { signedHeaders } from "../src/sigv4";
import { TOKEN_SECONDS, makeToken, readToken, tokenHolds } from "../src/tokens";
import { fromPolar, signingKey } from "../src/webhook";

const SECRET = "a-test-secret-of-some-length";

describe("codes", () => {
  it("accepts addresses and lowercases them, and refuses what cannot be one", () => {
    expect(cleanEmail("  Ada@Example.org ")).toBe("ada@example.org");
    for (const bad of ["", "ada", "ada@", "a b@example.org", "ada@example", 5, null, `${"a".repeat(250)}@example.org`]) expect(cleanEmail(bad)).toBeNull();
  });

  it("makes six digits", () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it("judges a guess: right, wrong, the fifth wrong one, expired, none waiting", async () => {
    const email = "ada@example.org";
    const waiting = { hash: await codeHash(SECRET, email, "123456"), expires: 1000 + CODE_SECONDS, tries: 0 };
    expect(await judge(SECRET, email, "123456", waiting, 1000)).toBe("right");
    expect(await judge(SECRET, email, " 123456 ", waiting, 1000)).toBe("right");
    expect(await judge(SECRET, email, "654321", waiting, 1000)).toBe("wrong");
    expect(await judge(SECRET, email, 123456, waiting, 1000)).toBe("wrong");
    expect(await judge(SECRET, email, "654321", { ...waiting, tries: 4 }, 1000)).toBe("dead");
    expect(await judge(SECRET, email, "123456", waiting, 1000 + CODE_SECONDS)).toBe("dead");
    expect(await judge(SECRET, email, "123456", undefined, 1000)).toBe("none");
    // A code is good for its own address only.
    expect(await judge(SECRET, "eve@example.org", "123456", waiting, 1000)).toBe("wrong");
  });
});

describe("tokens", () => {
  const id = "0190a0b0-1111-7222-8333-444455556666";

  it("holds until it runs out, for its own kind, account and version", async () => {
    const token = await makeToken(SECRET, "app", id, 0, 1000);
    const read = readToken(token, 1000)!;
    expect(read).toMatchObject({ kind: "app", id, expires: 1000 + TOKEN_SECONDS });
    expect(await tokenHolds(SECRET, read, 0)).toBe(true);
    expect(await tokenHolds(SECRET, read, 1)).toBe(false); // signed out everywhere
    expect(await tokenHolds("another-secret", read, 0)).toBe(false);
    expect(readToken(token, 1000 + TOKEN_SECONDS)).toBeNull();
  });

  it("cannot be turned into another kind, account or a later end", async () => {
    const token = await makeToken(SECRET, "app", id, 0, 1000);
    const asWeb = readToken(token.replace(".app.", ".web."), 1000)!;
    expect(await tokenHolds(SECRET, asWeb, 0)).toBe(false);
    const parts = token.split(".");
    const later = readToken([parts[0], parts[1], parts[2], String(Number(parts[3]) + 1), parts[4]].join("."), 1000)!;
    expect(await tokenHolds(SECRET, later, 0)).toBe(false);
    for (const bad of ["", "v1.app", "v2.app.x.1.y", `v1.root.${id}.9999999999.${"0".repeat(64)}`, `v1.app.${id}.soon.${"0".repeat(64)}`]) expect(readToken(bad, 1000)).toBeNull();
  });
});

describe("limits", () => {
  const limits = { daily: 100, weekly: 300 };

  it("adds up today and the seven days that count", () => {
    const rows = [
      { day: "2026-12-04", tokens: 40 },
      { day: "2026-11-28", tokens: 10 },
      { day: "2026-11-27", tokens: 999 }, // eight days ago: outside the window
    ];
    expect(used(rows, "2026-12-04")).toEqual({ today: 40, week: 50 });
    expect(shift("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("lets an account under both limits go on", () => {
    expect(blockedUntil([{ day: "2026-12-04", tokens: 99 }], "2026-12-04", limits)).toBeNull();
  });

  it("holds an account at the daily limit until tomorrow", () => {
    expect(blockedUntil([{ day: "2026-12-04", tokens: 100 }], "2026-12-04", limits)).toBe("2026-12-05");
  });

  it("holds an account at the weekly limit until enough has left the window", () => {
    const rows = [
      { day: "2026-12-01", tokens: 90 },
      { day: "2026-12-02", tokens: 90 },
      { day: "2026-12-03", tokens: 90 },
      { day: "2026-12-04", tokens: 90 },
    ];
    // The usage of 1 December leaves the window on 8 December.
    expect(blockedUntil(rows, "2026-12-04", limits)).toBe("2026-12-08");
  });

  it("reads a limit from a variable, with a fallback", () => {
    expect(setting("1500000", 7)).toBe(1500000);
    for (const bad of [undefined, "", "many", "-5", "0", "1.5"]) expect(setting(bad, 7)).toBe(7);
  });
});

describe("the OpenAI format and Bedrock's", () => {
  it("takes only the texts from a request", () => {
    const body = { model: "anything", temperature: 2, max_tokens: 999999, messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }] };
    expect(toConverse(body, 2048)).toEqual({ system: [{ text: "Summarise." }], messages: [{ role: "user", content: [{ text: "The mail." }] }], inferenceConfig: { maxTokens: 2048 } });
  });

  it("joins texts in a row from one side into one turn", () => {
    const made = toConverse({ messages: [{ role: "user", content: "a" }, { role: "user", content: "b" }] }, 10)!;
    expect(made.messages).toEqual([{ role: "user", content: [{ text: "a" }, { text: "b" }] }]);
    expect(made.system).toBeUndefined();
  });

  it("refuses what it does not understand", () => {
    for (const bad of [null, {}, { messages: [] }, { messages: [{ role: "system", content: "only" }] }, { messages: [{ role: "tool", content: "x" }] }, { messages: [{ role: "user", content: [{ type: "text", text: "x" }] }] }, { messages: [{ role: "user", content: " " }] }, { messages: [{ role: "assistant", content: "x" }] }])
      expect(toConverse(bad, 10)).toBeNull();
  });

  it("reads an answer and writes it the OpenAI way", () => {
    const answer = fromConverse({ output: { message: { role: "assistant", content: [{ text: "A short " }, { text: "summary." }] } }, stopReason: "end_turn", usage: { inputTokens: 120, outputTokens: 8 } })!;
    expect(answer).toEqual({ text: "A short summary.", inputTokens: 120, outputTokens: 8, cut: false });
    const sent = toOpenAi(answer, "claude-haiku", 1700000000);
    expect(sent.choices[0]).toEqual({ index: 0, message: { role: "assistant", content: "A short summary." }, finish_reason: "stop" });
    expect(sent.usage).toEqual({ prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 });
    expect(fromConverse({ output: { message: { content: [] } } })).toBeNull();
    expect(fromConverse({ message: "Too many requests" })).toBeNull();
  });
});

describe("AWS signing", () => {
  const keys = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

  it("matches the signature in AWS's own test suite (get-vanilla)", async () => {
    const headers = await signedHeaders(keys, "us-east-1", "service", "GET", "https://example.amazonaws.com/", {}, "", new Date("2015-08-30T12:36:00Z"));
    expect(headers.Authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
    expect(headers["x-amz-date"]).toBe("20150830T123600Z");
  });

  it("signs the content type too, and keeps it in the request", async () => {
    const headers = await signedHeaders(keys, "eu-central-1", "bedrock", "POST", "https://bedrock-runtime.eu-central-1.amazonaws.com/model/eu.x-v1%3A0/converse", { "Content-Type": "application/json" }, "{}", new Date("2026-12-04T10:00:00Z"));
    expect(headers.Authorization).toContain("SignedHeaders=content-type;host;x-amz-date");
    expect(headers.Authorization).toContain("/20261204/eu-central-1/bedrock/aws4_request");
    expect(headers["Content-Type"]).toBe("application/json");
  });
});

describe("webhooks", () => {
  const secret = "whsec_dGVzdC1zZWNyZXQ="; // "test-secret"
  const body = '{"type":"customer.state_changed"}';
  const signed = async (timestamp: number, key = secret) => new Headers({ "webhook-id": "msg_1", "webhook-timestamp": String(timestamp), "webhook-signature": `v1,${base64(await hmac(signingKey(key)!, `msg_1.${timestamp}.${body}`))}` });

  it("accepts Polar's signature", async () => {
    expect(await fromPolar(secret, await signed(1000), body, 1010)).toBe(true);
  });

  it("refuses another key, a changed body, an old delivery and missing headers", async () => {
    expect(await fromPolar(secret, await signed(1000, "whsec_c29tZW9uZS1lbHNl"), body, 1010)).toBe(false);
    expect(await fromPolar(secret, await signed(1000), `${body} `, 1010)).toBe(false);
    expect(await fromPolar(secret, await signed(1000), body, 1000 + 301)).toBe(false);
    expect(await fromPolar(secret, new Headers(), body, 1010)).toBe(false);
    expect(await fromPolar("", await signed(1000), body, 1010)).toBe(false);
    expect(await fromPolar("not-a-secret", await signed(1000), body, 1010)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { CODE_SECONDS, cleanEmail, codeHash, judge, newCode } from "../src/codes";
import { promptBytes, readAnswer, readChat, toOpenAi, weighed } from "../src/chat";
import { base64, hmac } from "../src/crypto";
import { blockedUntil, setting, shift, used } from "../src/limits";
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

  it("holds until it runs out, for its own account and version", async () => {
    const token = await makeToken(SECRET, id, 0, 1000);
    const read = readToken(token, 1000)!;
    expect(read).toMatchObject({ id, expires: 1000 + TOKEN_SECONDS });
    expect(await tokenHolds(SECRET, read, 0)).toBe(true);
    expect(await tokenHolds(SECRET, read, 1)).toBe(false); // signed out everywhere
    expect(await tokenHolds("another-secret", read, 0)).toBe(false);
    expect(readToken(token, 1000 + TOKEN_SECONDS)).toBeNull();
  });

  it("cannot be turned into another kind, account or a later end", async () => {
    const token = await makeToken(SECRET, id, 0, 1000);
    expect(readToken(token.replace(".app.", ".web."), 1000)).toBeNull();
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

describe("the chat format", () => {
  it("takes only the texts from a request", () => {
    const body = { model: "anything", temperature: 2, max_tokens: 999999, provider: { zdr: false }, messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail.", name: "x" }] };
    expect(readChat(body, 2048)).toEqual({ messages: [{ role: "system", content: "Summarise." }, { role: "user", content: "The mail." }], maxTokens: 2048 });
  });

  it("refuses what it does not understand", () => {
    for (const bad of [null, {}, { messages: [] }, { messages: [{ role: "system", content: "only" }] }, { messages: [{ role: "tool", content: "x" }] }, { messages: [{ role: "user", content: [{ type: "text", text: "x" }] }] }, { messages: [{ role: "user", content: " " }] }, { messages: [{ role: "assistant", content: "x" }] }])
      expect(readChat(bad, 10)).toBeNull();
  });

  it("reads an answer and writes it again with the text and the counts only", () => {
    const chat = readChat({ messages: [{ role: "user", content: "The mail." }] }, 10)!;
    const answer = readAnswer({ id: "gen-1", provider: "Somewhere", choices: [{ message: { role: "assistant", content: "A short summary." }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 8 } }, chat)!;
    expect(answer).toEqual({ text: "A short summary.", inputTokens: 120, outputTokens: 8, cut: false });
    const sent = toOpenAi(answer, "claude-haiku", 1700000000);
    expect(sent.choices[0]).toEqual({ index: 0, message: { role: "assistant", content: "A short summary." }, finish_reason: "stop" });
    expect(sent.usage).toEqual({ prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 });
    expect(JSON.stringify(sent)).not.toContain("Somewhere");
    expect(readAnswer({ choices: [{ message: { content: "" } }] }, chat)).toBeNull();
    expect(readAnswer({ error: { message: "Too many requests" } }, chat)).toBeNull();
  });

  it("estimates the tokens a server did not count, and sees an answer that was cut", () => {
    const chat = readChat({ messages: [{ role: "user", content: "x".repeat(400) }] }, 10)!;
    expect(readAnswer({ choices: [{ message: { content: "y".repeat(40) }, finish_reason: "length" }] }, chat)).toMatchObject({ inputTokens: 100, outputTokens: 10, cut: true });
  });
});

describe("what a request counts for", () => {
  it("counts an output token as many times as it costs more", () => {
    expect(weighed({ inputTokens: 1000, outputTokens: 200 }, 5)).toBe(2000);
    // Two requests of the same cost count the same, whatever their share of input and output.
    expect(weighed({ inputTokens: 2000, outputTokens: 0 }, 5)).toBe(weighed({ inputTokens: 0, outputTokens: 400 }, 5));
    expect(weighed({ inputTokens: 10, outputTokens: 1 }, 4.5)).toBe(15);
  });

  it("measures a prompt in bytes", () => {
    expect(promptBytes(readChat({ messages: [{ role: "system", content: "ab" }, { role: "user", content: "漢é" }] }, 10)!)).toBe(7);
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

import { describe, expect, it } from "vitest";
import { trialDaysLeft, usagePercent, aiOn, answerHtml, neverSendEntry, neverSendList, quotedTail, FORWARD_MARK } from "./ai";

describe("aiOn", () => {
  it("is off until it is switched on and a server and a model are entered", () => {
    expect(aiOn({}, "summaries")).toBe(false);
    expect(aiOn({ ai_consent: "yes", ai_server: "https://api.example.com/v1" }, "summaries")).toBe(false);
    expect(aiOn({ ai_server: "https://api.example.com/v1", ai_model: "small" }, "summaries")).toBe(false);
    expect(aiOn({ ai_consent: "yes", ai_server: "https://api.example.com/v1", ai_model: "small" }, "summaries")).toBe(true);
  });
  it("with OpenWren AI, is on once signed in, whatever server was entered before", () => {
    expect(aiOn({ ai_consent: "yes", ai_provider: "openwren", ai_server: "https://api.example.com/v1", ai_model: "small" }, "summaries")).toBe(false);
    expect(aiOn({ ai_consent: "yes", ai_provider: "openwren", ai_account: "ada@example.org" }, "summaries")).toBe(true);
    expect(aiOn({ ai_consent: "yes", ai_provider: "own", ai_account: "ada@example.org" }, "summaries")).toBe(false);
  });
  it("follows the switch of each feature", () => {
    const settings = { ai_consent: "yes", ai_server: "https://api.example.com/v1", ai_model: "small", ai_write: "off" };
    expect(aiOn(settings, "write")).toBe(false);
    expect(aiOn(settings, "ask")).toBe(true);
  });
});

describe("the account's numbers", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  it("counts a started trial day as a day left", () => {
    expect(trialDaysLeft("2026-12-07T12:41:00Z", now)).toBe(4);
    expect(trialDaysLeft("2026-12-04T13:00:00Z", now)).toBe(1);
    expect(trialDaysLeft("2026-12-04T11:00:00Z", now)).toBe(0);
    for (const none of [null, undefined, "", "soon"]) expect(trialDaysLeft(none, now)).toBe(0);
  });
  it("shows usage as a percentage that never hides a little use or passes 100", () => {
    expect(usagePercent(412_000, 1_500_000)).toBe(27);
    expect(usagePercent(10, 1_500_000)).toBe(1);
    expect(usagePercent(0, 1_500_000)).toBe(0);
    expect(usagePercent(2_000_000, 1_500_000)).toBe(100);
    expect(usagePercent(5, 0)).toBe(0);
  });
});

describe("neverSendList", () => {
  it("reads the stored list and drops what it cannot read", () => {
    expect(neverSendList('[{"kind":"domain","value":"mybank.example"},{"kind":"folder","value":19},{"kind":"folder","value":"19"},{"kind":"other"}]')).toEqual([
      { kind: "domain", value: "mybank.example" },
      { kind: "folder", value: 19 },
    ]);
    expect(neverSendList(undefined)).toEqual([]);
    expect(neverSendList("not json")).toEqual([]);
  });
});

describe("neverSendEntry", () => {
  it("takes an address as a sender and a name with a dot as a domain", () => {
    expect(neverSendEntry(" Dr.Keller@Clinic.example ")).toEqual({ kind: "sender", value: "dr.keller@clinic.example" });
    expect(neverSendEntry("@mybank.example")).toEqual({ kind: "domain", value: "mybank.example" });
    expect(neverSendEntry("mybank.example")).toEqual({ kind: "domain", value: "mybank.example" });
  });
  it("refuses what is neither", () => {
    expect(neverSendEntry("")).toBeNull();
    expect(neverSendEntry("my bank")).toBeNull();
    expect(neverSendEntry("mybank")).toBeNull();
    expect(neverSendEntry("a@b")).toBeNull();
  });
});

describe("quotedTail", () => {
  it("is the quoted message with the line that introduces it", () => {
    const quote = "<p>On 4 Dec 2026, 10:53, Mona Kane wrote:</p><blockquote><p>Hi team,</p></blockquote>";
    expect(quotedTail(`<p>Hi Mona,</p><p>Looks good.</p>${quote}`)).toBe(quote);
    expect(quotedTail(`<p></p>${quote}`)).toBe(quote);
  });
  it("is the quote alone without such a line, and nothing without a quote", () => {
    expect(quotedTail("<p>See below.</p><blockquote><p>Old text</p></blockquote>")).toBe("<blockquote><p>Old text</p></blockquote>");
    expect(quotedTail("<p>Hello</p>")).toBe("");
  });
  it("is a forwarded message from its first line, even when it quotes something itself", () => {
    const forwarded = `<p>${FORWARD_MARK}<br>From: Mona</p><p>Hi team,</p><blockquote><p>Older</p></blockquote>`;
    expect(quotedTail(`<p>FYI, see below.</p>${forwarded}`)).toBe(forwarded);
    expect(quotedTail(`<p></p>${forwarded}`)).toBe(forwarded);
  });
});

describe("answerHtml", () => {
  it("makes paragraphs and keeps a model's text as text", () => {
    expect(answerHtml("Hi Mona,\n\nLooks good.\nOne change: <b>18:00</b> & later.\n\n\nKaty")).toBe("<p>Hi Mona,</p><p>Looks good.<br>One change: &lt;b&gt;18:00&lt;/b&gt; &amp; later.</p><p>Katy</p>");
  });
});

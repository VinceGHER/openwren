import { describe, expect, it } from "vitest";
import { aiOn, answerHtml, neverSendEntry, neverSendList } from "./ai";

describe("aiOn", () => {
  it("is off until it is switched on and a server and a model are entered", () => {
    expect(aiOn({}, "summaries")).toBe(false);
    expect(aiOn({ ai_consent: "yes", ai_server: "https://api.example.com/v1" }, "summaries")).toBe(false);
    expect(aiOn({ ai_server: "https://api.example.com/v1", ai_model: "small" }, "summaries")).toBe(false);
    expect(aiOn({ ai_consent: "yes", ai_server: "https://api.example.com/v1", ai_model: "small" }, "summaries")).toBe(true);
  });
  it("follows the switch of each feature", () => {
    const settings = { ai_consent: "yes", ai_server: "https://api.example.com/v1", ai_model: "small", ai_write: "off" };
    expect(aiOn(settings, "write")).toBe(false);
    expect(aiOn(settings, "ask")).toBe(true);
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

describe("answerHtml", () => {
  it("makes paragraphs and keeps a model's text as text", () => {
    expect(answerHtml("Hi Mona,\n\nLooks good.\nOne change: <b>18:00</b> & later.\n\n\nKaty")).toBe("<p>Hi Mona,</p><p>Looks good.<br>One change: &lt;b&gt;18:00&lt;/b&gt; &amp; later.</p><p>Katy</p>");
  });
});

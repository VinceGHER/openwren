import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "../store";
import type { Account, Progress } from "../types";
import { checkMail } from "./checkMail";

const syncNow = vi.fn(async () => true);
const tell = (accountId: number, phase: Progress["phase"], message = "") =>
  useStore.setState((s) => ({ progress: { ...s.progress, [accountId]: { accountId, phase, done: 0, total: 0, message } } }));

/** Start a check and note its result, "running" until there is one. */
function start() {
  const check = { result: "running" as string | null };
  void checkMail().then((r) => (check.result = r));
  return check;
}
const pass = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  syncNow.mockReset().mockResolvedValue(true);
  useStore.setState({ accounts: [{ id: 1 }, { id: 2 }] as Account[], progress: {}, syncNow });
});
afterEach(() => void vi.useRealTimers());

describe("checking for new mail", () => {
  it("lasts until every account has looked, not until all text is downloaded", async () => {
    const check = start();
    tell(1, "folders");
    tell(2, "folders");
    tell(1, "checked");
    await pass();
    expect(check.result).toBe("running");
    tell(2, "headers");
    tell(2, "checked");
    await pass();
    expect(check.result).toBeNull();
  });

  it("goes on while the newest text is downloaded before the other folders, and tells of their failure", async () => {
    const check = start();
    tell(1, "folders");
    tell(1, "checked");
    tell(2, "folders");
    tell(2, "bodies");
    await pass();
    expect(check.result).toBe("running");
    tell(2, "error", "Connection lost");
    await pass();
    expect(check.result).toBe("Connection lost");
  });

  it("waits for the look after text that was still being downloaded", async () => {
    tell(1, "bodies");
    tell(2, "idle");
    const check = start();
    tell(2, "folders");
    tell(2, "checked");
    tell(1, "bodies");
    tell(1, "checked");
    await pass();
    expect(check.result).toBe("running");
    tell(1, "folders");
    tell(1, "checked");
    await pass();
    expect(check.result).toBeNull();
  });

  it("ends with the reason when an account fails", async () => {
    const check = start();
    tell(1, "folders");
    tell(1, "checked");
    tell(2, "error", "No connection");
    await pass();
    expect(check.result).toBe("No connection");
  });

  it("ends when the check cannot start, and when nothing is heard", async () => {
    syncNow.mockResolvedValueOnce(false);
    const refused = start();
    await pass();
    expect(refused.result).toBeNull();
    const silent = start();
    await pass(59_000);
    expect(silent.result).toBe("running");
    await pass(2_000);
    expect(silent.result).toBeNull();
  });

  it("joins a check already under way", async () => {
    tell(1, "folders");
    tell(2, "headers");
    const check = start();
    tell(1, "checked");
    tell(2, "checked");
    await pass();
    expect(check.result).toBeNull();
    expect(syncNow).not.toHaveBeenCalled();
  });
});

import { useStore } from "../store";
import type { Progress } from "../types";

/** Long enough to be seen, when the check itself takes no time. */
const SHOWN_MS = 600;
/** An account that reports nothing at all for this long is not waited for. */
const SILENT_MS = 60_000;

/** Looking for new mail, as opposed to downloading the text of mail already listed. */
const looking = (p: Progress | undefined) => p?.phase === "folders" || p?.phase === "headers";

/**
 * Check every account for new mail, as the "Check for new mail" button does, and wait until
 * each has looked or failed. The engine only reports progress, so that is what is watched.
 * Returns what went wrong, or null.
 */
export async function checkMail(): Promise<string | null> {
  const { accounts, progress: before, syncNow } = useStore.getState();
  const least = new Promise((done) => setTimeout(done, SHOWN_MS));
  const waiting = new Set(accounts.map((a) => a.id));
  // A check under way counts for its account.
  const started = new Set([...waiting].filter((id) => looking(before[id])));
  let failed: string | null = null;
  let unsubscribe = () => {};
  let silent: ReturnType<typeof setTimeout> | undefined;
  const finished = new Promise<void>((done) => {
    const wait = () => {
      clearTimeout(silent);
      silent = setTimeout(done, SILENT_MS);
    };
    wait();
    unsubscribe = useStore.subscribe(({ progress }, { progress: last }) => {
      if (progress === last) return;
      wait();
      for (const id of waiting) {
        const p = progress[id];
        if (p === before[id]) continue;
        if (looking(p)) started.add(id);
        // What is left of an earlier check does not count. Text is also downloaded halfway, after the inbox.
        else if (p.phase === "error" || (p.phase === "checked" && started.has(id))) {
          waiting.delete(id);
          if (p.phase === "error") failed = p.message;
        }
      }
      if (waiting.size === 0) done();
    });
  });
  if (started.size === waiting.size || (await syncNow())) await finished;
  clearTimeout(silent);
  unsubscribe();
  await least;
  return failed;
}

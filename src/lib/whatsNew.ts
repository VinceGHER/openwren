import changelog from "../../CHANGELOG.md?raw";

/** What one version changed, as written in CHANGELOG.md. */
export interface Release {
  version: string;
  changes: string[];
}

/**
 * One change worth showing instead of listing: a short film of it, a few sentences, and a
 * button that takes the user to it. The version is the one it came with.
 */
export interface Highlight {
  version: string;
  title: string;
  /** Read in about 15 seconds: around 40 words. */
  text: string;
  /** A silent film of the feature, 10 seconds at most, that plays in a loop. */
  film: string;
  /** What the film shows, for someone who cannot see it. */
  filmSays: string;
  /** Where the button leads. "ai-welcome": the welcome screen that offers OpenWren AI. */
  action: "ai-welcome";
  button: string;
}

/** What to tell the user after an update: the version now running and what is new in it. */
export interface WhatsNew {
  version: string;
  changes: string[];
  /** Shown in place of the list when one of the versions passed has one. */
  highlight?: Highlight;
}

/** The newest highlight among the versions after `seen`, up to `current`. As for the list, a missing `seen` means the running version only. */
export function highlightFor(current: string, seen: string | null, all: Highlight[]): Highlight | undefined {
  return all
    .filter((h) => compare(h.version, current) <= 0 && (seen === null ? h.version === current : compare(h.version, seen) > 0))
    .sort((a, b) => compare(b.version, a.version))[0];
}

/** Read the "## 1.2.3" sections of the changelog and their "- " lines, in the order written. */
export function releases(text: string): Release[] {
  const found: Release[] = [];
  for (const line of text.split("\n")) {
    const heading = /^## (\d+\.\d+\.\d+)\s*$/.exec(line);
    if (heading) found.push({ version: heading[1], changes: [] });
    else if (line.startsWith("- ") && found.length > 0) found[found.length - 1].changes.push(line.slice(2).trim());
  }
  return found;
}

/** Compares "1.2.3" versions: negative when `a` is older than `b`. */
function compare(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/**
 * What changed between the version the user last saw and the one running now, newest first.
 * `seen` is null when no version was recorded: a new installation has nothing to announce,
 * and one from before this notice existed is told about the running version only.
 */
export function whatsNew(current: string, seen: string | null, firstStart: boolean, log: Release[] = releases(changelog)): WhatsNew | null {
  if (seen === current || (seen === null && firstStart)) return null;
  const changes = log
    .filter((r) => compare(r.version, current) <= 0 && (seen === null ? r.version === current : compare(r.version, seen) > 0))
    .flatMap((r) => r.changes);
  return changes.length > 0 ? { version: current, changes } : null;
}

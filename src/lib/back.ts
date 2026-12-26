import { useEffect, useRef } from "react";

/** What Android's Back gesture closes, in the order it was opened. */
const open: (() => void)[] = [];

/** While `active`, the Back gesture runs `close` before anything opened earlier. */
export function useBack(active: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active) return;
    const entry = () => latest.current();
    open.push(entry);
    return () => void open.splice(open.indexOf(entry), 1);
  }, [active]);
}

/** Close what was opened last. False when nothing is open. */
export function goBack(): boolean {
  const last = open[open.length - 1];
  last?.();
  return last !== undefined;
}

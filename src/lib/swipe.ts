import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/** How far a finger travels before a movement counts as a swipe rather than a scroll or a tap. */
const START = 12;
/** The part of the row's width a swipe must cross to act when the finger lifts. */
const ACT = 0.3;

export type Swipe = "left" | "right";

/**
 * Swiping a list row sideways. `allowed` says which ways do something; the row follows the
 * finger, and past a third of its width letting go runs `onSwipe`. Scrolling up and down stays
 * the browser's (the row needs `touch-action: pan-y`).
 */
export function useSwipe(row: RefObject<HTMLElement | null>, enabled: boolean, allowed: (way: Swipe) => boolean, onSwipe: (way: Swipe) => void) {
  const latest = useRef({ allowed, onSwipe });
  latest.current = { allowed, onSwipe };
  useEffect(() => {
    const el = row.current;
    if (!enabled || !el) return;
    let from: { x: number; y: number; id: number } | null = null;
    let moved = 0;
    let swiping = false;
    const place = (x: number, animate: boolean) => {
      moved = x;
      el.style.transition = animate ? "transform 160ms ease-out" : "";
      el.style.transform = x ? `translateX(${x}px)` : "";
      el.parentElement?.setAttribute("data-swipe", x > 0 ? "right" : x < 0 ? "left" : "");
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      from = { x: e.clientX, y: e.clientY, id: e.pointerId };
      swiping = false;
    };
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const dx = e.clientX - from.x;
      if (!swiping) {
        if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(e.clientY - from.y) * 1.5) return;
        swiping = true;
        el.setPointerCapture(e.pointerId);
      }
      place(latest.current.allowed(dx > 0 ? "right" : "left") ? dx : 0, false);
    };
    const end = (act: boolean) => {
      from = null;
      if (!swiping) return;
      const far = moved;
      place(0, true);
      if (act && Math.abs(far) > el.clientWidth * ACT) latest.current.onSwipe(far > 0 ? "right" : "left");
    };
    const up = () => end(true);
    const cancel = () => end(false);
    // The tap that ends a swipe must not open the message.
    const click = (e: MouseEvent) => {
      if (!swiping) return;
      swiping = false;
      e.stopPropagation();
      e.preventDefault();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("click", click, true);
    };
  }, [row, enabled]);
}

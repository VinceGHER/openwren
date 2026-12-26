import { useSyncExternalStore } from "react";

/** True on Android, where fingers do what the mouse and keyboard do on a computer. */
export const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/** Whether OpenWren AI plans can be bought from here. A phone only signs in to an account: plans are bought on the website, because Google Play restricts paying outside it. */
export const SELLS_PLANS = !isAndroid;

/** What to call the device OpenWren runs on: "this computer" or "this phone". */
export const DEVICE = isAndroid ? "phone" : "computer";

/** Same width as Tailwind's `max-sm` and the stylesheet's `phone:`. */
const NARROW = "(width < 40rem)";

/** True on Android while the screen has room for one pane only: a phone held upright, not a tablet. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => isAndroid && window.matchMedia(NARROW).matches,
  );
}

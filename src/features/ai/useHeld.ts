import { useEffect, useState } from "react";
import { backend } from "../../backend";

/**
 * Why a message may not go to a model, asked of the engine when the message opens: null when
 * it may, undefined while that is not known yet. The check is made on this computer and sends nothing.
 */
export function useHeld(messageId: number, warned: boolean, on: boolean, allowed = false): string | null | undefined {
  const [held, setHeld] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let current = true;
    setHeld(undefined);
    void backend
      .aiPreview({ kind: "summary", messageId, warned, allowed })
      .then((preview) => current && setHeld(preview.held))
      .catch(() => current && setHeld(null));
    return () => {
      current = false;
    };
  }, [messageId, warned, on, allowed]);
  return on ? held : null;
}

import { useEffect, useState } from "react";
import type * as Y from "yjs";

/**
 * The shared Run lock lives in the room's Yjs "execution" map as the start
 * timestamp. Liveblocks never clears it when the runner's tab closes, so a
 * lock older than RUN_LOCK_TTL_MS counts as free.
 */
export const RUN_LOCK_KEY = "isRunning";
export const RUN_LOCK_TTL_MS = 60_000;

export function runLockRemainingMs(value: unknown, now = Date.now()): number {
  return typeof value === "number" ? Math.max(0, value + RUN_LOCK_TTL_MS - now) : 0;
}

export function isRunLockHeld(yExec: Y.Map<unknown>): boolean {
  return runLockRemainingMs(yExec.get(RUN_LOCK_KEY)) > 0;
}

/** Live view of the lock that also flips to free when a stale lock expires. */
export function useRunLockHeld(yExec: Y.Map<unknown> | null): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!yExec) return;
    let timer: number | undefined;
    const sync = () => {
      window.clearTimeout(timer);
      const remaining = runLockRemainingMs(yExec.get(RUN_LOCK_KEY));
      setHeld(remaining > 0);
      if (remaining > 0) timer = window.setTimeout(sync, remaining + 50);
    };
    sync();
    yExec.observe(sync);
    return () => {
      yExec.unobserve(sync);
      window.clearTimeout(timer);
    };
  }, [yExec]);

  return yExec ? held : false;
}

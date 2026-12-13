import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { RUN_LOCK_KEY, RUN_LOCK_TTL_MS, isRunLockHeld, runLockRemainingMs } from "./runLock";

describe("run lock", () => {
  it("is held only while the start timestamp is fresh", () => {
    const now = 1_000_000;
    expect(runLockRemainingMs(now - 1_000, now)).toBe(RUN_LOCK_TTL_MS - 1_000);
    expect(runLockRemainingMs(now - RUN_LOCK_TTL_MS, now)).toBe(0);
  });

  it("treats a legacy boolean lock and a released lock as free", () => {
    expect(runLockRemainingMs(true)).toBe(0);
    expect(runLockRemainingMs(false)).toBe(0);
    expect(runLockRemainingMs(undefined)).toBe(0);
  });

  it("reads the lock from the shared execution map", () => {
    const yExec = new Y.Doc().getMap("execution");
    expect(isRunLockHeld(yExec)).toBe(false);
    yExec.set(RUN_LOCK_KEY, Date.now());
    expect(isRunLockHeld(yExec)).toBe(true);
    yExec.set(RUN_LOCK_KEY, Date.now() - RUN_LOCK_TTL_MS - 1);
    expect(isRunLockHeld(yExec)).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import { scheduleWander, stopIdleActivity } from "../idle";
import type { WorkerCtx } from "../types";

vi.mock("phaser", () => ({ Math: { Between: (low: number) => low } }));

function character(status: WorkerCtx["_status"]) {
  const ctx = {
    _status: status,
    canWander: status === "idle",
    onArrival: vi.fn(),
    interactionLocked: true,
    wanderTimer: null,
    activityTimer: null,
    hideEmote: vi.fn(),
    bubble: { hide: vi.fn() },
    scene: { time: { delayedCall: vi.fn(() => ({ destroy: vi.fn() })) } },
  };
  return ctx as typeof ctx & WorkerCtx;
}

describe("Free time of a character", () => {
  it("does not end a walk that belongs to its work when the first stroll is due", () => {
    const ctx = character("working");
    const arrival = ctx.onArrival;
    scheduleWander(ctx);
    expect(ctx.onArrival).toBe(arrival);
    expect(ctx.interactionLocked).toBe(true);
    expect(ctx.bubble.hide).not.toHaveBeenCalled();
    expect(ctx.scene.time.delayedCall).not.toHaveBeenCalled();
  });

  it("plans a stroll for a free character and ends what it did before", () => {
    const ctx = character("idle");
    scheduleWander(ctx);
    expect(ctx.onArrival).toBeNull();
    expect(ctx.scene.time.delayedCall).toHaveBeenCalledTimes(1);
    stopIdleActivity(ctx);
    expect(ctx.wanderTimer).toBeNull();
  });
});

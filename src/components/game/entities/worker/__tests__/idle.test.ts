import { afterEach, describe, expect, it, vi } from "vitest";
import type { Place } from "../../../config/house";
import { Places } from "../../../systems/Places";
import { beginOutside, resetWanderClock, scheduleWander, stopIdleActivity } from "../idle";
import type { WorkerCtx } from "../types";

vi.mock("phaser", () => ({
  Math: { Between: (low: number) => low },
  Utils: { Array: { GetRandom: (list: unknown[]) => list[0] } },
}));

function character(status: WorkerCtx["_status"], places: Places | null = null) {
  const timers: Array<{ then: () => void; destroy: () => void }> = [];
  const ctx = {
    _status: status,
    canWander: status === "idle",
    onArrival: vi.fn() as WorkerCtx["onArrival"],
    isWandering: false,
    wanderTimer: null,
    activityTimer: null,
    places,
    habits: { roam: 1, stops: 1 },
    spriteKey: "kanika",
    facing: "down",
    moveTarget: null,
    workAnim: null as string | null,
    showEmote: vi.fn(),
    hideEmote: vi.fn(),
    navigateTo: vi.fn(),
    navigateHome: vi.fn(),
    bubble: { hide: vi.fn() },
    sprite: { setPosition: vi.fn(), body: { reset: vi.fn() }, anims: { play: vi.fn() } },
    scene: {
      time: {
        now: 0,
        delayedCall: vi.fn((_ms: number, then: () => void) => {
          const timer = { then, destroy: () => void timers.splice(timers.indexOf(timer), 1) };
          timers.push(timer);
          return timer;
        }),
      },
    },
    /** The next thing that was planned happens now. */
    next: () => timers.shift()!.then(),
  };
  return ctx as typeof ctx & WorkerCtx;
}
/** The character has walked to where it wanted to go. */
const arrive = (ctx: WorkerCtx) => {
  const then = ctx.onArrival;
  ctx.onArrival = null;
  then?.();
};

const chair: Place = { room: "cafe", x: 500, y: 400, facing: "right", move: "sit", seated: true };

afterEach(() => {
  vi.restoreAllMocks();
  resetWanderClock();
});

describe("Free time of a character", () => {
  it("does not end a walk that belongs to its work when the first stroll is due", () => {
    const ctx = character("working");
    const arrival = ctx.onArrival;
    scheduleWander(ctx);
    expect(ctx.onArrival).toBe(arrival);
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

  it("walks to the coffee shop, sits down there and goes home again", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const places = new Places([chair]);
    const ctx = character("idle", places);
    scheduleWander(ctx);
    ctx.next();
    // The feet are lower than the middle of the picture on the chair.
    expect(ctx.navigateTo).toHaveBeenCalledWith(500, expect.closeTo(433.6));
    expect(ctx.isWandering).toBe(true);

    arrive(ctx);
    expect(ctx.sprite.setPosition).toHaveBeenCalledWith(500, 400);
    expect(ctx.sprite.anims.play).toHaveBeenCalledWith("kanika:sit-right", true);
    expect(ctx.showEmote).toHaveBeenCalledWith("emote:heart");
    expect(places.take({})).toBeNull();

    ctx.next();
    expect(ctx.navigateHome).toHaveBeenCalledTimes(1);
    expect(places.take({})).not.toBeNull();
    arrive(ctx);
    expect(ctx.isWandering).toBe(false);
    expect(ctx.wanderTimer).not.toBeNull();
  });

  it("gives the chair back at once when work begins", () => {
    const places = new Places([chair]);
    const ctx = character("idle", places);
    expect(beginOutside(ctx)).toBe(true);
    expect(ctx.workAnim).toBe("kanika:sit-right");
    stopIdleActivity(ctx);
    expect(ctx.workAnim).toBeNull();
    expect(places.take({})).not.toBeNull();
  });

  it("waits in the cabin while somebody is there, and does not wait for somebody who has left", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const places = new Places([]);
    const host = Object.assign(character("idle", places), { status: "idle", away: false, isAtHomePose: () => !host.away });
    const guest = character("idle", places);
    places.addCabin(host, [{ room: "design", x: 10, y: 20, facing: "up" }]);
    scheduleWander(guest);
    guest.next();
    expect(guest.navigateTo).toHaveBeenCalledWith(10, 20);

    expect(beginOutside(host)).toBe(false);
    resetWanderClock();
    scheduleWander(host);
    host.next();
    expect(host.navigateTo).not.toHaveBeenCalled();
    expect(host.showEmote).toHaveBeenCalled();

    host.away = true;
    arrive(guest);
    expect(guest.showEmote).toHaveBeenLastCalledWith("emote:confused");
  });
});

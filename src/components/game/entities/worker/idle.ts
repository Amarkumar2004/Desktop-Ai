import * as Phaser from "phaser";
import {
  WANDER_MIN_DELAY,
  WANDER_MAX_DELAY,
  WANDER_STAGGER_MS,
  PLACE_STAY_MIN,
  PLACE_STAY_MAX,
  STAGGER_EXTRA_MIN,
  STAGGER_EXTRA_MAX,
  SEAT_ACTIVITIES,
} from "@/lib/constants";
import { isIn, type FreePlace } from "../../systems/Places";
import { playPose, takeSeat } from "./duty";
import { feetOf, poseOf } from "./movement";
import type { WorkerCtx } from "./types";

const wanderClock = { lastStartedAt: -Infinity };

export function resetWanderClock() {
  wanderClock.lastStartedAt = -Infinity;
}

/** What goes through somebody's head in each room. */
const MOODS: Record<string, string[]> = {
  cafe: ["emote:heart", "emote:music", "emote:star", "emote:dots"],
  library: ["emote:thinking", "emote:device"],
  lab: ["emote:wrench", "emote:thinking"],
  office: ["emote:thinking", "emote:dots"],
  corridor: ["emote:device", "emote:music", "emote:dots"],
  cabin: ["emote:dots", "emote:dots", "emote:thinking", "emote:heart"],
};
const MOOD_CHANCE = 0.7;
/** Somebody who finds a cabin empty does not wait. */
const MISSED_MS = 1_800;

export function stopIdleActivity(ctx: WorkerCtx) {
  if (ctx.wanderTimer) {
    ctx.wanderTimer.destroy();
    ctx.wanderTimer = null;
  }
  if (ctx.activityTimer) {
    ctx.activityTimer.destroy();
    ctx.activityTimer = null;
  }
  ctx.onArrival = null;
  ctx.isWandering = false;
  ctx.workAnim = null;
  ctx.places?.leave(ctx);
  ctx.hideEmote();
  ctx.bubble.hide();
}

export function scheduleWander(ctx: WorkerCtx) {
  // The timer of a new character may end when it already walks to its work.
  if (!ctx.canWander || ctx._status !== "idle") return;
  stopIdleActivity(ctx);

  const delay = Phaser.Math.Between(WANDER_MIN_DELAY, WANDER_MAX_DELAY);
  if (ctx.wanderTimer) ctx.wanderTimer.destroy();
  ctx.wanderTimer = ctx.scene.time.delayedCall(delay, () => {
    tryStartWander(ctx);
  });
}

function tryStartWander(ctx: WorkerCtx) {
  if (!ctx.canWander || ctx._status !== "idle") return;

  const now = ctx.scene.time.now;
  const sinceLast = now - wanderClock.lastStartedAt;
  if (sinceLast < WANDER_STAGGER_MS) {
    const extraDelay =
      WANDER_STAGGER_MS - sinceLast + Phaser.Math.Between(STAGGER_EXTRA_MIN, STAGGER_EXTRA_MAX);
    if (ctx.wanderTimer) ctx.wanderTimer.destroy();
    ctx.wanderTimer = ctx.scene.time.delayedCall(extraDelay, () => {
      tryStartWander(ctx);
    });
    return;
  }

  wanderClock.lastStartedAt = now;
  startWander(ctx);
}

function startWander(ctx: WorkerCtx) {
  if (ctx.places && !ctx.places.isVisited(ctx) && Math.random() < ctx.habits.roam) {
    goOut(ctx, Phaser.Math.Between(1, ctx.habits.stops));
  } else {
    seatActivity(ctx);
  }
}

/** A stroll through the house: a few places one after the other, and then back to the own desk. */
function goOut(ctx: WorkerCtx, stops: number) {
  const place = ctx.places?.take(ctx);
  ctx.hideEmote();
  ctx.workAnim = null;
  if (!place) {
    goBack(ctx);
    return;
  }
  ctx.isWandering = true;
  ctx.arrivalFacing = place.facing;
  ctx.onArrival = () => stay(ctx, place, stops - 1);
  const feet = place.seated ? feetOf(place) : place;
  ctx.navigateTo(feet.x, feet.y);
}

function stay(ctx: WorkerCtx, place: FreePlace, stopsLeft: number) {
  if (ctx._status !== "idle" || !ctx.canWander) return;
  if (place.seated) takeSeat(ctx, place);
  ctx.facing = place.facing;
  ctx.workAnim = place.move ? `${ctx.spriteKey}:${place.move}-${place.facing}` : null;
  playPose(ctx);

  const missed = !isIn(place);
  const moods = MOODS[place.host ? "cabin" : place.room];
  if (missed) ctx.showEmote("emote:confused");
  else if (moods && Math.random() < MOOD_CHANCE) ctx.showEmote(Phaser.Utils.Array.GetRandom(moods));

  ctx.activityTimer?.destroy();
  const time = missed ? MISSED_MS : Phaser.Math.Between(PLACE_STAY_MIN, PLACE_STAY_MAX);
  ctx.activityTimer = ctx.scene.time.delayedCall(time, () => {
    ctx.activityTimer = null;
    if (ctx._status !== "idle" || !ctx.canWander) return;
    if (stopsLeft > 0) goOut(ctx, stopsLeft);
    else goBack(ctx);
  });
}

function goBack(ctx: WorkerCtx) {
  ctx.places?.leave(ctx);
  ctx.hideEmote();
  ctx.workAnim = null;
  ctx.onArrival = () => {
    ctx.isWandering = false;
    scheduleWander(ctx);
  };
  ctx.navigateHome();
}

/** Not everybody sits at the own desk when the town opens. Some are in the coffee shop already. */
export function beginOutside(ctx: WorkerCtx): boolean {
  if (ctx.places?.isVisited(ctx)) return false;
  const place = ctx.places?.take(ctx);
  if (!place) return false;
  ctx.isWandering = true;
  takeSeat(ctx, place.seated ? place : poseOf(place));
  stay(ctx, place, 0);
  return true;
}

function seatActivity(ctx: WorkerCtx) {
  const def = Phaser.Utils.Array.GetRandom(SEAT_ACTIVITIES) as (typeof SEAT_ACTIVITIES)[number];
  const duration = Phaser.Math.Between(def.minDuration, def.maxDuration);

  ctx.showEmote(def.emote);

  if (ctx.activityTimer) {
    ctx.activityTimer.destroy();
    ctx.activityTimer = null;
  }
  ctx.activityTimer = ctx.scene.time.delayedCall(duration, () => {
    if (ctx._status !== "idle" || !ctx.canWander) return;
    ctx.hideEmote();
    scheduleWander(ctx);
    ctx.activityTimer = null;
  });
}

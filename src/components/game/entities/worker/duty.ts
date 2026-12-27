/** Work for the agent team: going to a workplace, working there and calling on a colleague. */
import type * as Phaser from "phaser";
import type { Point, WorkSpot } from "../../config/workplaces";
import { feetOf, isAtHomePose } from "./movement";
import type { WorkerCtx } from "./types";

/** Shows what the character does where it stands. */
export function playPose(ctx: WorkerCtx) {
  if (ctx.paused || ctx.moveTarget) return;
  ctx.sprite.anims.play(ctx.workAnim ?? `${ctx.spriteKey}:idle-${ctx.facing}`, true);
}

function beginDuty(ctx: WorkerCtx) {
  ctx.onDuty = true;
  ctx.hurry = true;
  ctx.workAnim = null;
  // Ends what the character did on its own and keeps it from wandering off.
  ctx.setStatus("working");
}

function takeSeat(ctx: WorkerCtx, { x, y }: Point) {
  ctx.sprite.setPosition(x, y);
  (ctx.sprite.body as Phaser.Physics.Arcade.Body).reset(x, y);
}

/** Walks to a place, or to the own desk without one, and works or waits there. */
export function goToWork(
  ctx: WorkerCtx,
  spot: WorkSpot | null,
  working: boolean,
  onThere?: () => void,
) {
  beginDuty(ctx);
  const start = () => {
    if (spot?.seated) takeSeat(ctx, spot);
    ctx.facing = spot?.facing ?? ctx.initialFacing;
    if (working) ctx.workAnim = `${ctx.spriteKey}:${spot?.move ?? "type"}-${ctx.facing}`;
    playPose(ctx);
    onThere?.();
  };
  if (!spot && !ctx.moveTarget && isAtHomePose(ctx)) {
    start();
    return;
  }
  ctx.onArrival = start;
  if (!spot) {
    ctx.navigateHome();
    return;
  }
  ctx.arrivalFacing = spot.facing;
  const feet = spot.seated ? feetOf(spot) : spot;
  ctx.navigateTo(feet.x, feet.y);
}

/** Walks over to a colleague and turns to them. */
export function callOn(ctx: WorkerCtx, point: Point, colleague: Point, onThere: () => void) {
  beginDuty(ctx);
  ctx.arrivalFacing = null;
  ctx.onArrival = onThere;
  ctx.navigateTo(point.x, point.y, colleague);
}

/** The work is over. The character walks home and is free again. */
export function endDuty(ctx: WorkerCtx) {
  ctx.onDuty = false;
  ctx.hurry = false;
  ctx.workAnim = null;
  ctx.stopIdleActivity();
  if (!ctx.moveTarget && isAtHomePose(ctx)) {
    playPose(ctx);
    ctx.setStatus("idle");
    return;
  }
  ctx.onArrival = () => ctx.setStatus("idle");
  ctx.navigateHome();
}

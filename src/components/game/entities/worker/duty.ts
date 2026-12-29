/** Work for the agent team: going to a workplace, working there and calling on a colleague. */
import type * as Phaser from "phaser";
import type { Point, Stand, WorkSpot } from "../../config/house";
import { isAtHomePose } from "./movement";
import type { WorkerCtx } from "./types";

/** Shows what the character does where it stands. */
export function playPose(ctx: WorkerCtx) {
  if (ctx.moveTarget) return;
  ctx.sprite.anims.play(ctx.workAnim ?? `${ctx.spriteKey}:idle-${ctx.facing}`, true);
}

function beginDuty(ctx: WorkerCtx) {
  ctx.onDuty = true;
  ctx.hurry = true;
  ctx.workAnim = null;
  // Ends what the character did on its own and keeps it from wandering off.
  ctx.setStatus("working");
}

/** Puts the character exactly there, for example on a chair. */
export function takeSeat(ctx: WorkerCtx, { x, y }: Point) {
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
  ctx.navigateTo(spot.x, spot.y);
}

/** Walks over to a colleague and turns to them. */
export function callOn(ctx: WorkerCtx, stand: Stand, onThere: () => void) {
  beginDuty(ctx);
  ctx.arrivalFacing = stand.facing;
  ctx.onArrival = onThere;
  ctx.navigateTo(stand.x, stand.y);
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

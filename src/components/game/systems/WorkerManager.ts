import * as Phaser from "phaser";
import { Worker, type POI } from "../entities/Worker";
import type { Direction } from "../config/animations";
import type { Pathfinder } from "../utils/Pathfinder";
import type { SeatDef } from "../utils/MapHelpers";
import { gameEvents } from "@/lib/events";
import type { SeatState } from "@/types/game";

export class WorkerManager {
  private scene: Phaser.Scene;
  private pois: POI[];
  private pathfinder: Pathfinder;

  workers: Worker[] = [];
  runWorkerMap = new Map<string, Worker>();
  seatDefs: SeatDef[] = [];
  private runtimeWorkers = new WeakSet<Worker>();

  constructor(scene: Phaser.Scene, seatDefs: SeatDef[], pois: POI[], pathfinder: Pathfinder) {
    this.scene = scene;
    this.seatDefs = seatDefs;
    this.pois = pois;
    this.pathfinder = pathfinder;
  }

  spawnWorker(seatDef: SeatDef, seat: SeatState): Worker | null {
    if (!seat.spriteKey) return null;
    const initialFacing: Direction = seatDef.facing;
    const worker = new Worker(
      this.scene,
      seatDef.x,
      seatDef.y,
      seat.spriteKey,
      seatDef.seatId,
      seat.label,
      initialFacing,
    );
    worker.setPOIs(this.pois);
    worker.setPathfinder(this.pathfinder);
    worker.sprite.setCollideWorldBounds(true);
    this.makeClickable(worker);
    return worker;
  }

  /** A click on a character shows its task. Dragging the map across it does not. */
  private makeClickable(worker: Worker) {
    let pressed = false;
    worker.sprite.setInteractive({ useHandCursor: true });
    worker.sprite.on("pointerdown", () => {
      pressed = true;
    });
    worker.sprite.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (pressed && pointer.getDistance() < 8) gameEvents.emit("seat-clicked", worker.seatId);
      pressed = false;
    });
    worker.sprite.on("pointerout", () => {
      pressed = false;
    });
  }

  syncWorkers(seats: SeatState[], clearNearest: (worker: Worker) => void) {
    const nextBySeatId = new Map(
      seats.filter((seat) => seat.assigned && seat.spriteKey).map((seat) => [seat.seatId, seat]),
    );
    const existingBySeatId = new Map(this.workers.map((worker) => [worker.seatId, worker]));
    const nextWorkers: Worker[] = [];

    for (const seatDef of this.seatDefs) {
      const seat = nextBySeatId.get(seatDef.seatId);
      const existing = existingBySeatId.get(seatDef.seatId);

      if (!seat) {
        if (existing) {
          this.cleanupWorkerRunIds(existing);
          clearNearest(existing);
          existing.destroy();
          existingBySeatId.delete(seatDef.seatId);
        }
        continue;
      }

      const needsRecreate =
        !existing || existing.spriteKey !== seat.spriteKey || existing.label !== seat.label;

      if (needsRecreate) {
        if (existing) {
          this.cleanupWorkerRunIds(existing);
          clearNearest(existing);
          existing.destroy();
          existingBySeatId.delete(seatDef.seatId);
        }
        const created = this.spawnWorker(seatDef, seat);
        if (created) {
          this.syncRuntimeStatus(created, seat);
          nextWorkers.push(created);
        }
        continue;
      }

      this.syncRuntimeStatus(existing, seat);
      nextWorkers.push(existing);
      existingBySeatId.delete(seatDef.seatId);
    }

    for (const stale of existingBySeatId.values()) {
      this.cleanupWorkerRunIds(stale);
      clearNearest(stale);
      stale.destroy();
    }

    this.workers = nextWorkers;
  }

  private syncRuntimeStatus(worker: Worker, seat: SeatState) {
    // In-scene tasks and the agent team own their animation lifecycle and callbacks.
    if (worker.assignedRunId || worker.onDuty || seat.seatType !== "agent") {
      this.runtimeWorkers.delete(worker);
      return;
    }

    const status = seat.runId && (seat.status === "working" || seat.status === "reviewing")
      ? "working"
      : seat.runId && seat.status === "completed" ? "done"
      : seat.runId && seat.status === "failed" ? "failed"
      : "idle";
    if (status === "idle" && !this.runtimeWorkers.has(worker)) return;
    if (status === "idle") this.runtimeWorkers.delete(worker);
    else this.runtimeWorkers.add(worker);

    if (worker.status === status) return;
    worker.setStatus(status);
    if (status === "working" && worker.isAwayFromDesk()) worker.navigateHome();
  }

  cleanupWorkerRunIds(worker: Worker) {
    if (worker.assignedRunId) this.runWorkerMap.delete(worker.assignedRunId);
    for (const task of worker.taskQueue) {
      this.runWorkerMap.delete(task.runId);
    }
  }

  findBySeatId(seatId?: string): Worker | null {
    if (!seatId) return null;
    return this.workers.find((worker) => worker.seatId === seatId) ?? null;
  }

  findIdle(): Worker | null {
    return this.workers.find((worker) => worker.status === "idle") ?? null;
  }

  updateAll() {
    for (const worker of this.workers) worker.update();
  }

  destroyAll() {
    for (const worker of this.workers) worker.destroy();
    this.workers = [];
    this.runWorkerMap.clear();
  }
}

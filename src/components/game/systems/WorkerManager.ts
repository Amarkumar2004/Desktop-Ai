import * as Phaser from "phaser";
import { Worker } from "../entities/Worker";
import type { Direction } from "../config/animations";
import type { Pathfinder } from "../utils/Pathfinder";
import type { SeatDef } from "../utils/MapHelpers";
import { agentOfSeat } from "@/lib/agentTeam/townSeats";
import { TEAM_AGENTS } from "@/lib/agentTeam/types";
import { gameEvents } from "@/lib/events";
import type { SeatState } from "@/types/game";
import type { Places } from "./Places";

export class WorkerManager {
  private scene: Phaser.Scene;
  private places: Places;
  private pathfinder: Pathfinder;

  workers: Worker[] = [];
  runWorkerMap = new Map<string, Worker>();
  seatDefs: SeatDef[] = [];
  private runtimeWorkers = new WeakSet<Worker>();

  constructor(scene: Phaser.Scene, seatDefs: SeatDef[], places: Places, pathfinder: Pathfinder) {
    this.scene = scene;
    this.seatDefs = seatDefs;
    this.places = places;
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
    worker.setPlaces(this.places);
    worker.setPathfinder(this.pathfinder);
    worker.sprite.setCollideWorldBounds(true);
    // Whoever is clicked, the manager takes the task.
    const agent = agentOfSeat(seat);
    const clicked = agent === "SUSI" ? undefined : agent ? `${agent} (${TEAM_AGENTS[agent].role})` : seat.label;
    worker.onClick(() => gameEvents.emit("open-manager", clicked));
    return worker;
  }

  syncWorkers(seats: SeatState[]) {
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

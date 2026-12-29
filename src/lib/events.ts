import type { SeatState } from "@/types/game";
import type { SeatDef } from "@/components/game/utils/MapHelpers";
import type { SpecialistSection } from "@/data/specialists";
import type { AgentRuntimeState, TeamHandoff } from "./agentTeam/types";
import { createLogger } from "./logger";

const log = createLogger("GameEventBus");

export interface GameEventMap {
  /** The house is on the screen and can show somebody. */
  "town-ready": [];
  /** Moves the view to the cabin of a department, or back to the whole house. */
  "show-department": [section: SpecialistSection | null];
  /** Closer or further away. */
  "zoom-town": [direction: 1 | -1];
  /**
   * The user wants to give a task. All tasks go to the manager, who passes the work on.
   * `clicked` is the person on the map who was clicked instead of the manager.
   */
  "open-manager": [clicked?: string];
  "manager-closed": [];
  "seats-discovered": [seats: SeatDef[]];
  /** What the four agents really do now, and the last thing one of them handed to another. */
  "susi-runtime-updated": [agents: AgentRuntimeState[], handoff: TeamHandoff | null];
  "seat-configs-updated": [seats: SeatState[]];
  "task-assigned": [taskId: string, message: string, seatId?: string, sessionKey?: string];
  "task-routed": [taskId: string, seatId: string, actorName: string];
  "task-ready": [taskId: string, message: string, seatId?: string];
  "task-bound": [taskId: string, runId: string];
  "task-staged": [taskId: string, stage: "queued" | "returning", seatId?: string];
  "task-bubble": [runId: string, text: string, ttl: number];
  "task-aborted": [runId: string];
  "task-completed": [runId: string];
  "task-failed": [runId: string];
  "subagent-assigned": [runId: string, parentRunId: string, label: string, seatId?: string];
  "stop-task": [runId: string, seatId: string];
  "new-session-for-seat": [seatId: string];
}

type Listener<T extends unknown[]> = (...args: T) => void;

class GameEventBus {
  private listeners = new Map<string, Set<Listener<unknown[]>>>();

  on<K extends keyof GameEventMap>(event: K, fn: Listener<GameEventMap[K]>): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn as Listener<unknown[]>);
    return () => this.off(event, fn);
  }

  off<K extends keyof GameEventMap>(event: K, fn: Listener<GameEventMap[K]>) {
    this.listeners.get(event)?.delete(fn as Listener<unknown[]>);
  }

  emit<K extends keyof GameEventMap>(event: K, ...args: GameEventMap[K]) {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        fn(...args);
      } catch (err) {
        log.error(`listener error on "${event}":`, err);
      }
    });
  }
}

export const gameEvents = new GameEventBus();

import type * as Phaser from "phaser";
import type { Direction } from "../../config/animations";
import type { ChatBubble } from "../ChatBubble";
import type { Pathfinder, PathPoint } from "../../utils/Pathfinder";
import type { Places } from "../../systems/Places";

export type WorkerStatus = "idle" | "working" | "done" | "failed";

/** What somebody does in a free moment. */
export interface Habits {
  /** How likely somebody gets up instead of staying at the desk, 0 to 1. */
  roam: number;
  /** At how many places somebody stops at most before going back. */
  stops: number;
}

export type QueuedTask = {
  runId: string;
  message: string;
  onReady?: () => void;
};

/**
 * Shared mutable context exposed to movement, task, and idle sub-modules.
 * Implemented by the Worker class itself — no separate object needed.
 */
export interface WorkerCtx {
  readonly scene: Phaser.Scene;
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  readonly bubble: ChatBubble;
  readonly spriteKey: string;
  readonly homeX: number;
  readonly homeY: number;
  readonly initialFacing: Direction;

  // Mutable state accessed by sub-modules
  facing: Direction;
  moveTarget: { x: number; y: number } | null;
  currentPath: PathPoint[];
  pathIndex: number;
  isReturningHome: boolean;
  faceTarget: { x: number; y: number } | null;
  arrivalFacing: Direction | null;
  onArrival: (() => void) | null;
  stuckFrames: number;
  lastX: number;
  lastY: number;
  pathfinder: Pathfinder | null;

  // Idle / wander state
  canWander: boolean;
  isWandering: boolean;
  /** The places in the house. Without them the character stays at its desk. */
  places: Places | null;
  habits: Habits;
  wanderTimer: Phaser.Time.TimerEvent | null;
  activityTimer: Phaser.Time.TimerEvent | null;

  // Work for the agent team
  /** The team directs this character. Wandering and the seat status keep out of its way. */
  onDuty: boolean;
  /** Walks faster than when strolling. */
  hurry: boolean;
  /** What the character does where it is: at its workplace or, for example, on a chair in the coffee shop. */
  workAnim: string | null;

  // Task state
  _status: WorkerStatus;
  assignedRunId: string | null;
  currentTaskMessage: string | null;
  taskQueue: QueuedTask[];
  taskVisualTimer: Phaser.Time.TimerEvent | null;

  // Methods the sub-modules may call on Worker
  showBubble(message: string, ttl?: number): void;
  showEmote(emoteKey: string): void;
  hideEmote(): void;
  setStatus(status: WorkerStatus): void;
  navigateTo(x: number, y: number, facePoi?: { x: number; y: number }): void;
  navigateHome(): void;
  stopIdleActivity(): void;
  scheduleWander(): void;
}

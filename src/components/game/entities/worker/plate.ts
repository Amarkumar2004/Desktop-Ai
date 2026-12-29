/** What the name plate of a character says. */
import type { PlateContent } from "../AgentPlate";
import type { WorkerCtx, WorkerStatus } from "./types";

const STATE: Record<WorkerStatus, PlateContent["state"]> = {
  idle: "free",
  working: "work",
  done: "done",
  failed: "failed",
};

type Shown = Pick<WorkerCtx, "_status" | "assignedRunId" | "currentTaskMessage" | "taskQueue"> & { label: string };

/**
 * A task of the gateway comes first, then what the team says about the character.
 * The status alone does not tell them apart, because work for the team sets it as well.
 */
export function plateOf(ctx: Shown, byTeam: PlateContent | null): PlateContent {
  if (byTeam && !ctx.assignedRunId) return byTeam;
  const queued = ctx.taskQueue.length;
  return {
    name: ctx.label,
    state: STATE[ctx._status],
    text: [ctx.currentTaskMessage, queued ? `${queued} more waiting` : ""].filter(Boolean).join(" | "),
  };
}

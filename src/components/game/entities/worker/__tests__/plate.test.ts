import { describe, expect, it } from "vitest";
import type { PlateContent } from "../../AgentPlate";
import { plateOf } from "../plate";

type Shown = Parameters<typeof plateOf>[0];

const somebody = (change: Partial<Shown> = {}): Shown => ({
  label: "LEX",
  _status: "idle",
  assignedRunId: null,
  currentTaskMessage: null,
  taskQueue: [],
  ...change,
});

const team: PlateContent = { name: "LEX", state: "work", colour: "#fff", percent: 35, text: "Writes menu.js" };

describe("the plate of a character", () => {
  it("keeps the progress of the team, although the character counts as working", () => {
    expect(plateOf(somebody({ _status: "working" }), team)).toBe(team);
  });

  it("shows a task of the gateway before the work for the team", () => {
    const busy = somebody({ _status: "working", assignedRunId: "run-1", currentTaskMessage: "Sort the files" });
    expect(plateOf(busy, team)).toEqual({ name: "LEX", state: "work", text: "Sort the files" });
  });

  it("counts the tasks that wait", () => {
    const taskQueue = [{ runId: "run-2", message: "Next" }];
    const busy = somebody({ _status: "working", assignedRunId: "run-1", currentTaskMessage: "Sort the files", taskQueue });
    expect(plateOf(busy, team).text).toBe("Sort the files | 1 more waiting");
  });

  it("follows the status of somebody who is not in the team", () => {
    const states = (["idle", "working", "done", "failed"] as const).map(
      (_status) => plateOf(somebody({ _status }), null).state,
    );
    expect(states).toEqual(["free", "work", "done", "failed"]);
  });
});

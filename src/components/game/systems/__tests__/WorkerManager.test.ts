import { describe, expect, it, vi } from "vitest";
import type { SeatState } from "@/types/game";
import { WorkerManager } from "../WorkerManager";

vi.mock("phaser", () => ({}));
vi.mock("../../entities/Worker", () => ({ Worker: vi.fn() }));

describe("Agent Town runtime visuals", () => {
  it("moves a live agent to its desk and updates its status without taking over a scene task", () => {
    const worker = {
      seatId: "susi-seat",
      spriteKey: "worker",
      label: "SUSI",
      assignedRunId: null as string | null,
      onDuty: false,
      status: "idle",
      setStatus: vi.fn((status: string) => { worker.status = status; }),
      isAwayFromDesk: () => true,
      navigateHome: vi.fn(),
    };
    const manager = new WorkerManager({} as never, [{ seatId: "susi-seat" } as never], [], {} as never);
    manager.workers = [worker as never];
    const seat = {
      seatId: "susi-seat", assigned: true, spriteKey: "worker", label: "SUSI",
      seatType: "agent", runId: "cloud-task", status: "reviewing",
    } satisfies Partial<SeatState>;
    const sync = (status: SeatState["status"]) => manager.syncWorkers([{ ...seat, status } as SeatState], vi.fn());

    sync("reviewing");
    sync("reviewing");
    expect(worker.status).toBe("working");
    expect(worker.navigateHome).toHaveBeenCalledTimes(1);
    sync("completed");
    expect(worker.status).toBe("done");
    sync("empty");
    expect(worker.status).toBe("idle");

    worker.assignedRunId = "scene-task";
    sync("failed");
    expect(worker.status).toBe("idle");

    worker.assignedRunId = null;
    worker.onDuty = true;
    sync("failed");
    expect(worker.status).toBe("idle");
  });
});

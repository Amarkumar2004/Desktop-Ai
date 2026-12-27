import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeState, TeamAgentId, TeamHandoff } from "@/lib/agentTeam/types";
import type { SeatState } from "@/types/game";
import { TeamDirector } from "../TeamDirector";

const made = vi.hoisted(() => ({ workers: [] as unknown[] }));

vi.mock("phaser", () => ({}));
vi.mock("../../entities/Worker", () => {
  class Worker {
    sprite: { x: number; y: number; setAlpha: () => void };
    homeX: number;
    homeY: number;
    assignedRunId: string | null = null;
    onDuty = false;
    paused = false;
    teamTask: unknown = null;
    /** What the character was told, in order. */
    log: string[] = [];
    arrive: () => void = () => {};
    plate: Record<string, unknown> = {};
    constructor(_scene: unknown, x: number, y: number, _look: string, readonly seatId: string, readonly label: string) {
      this.sprite = { x, y, setAlpha: () => {} };
      this.homeX = x;
      this.homeY = y;
      made.workers.push(this);
    }
    setPathfinder() {}
    update() {}
    goToWork(spot: { x: number; y: number } | null, working: boolean, onThere: () => void = () => {}) {
      this.onDuty = true;
      this.log.push(`${working ? "work" : "wait"} at ${spot ? `${spot.x},${spot.y}` : "desk"}`);
      this.arrive = onThere;
    }
    callOn(point: { x: number; y: number }, _colleague: unknown, onThere: () => void) {
      this.onDuty = true;
      this.log.push(`visit ${point.x},${point.y}`);
      this.arrive = onThere;
    }
    endDuty() {
      this.onDuty = false;
      this.log.push("home");
    }
    carry(on: boolean) {
      if (on) this.log.push("paper");
    }
    showPlate(content: Record<string, unknown>) {
      this.plate = content;
    }
    showBubble(text: string) {
      this.log.push(`says ${text}`);
    }
    showEmote(name: string) {
      this.log.push(name);
    }
    destroy() {
      this.log.push("gone");
    }
  }
  const paper = { setPosition: () => paper, destroy: () => {} };
  return { Worker, makePaper: () => paper };
});

type FakeWorker = {
  label: string;
  seatId: string;
  log: string[];
  plate: Record<string, unknown>;
  arrive: () => void;
  assignedRunId: string | null;
  onDuty: boolean;
};

const TEAM: TeamAgentId[] = ["SPY", "EURO", "LEX", "SUSI"];
const seats = TEAM.map((label, i) => ({ seatId: `s${i}`, label, assigned: true }) as SeatState);
const points = ["Bookshelf 4", "Whiteboard 2", "Workbench1"].map((name, i) => ({
  name,
  x: 1000 + i,
  y: 500,
  facing: null,
}));

let timers: Array<() => void>;
let shown: string[];
let director: TeamDirector;
let crew: Record<TeamAgentId, FakeWorker>;

/** The state of the four agents: those that are not named are free. */
function facts(busy: Partial<Record<TeamAgentId, Partial<AgentRuntimeState>>>): AgentRuntimeState[] {
  return TEAM.map((id) => ({
    id,
    status: "idle",
    taskSnippet: "",
    progress: 0,
    updatedAt: null,
    runId: null,
    ...busy[id],
  }));
}
const handoff = (id: string, from: TeamAgentId, to: TeamAgentId): TeamHandoff => ({
  id,
  from,
  to,
  text: "15 findings",
  at: "2026-12-26T10:00:00.000Z",
});
const helpersOnMap = () => (made.workers as FakeWorker[]).filter((w) => !seats.some((s) => s.seatId === w.seatId));

beforeEach(async () => {
  vi.stubGlobal("window", {});
  made.workers.length = 0;
  timers = [];
  shown = [];
  const { Worker } = await import("../../entities/Worker");
  const workers = seats.map((seat, i) => new Worker({} as never, 100 * i, 300, "look", seat.seatId, seat.label));
  crew = Object.fromEntries(workers.map((w) => [w.label, w])) as never;
  const scene = {
    time: {
      addEvent: () => ({ destroy() {} }),
      delayedCall: (_ms: number, then: () => void) => timers.push(then),
    },
    tweens: { add: ({ onComplete }: { onComplete?: () => void }) => onComplete?.() },
    textures: { exists: () => true },
  };
  const manager = {
    seatDefs: [{ seatId: "free", x: 700, y: 400, facing: "up", index: 4 }],
    findBySeatId: (id?: string) => workers.find((w) => w.seatId === id) ?? null,
  };
  director = new TeamDirector(scene as never, manager as never, points, {} as never, ({ x, y }) =>
    shown.push(`${x},${y}`),
  );
  director.reseat(seats);
});

describe("the agent team on the map", () => {
  it("sends an agent to its workplace once and shows its live progress", () => {
    director.update(facts({}), null);
    expect(crew.SPY.log).toEqual([]);
    expect(crew.SPY.plate).toMatchObject({ name: "SPY", state: "free", text: "" });

    const research = { status: "working", place: "bookshelf", taskId: "t", taskSnippet: "Reads example.com" } as const;
    director.update(facts({ SPY: { ...research, progress: 20 } }), null);
    director.update(facts({ SPY: { ...research, progress: 60 } }), null);
    expect(crew.SPY.log).toEqual(["work at 1000,500"]);
    expect(crew.SPY.plate).toMatchObject({ state: "work", percent: 60, text: "Reads example.com" });
    expect(shown).toEqual(["1000,500"]);

    director.update(facts({ SPY: { ...research, status: "completed", progress: 100 } }), null);
    expect(crew.SPY.log.slice(1)).toEqual(["wait at desk", "emote:star"]);
    director.update(facts({}), null);
    expect(crew.SPY.log.at(-1)).toBe("home");
    expect(crew.SPY.onDuty).toBe(false);
    expect(crew.LEX.log).toEqual([]);
  });

  it("lets an agent bring its result to the next one, and only once", () => {
    const next = facts({ SPY: { status: "completed" }, EURO: { status: "working", place: "whiteboard" } });
    director.update(next, handoff("h1", "SPY", "EURO"));
    director.update(next, handoff("h1", "SPY", "EURO"));
    expect(crew.SPY.log).toEqual(["paper", "visit 1061,570"]);

    crew.SPY.arrive();
    expect(crew.SPY.log.at(-1)).toBe("says EURO: 15 findings");
    timers.forEach((then) => then());
    expect(crew.SPY.log.slice(3)).toEqual(["wait at desk", "emote:star"]);
    director.update(next, handoff("h1", "SPY", "EURO"));
    expect(crew.SPY.log).toHaveLength(5);
  });

  it("puts new work before an errand", () => {
    director.update(facts({ EURO: { status: "completed" } }), handoff("h2", "EURO", "LEX"));
    director.update(facts({ EURO: { status: "working", place: "desk" } }), handoff("h2", "EURO", "LEX"));
    expect(crew.EURO.log.at(-1)).toBe("work at desk");
    const arrivedLate = crew.EURO.log.length;
    timers.forEach((then) => then());
    expect(crew.EURO.log).toHaveLength(arrivedLate);
  });

  it("only speaks when the giver is still at work", () => {
    director.update(facts({ LEX: { status: "working", place: "desk" } }), handoff("h3", "LEX", "SUSI"));
    expect(crew.LEX.log).toEqual(["says SUSI: 15 findings", "work at desk"]);
  });

  it("shows the helpers at work and lets them leave when they are done", () => {
    const helper = (id: string, status: string) =>
      ({ id, name: id, job: "", status, activity: `Reads ${id}.com` }) as never;
    const lead = { status: "working", place: "bookshelf", taskId: "t" } as const;
    director.update(facts({ SPY: { ...lead, helpers: [helper("nova", "working"), helper("iris", "queued")] } }), null);
    const [nova, ...others] = helpersOnMap();
    expect(others).toEqual([]);
    expect(nova.log).toEqual(["work at 850,514"]);
    expect(nova.plate).toMatchObject({ name: "nova", text: "Reads nova.com" });

    director.update(facts({ SPY: { ...lead, helpers: [helper("nova", "done"), helper("iris", "working")] } }), null);
    expect(helpersOnMap()).toHaveLength(2);
    nova.arrive();
    expect(nova.log.at(-1)).toBe("gone");

    director.destroy();
    expect(helpersOnMap()[1].log.at(-1)).toBe("gone");
  });

  it("leaves a character alone that works on a task of the gateway", () => {
    crew.LEX.assignedRunId = "gateway-run";
    director.update(facts({ LEX: { status: "working", place: "desk" } }), handoff("h4", "LEX", "SUSI"));
    expect(crew.LEX.log).toEqual([]);
    crew.LEX.assignedRunId = null;
    director.update(facts({ LEX: { status: "working", place: "desk" } }), handoff("h4", "LEX", "SUSI"));
    expect(crew.LEX.log).toEqual(["work at desk"]);
  });
});

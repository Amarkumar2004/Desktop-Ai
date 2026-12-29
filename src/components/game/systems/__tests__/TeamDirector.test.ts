import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeState, TeamAgentId, TeamHandoff } from "@/lib/agentTeam/types";
import type { SpecialistSection } from "@/data/specialists";
import { AGENT_COLOUR } from "@/lib/agentTeam/townSeats";
import type { SeatState } from "@/types/game";
import { HOUSE, type Point } from "../../config/house";
import { TeamDirector } from "../TeamDirector";

vi.mock("phaser", () => ({}));
vi.mock("../../entities/Worker", () => {
  class Worker {
    sprite: { x: number; y: number; setAlpha: () => void };
    homeX: number;
    homeY: number;
    assignedRunId: string | null = null;
    onDuty = false;
    /** What the character was told, in order. */
    log: string[] = [];
    arrive: () => void = () => {};
    plate: Record<string, unknown> = {};
    constructor(_scene: unknown, x: number, y: number, _look: string, readonly seatId: string, readonly label: string) {
      this.sprite = { x, y, setAlpha: () => {} };
      this.homeX = x;
      this.homeY = y;
    }
    setPathfinder() {}
    update() {}
    goToWork(spot: { x: number; y: number } | null, working: boolean, onThere: () => void = () => {}) {
      this.onDuty = true;
      this.log.push(`${working ? "work" : "wait"} at ${spot ? `${spot.x},${spot.y}` : "desk"}`);
      this.arrive = onThere;
    }
    callOn(point: { x: number; y: number }, onThere: () => void) {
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
const seats = TEAM.map((label, i) => ({ seatId: `seat-${i}`, label, assigned: true }) as SeatState);
const DEPARTMENTS: SpecialistSection[] = ["design", "engineering"];
const at = ({ x, y }: Point) => `${x},${y}`;
const lexDesk = HOUSE.seats[2];
const { bookshelf, whiteboard } = HOUSE.work;

let timers: Array<() => void>;
let shown: string[];
let director: TeamDirector;
let crew: Record<TeamAgentId, FakeWorker>;
let leader: Record<string, FakeWorker>;
/** What the signs of the cabins show. */
let signs: Record<string, [working: number, colour: string]>;
let resting: string[];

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
/** One of the specialists who work for an agent. */
const person = (id: string, status = "working", activity = "Draws the page") =>
  ({ id: `helper-${id}`, name: id, job: "", status, activity, specialist: id }) as never;

beforeEach(async () => {
  vi.stubGlobal("window", {});
  timers = [];
  shown = [];
  signs = {};
  resting = [];
  const { Worker } = await import("../../entities/Worker");
  const workers = seats.map((seat, i) => new Worker({} as never, 100 * i, 300, "look", seat.seatId, seat.label));
  crew = Object.fromEntries(workers.map((w) => [w.label, w])) as never;
  const all = DEPARTMENTS.map((section, i) => ({
    section,
    name: `Leader of ${section}`,
    cabin: {},
    worker: new Worker({} as never, 40, 900 + i, "look", `cabin-${section}`, section),
  }));
  leader = Object.fromEntries(all.map(({ section, worker }) => [section, worker])) as never;
  const leaders = {
    all,
    setWorking: (section: string, working: number, colour: string) => (signs[section] = [working, colour]),
    rest: ({ section }: { section: string }) => resting.push(section),
  };
  const scene = {
    time: {
      addEvent: () => ({ destroy() {} }),
      delayedCall: (_ms: number, then: () => void) => timers.push(then),
    },
    tweens: { add: ({ onComplete }: { onComplete?: () => void }) => onComplete?.() },
  };
  const manager = { findBySeatId: (id?: string) => workers.find((w) => w.seatId === id) ?? null };
  director = new TeamDirector(scene as never, manager as never, leaders as never, (point) => shown.push(at(point)));
  director.reseat(seats);
});

describe("the agent team on the map", () => {
  it("sends an agent to its workplace once and shows its live progress", () => {
    director.update(facts({}), null);
    expect(crew.SPY.log).toEqual([]);
    expect(crew.SPY.plate).toMatchObject({ name: "SPY", state: "free", text: "", action: "" });
    expect(crew.SUSI.plate).toMatchObject({ name: "SUSI", state: "free", text: "", action: "Give a task" });

    const research = { status: "working", place: "bookshelf", taskId: "t", taskSnippet: "Reads example.com" } as const;
    director.update(facts({ SPY: { ...research, progress: 20 } }), null);
    director.update(facts({ SPY: { ...research, progress: 60 } }), null);
    expect(crew.SPY.log).toEqual([`work at ${at(bookshelf)}`]);
    expect(crew.SPY.plate).toMatchObject({ state: "work", percent: 60, text: "Reads example.com" });
    expect(shown).toEqual([at(bookshelf)]);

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
    expect(crew.SPY.log).toEqual(["paper", `visit ${at(whiteboard.guests[0])}`]);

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

  it("leaves a character alone that works on a task of the gateway", () => {
    crew.LEX.assignedRunId = "gateway-run";
    director.update(facts({ LEX: { status: "working", place: "desk" } }), handoff("h4", "LEX", "SUSI"));
    expect(crew.LEX.log).toEqual([]);
    crew.LEX.assignedRunId = null;
    director.update(facts({ LEX: { status: "working", place: "desk" } }), handoff("h4", "LEX", "SUSI"));
    expect(crew.LEX.log).toEqual(["work at desk"]);
  });
});

describe("the leaders of the departments on the map", () => {
  const build = (...helpers: never[]) => facts({ LEX: { status: "working", place: "desk", taskId: "t", helpers } });

  it("keeps a leader busy in the cabin as long as somebody of the department works", () => {
    director.update(build(person("ui-designer"), person("ux-architect", "queued")), null);
    expect(leader.design.log).toEqual(["work at desk"]);
    expect(leader.design.plate).toMatchObject({
      name: "Leader of design",
      state: "work",
      colour: AGENT_COLOUR.LEX,
      text: "ui-designer: Draws the page",
    });
    expect(signs.design).toEqual([1, AGENT_COLOUR.LEX]);
    expect(shown.at(-1)).toBe("40,900");

    director.update(build(person("ui-designer", "done"), person("ux-architect"), person("brand-guardian")), null);
    expect(leader.design.log).toHaveLength(1);
    expect(leader.design.plate.text).toBe("ux-architect +1: Draws the page");
    expect(signs.design[0]).toBe(2);
    expect(leader.engineering.log).toEqual([]);
    expect(signs.engineering).toBeUndefined();
  });

  it("lets the leader bring the result to the agent who had asked, and go home", () => {
    director.update(build(person("ui-designer")), null);
    director.update(build(person("ui-designer", "done")), null);
    expect(leader.design.log.slice(1)).toEqual(["paper", `visit ${at(lexDesk.guests[0])}`]);
    expect(leader.design.plate).toMatchObject({ state: "done" });
    expect(signs.design[0]).toBe(0);

    director.update(build(person("ui-designer", "done")), null);
    leader.design.arrive();
    timers.forEach((then) => then());
    expect(leader.design.log.slice(3)).toEqual(["home"]);
    expect(resting).toEqual(["design"]);
    director.update(build(person("ui-designer", "done")), null);
    expect(leader.design.log).toHaveLength(4);
  });

  it("gives two leaders who come at the same time a place each", () => {
    director.update(build(person("ui-designer"), person("software-architect")), null);
    director.update(build(person("ui-designer", "done"), person("software-architect", "done")), null);
    expect(leader.design.log.at(-1)).toBe(`visit ${at(lexDesk.guests[0])}`);
    expect(leader.engineering.log.at(-1)).toBe(`visit ${at(lexDesk.guests[1])}`);
  });

  it("sends a leader back to work who was on the way", () => {
    director.update(build(person("ui-designer")), null);
    director.update(build(person("ui-designer", "done")), null);
    const late = leader.design.arrive;
    director.update(build(person("ui-designer", "done"), person("ux-architect")), null);
    expect(leader.design.log.at(-1)).toBe("work at desk");
    late();
    timers.forEach((then) => then());
    expect(leader.design.log.at(-1)).toBe("work at desk");
  });

  it("frees the leader without a result when the task was stopped", () => {
    director.update(build(person("ui-designer")), null);
    director.update(facts({}), null);
    expect(leader.design.log).toEqual(["work at desk", "home"]);
    expect(resting).toEqual(["design"]);
    expect(signs.design[0]).toBe(0);
  });

  it("ignores helpers who are not one of the specialists", () => {
    const helper = { id: "nova", name: "nova", job: "", status: "working", activity: "Reads" } as never;
    director.update(facts({ SPY: { status: "working", place: "desk", helpers: [helper] } }), null);
    expect(leader.design.log).toEqual([]);
    expect(crew.SPY.log).toEqual(["work at desk"]);
    expect(shown).toEqual(["0,300"]);
  });
});

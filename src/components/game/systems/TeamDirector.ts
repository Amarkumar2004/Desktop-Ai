import type * as Phaser from "phaser";
import { specialist, type SpecialistSection } from "@/data/specialists";
import { AGENT_COLOUR, agentOfSeat } from "@/lib/agentTeam/townSeats";
import {
  TEAM_AGENTS,
  type AgentRuntimeState,
  type TeamAgentId,
  type TeamHandoff,
  type TeamPlace,
} from "@/lib/agentTeam/types";
import type { SeatState } from "@/types/game";
import { guestStands, workSpot, type Point } from "../config/house";
import { makePaper, type Worker } from "../entities/Worker";
import type { Leader, Leaders } from "./Leaders";
import type { WorkerManager } from "./WorkerManager";

type Stage = "free" | "wait" | "work" | "done" | "failed";

const STAGE: Record<AgentRuntimeState["status"], Stage> = {
  idle: "free",
  interrupted: "free",
  queued: "wait",
  waiting: "wait",
  working: "work",
  reviewing: "work",
  completed: "done",
  failed: "failed",
};

/** Small signs that rise from an agent at work. They show from far away what it does. */
const SIGNS: Record<Exclude<TeamPlace, "desk">, string[]> = {
  bookshelf: ["www", "?", "..."],
  whiteboard: ["A", "B", "C", "?"],
  workbench: ["click", "?", "type", "..."],
};
const DESK_SIGNS: Record<TeamAgentId, string[]> = {
  SUSI: ["1.", "2.", "3.", "?"],
  SPY: ["abc", "..."],
  EURO: ["A", "B", "?"],
  LEX: ["</>", "{ }", ";", "=>"],
};
const SIGN_EVERY_MS = 850;

/** How long somebody stands beside a colleague to say what is brought. */
const HANDOVER_MS = 3_400;
const HANDOVER_TEXT = 72;
/** A colleague who is further away than this gets the paper on the desk. */
const WITHIN_REACH = 170;

interface Duty {
  worker: Worker;
  /** What the character was last told to do. Empty until the first order. */
  order: string;
  /** The handoff that it is bringing to a colleague. */
  errand: string | null;
  /** The place where it is at work now, once it has arrived. */
  workingAt: TeamPlace | null;
}

/** What the people of a department do for a task at this moment. */
interface DepartmentWork {
  /** The agent who has called them. */
  lead: TeamAgentId;
  working: Array<{ name: string; activity: string }>;
  /** Somebody has a result that can be brought to the agent. */
  finished: boolean;
}

interface LeaderDuty {
  state: "free" | "work" | "bring";
  lead: TeamAgentId;
}

/** Lets the characters do on the map what the agents of the team and their specialists really do. */
export class TeamDirector {
  private seats: SeatState[] = [];
  private agents: AgentRuntimeState[] = [];
  private handoff: TeamHandoff | null = null;
  private lastHandoff = "";
  private readonly duties = new Map<TeamAgentId, Duty>();
  private readonly leaderDuties = new Map<Leader, LeaderDuty>();
  private readonly signTimer: Phaser.Time.TimerEvent | null;
  private signCount = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly workerManager: WorkerManager,
    private readonly leaders: Leaders,
    private readonly showOnMap: (point: Point) => void,
  ) {
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.signTimer = calm
      ? null
      : scene.time.addEvent({ delay: SIGN_EVERY_MS, loop: true, callback: () => this.raiseSigns() });
  }

  /** New facts from the server. */
  update(agents: AgentRuntimeState[], handoff: TeamHandoff | null) {
    this.agents = agents;
    this.handoff = handoff;
    this.direct();
  }

  /** The seats changed, so a character may be new. */
  reseat(seats: SeatState[]) {
    this.seats = seats;
    this.direct();
  }

  destroy() {
    this.signTimer?.destroy();
    this.duties.clear();
    this.leaderDuties.clear();
  }

  // ── Orders ────────────────────────────────────────────

  private direct() {
    this.directHandoff();
    for (const agent of this.agents) this.directAgent(agent);
    this.directLeaders();
  }

  private directAgent(agent: AgentRuntimeState) {
    const duty = this.dutyOf(agent.id);
    if (!duty) return;
    const { worker } = duty;
    const stage = STAGE[agent.status];
    const running = stage === "work" || stage === "wait";
    worker.showPlate({
      name: worker.label,
      state: stage,
      colour: AGENT_COLOUR[agent.id],
      // Nothing stands above an agent whose part has not begun.
      percent: stage === "work" || (stage === "wait" && agent.progress > 0) ? agent.progress : undefined,
      text: stage === "work" ? agent.taskSnippet : stage === "failed" ? "Stopped by a problem" : "",
      about: stage === "wait" ? "Its part comes later" : TEAM_AGENTS[agent.id].role,
      action: agent.id === "SUSI" && !running ? "Give a task" : "",
    });

    // A task that was given through the gateway brings its own moves.
    if (worker.assignedRunId) {
      duty.order = "";
      duty.errand = null;
      duty.workingAt = null;
      worker.onDuty = false;
      return;
    }
    // Bringing work to a colleague comes first, unless there is new work of its own.
    if (duty.errand && stage !== "work") return;

    const place = running ? (agent.place ?? "desk") : "desk";
    const order = `${stage}@${place}`;
    if (order === duty.order) return;
    const wasFree = duty.order === "" || duty.order.startsWith("free");
    duty.order = order;
    duty.errand = null;
    duty.workingAt = null;
    worker.carry(false);

    if (stage === "free") {
      if (!wasFree) worker.endDuty();
      return;
    }
    const spot = workSpot(place);
    worker.goToWork(spot, stage === "work", () => {
      if (stage === "work" && duty.order === order) duty.workingAt = place;
    });
    if (stage === "work") this.showOnMap(spot ?? { x: worker.homeX, y: worker.homeY });
    if (stage === "done") worker.showEmote("emote:star");
    if (stage === "failed") worker.showEmote("emote:fail");
  }

  /** One agent walks over to another and hands over what it has done. */
  private directHandoff() {
    const { handoff } = this;
    if (!handoff || handoff.id === this.lastHandoff) return;
    const duty = this.dutyOf(handoff.from);
    const colleague = this.workerOf(handoff.to);
    // The characters are not on the map yet. The next update brings the same handoff again.
    if (!duty || !colleague) return;
    this.lastHandoff = handoff.id;
    const { worker } = duty;
    if (worker.assignedRunId) return;

    const words = `${handoff.to}: ${handoff.text.replace(/\s+/g, " ").trim()}`;
    const text = words.length > HANDOVER_TEXT ? `${words.slice(0, HANDOVER_TEXT).trimEnd()}...` : words;
    if (this.stageOf(handoff.from) === "work") {
      worker.showBubble(text, HANDOVER_MS);
      return;
    }

    duty.errand = handoff.id;
    duty.order = "errand";
    duty.workingAt = null;
    this.bring(worker, handoff.to, 0, () => duty.errand === handoff.id, () => {
      duty.errand = null;
      duty.order = "errand done";
      this.direct();
    }, text);
  }

  // ── Departments ───────────────────────────────────────

  /**
   * The specialists are not on the map, their leader stands for all of them.
   * While somebody of a department works, the leader is busy in the cabin.
   */
  private directLeaders() {
    const departments = this.departmentWork();
    for (const leader of this.leaders.all) {
      const { section, name, worker } = leader;
      const work = departments.get(section);
      const busy = work?.working ?? [];
      const duty = this.leaderDuties.get(leader) ?? { state: "free", lead: "SUSI" };
      this.leaderDuties.set(leader, duty);
      if (work && busy.length) {
        duty.lead = work.lead;
        const colour = AGENT_COLOUR[work.lead];
        const who = busy.length > 1 ? `${busy[0].name} +${busy.length - 1}` : busy[0].name;
        this.leaders.setWorking(section, busy.length, colour);
        worker.showPlate({ name, state: "work", colour, text: `${who}: ${busy[0].activity}` });
        if (duty.state === "work") continue;
        duty.state = "work";
        worker.carry(false);
        worker.goToWork(null, true);
        this.showOnMap({ x: worker.homeX, y: worker.homeY });
        continue;
      }
      if (duty.state !== "work") continue;
      this.leaders.setWorking(section, 0, "");
      if (work?.finished) this.bringResult(leader, duty);
      else this.release(leader, duty);
    }
  }

  private departmentWork(): Map<SpecialistSection, DepartmentWork> {
    const departments = new Map<SpecialistSection, DepartmentWork>();
    for (const agent of this.agents) {
      for (const helper of agent.helpers ?? []) {
        const section = specialist(helper.specialist)?.section;
        if (!section) continue;
        const work = departments.get(section) ?? { lead: agent.id, working: [], finished: false };
        departments.set(section, work);
        if (helper.status === "done") work.finished = true;
        if (helper.status !== "working") continue;
        if (!work.working.length) work.lead = agent.id;
        work.working.push({ name: helper.name, activity: helper.activity });
      }
    }
    return departments;
  }

  /** The leader takes what the department has done to the agent who had asked for it. */
  private bringResult(leader: Leader, duty: LeaderDuty) {
    const others = [...this.leaderDuties.values()].filter(({ state, lead }) => state === "bring" && lead === duty.lead);
    duty.state = "bring";
    leader.worker.showPlate({ name: leader.name, state: "done" });
    const underWay = () => duty.state === "bring";
    this.bring(leader.worker, duty.lead, others.length, underWay, () => this.release(leader, duty));
  }

  private release(leader: Leader, duty: LeaderDuty) {
    duty.state = "free";
    leader.worker.carry(false);
    leader.worker.endDuty();
    this.leaders.rest(leader);
  }

  // ── Handing over ──────────────────────────────────────

  /** Somebody walks to an agent with a sheet of paper. `place` is the one in the queue beside the agent. */
  private bring(
    worker: Worker,
    to: TeamAgentId,
    place: number,
    underWay: () => boolean,
    done: () => void,
    text = "",
  ) {
    const colleague = this.workerOf(to);
    const stands = colleague
      ? guestStands(this.agents.find((agent) => agent.id === to)?.place ?? "desk", colleague.seatId)
      : [];
    if (!colleague || !stands.length) {
      done();
      return;
    }
    const stand = stands[place % stands.length];
    worker.carry(true);
    worker.callOn(stand, () => {
      if (!underWay()) return;
      this.passPaper(worker, colleague);
      if (text) worker.showBubble(text, HANDOVER_MS);
      this.scene.time.delayedCall(HANDOVER_MS, () => {
        if (underWay()) done();
      });
    });
  }

  private passPaper(from: Worker, to: Worker) {
    from.carry(false);
    const { x, y } = from.sprite;
    const near = Math.hypot(to.sprite.x - x, to.sprite.y - y) < WITHIN_REACH;
    const paper = makePaper(this.scene).setPosition(x, y - 30);
    this.scene.tweens.add({
      targets: paper,
      x: near ? to.sprite.x : x + (from.facing === "right" ? 40 : -40),
      y: near ? to.sprite.y - 10 : y + 6,
      duration: 700,
      delay: 250,
      ease: "Sine.easeInOut",
      onComplete: () => paper.destroy(),
    });
  }

  // ── What the user sees fly by ─────────────────────────

  private raiseSigns() {
    this.signCount += 1;
    for (const [agent, { worker, workingAt }] of this.duties) {
      if (!workingAt) continue;
      const signs = workingAt === "desk" ? DESK_SIGNS[agent] : SIGNS[workingAt];
      const side = this.signCount % 2 ? 14 : -14;
      const sign = this.scene.add
        .text(worker.sprite.x + side, worker.sprite.y - 34, signs[this.signCount % signs.length], {
          fontFamily: 'Consolas, "SF Mono", Menlo, monospace',
          fontSize: "12px",
          fontStyle: "bold",
          color: AGENT_COLOUR[agent],
          backgroundColor: "#14120ee0",
          padding: { x: 4, y: 1 },
          resolution: 3,
        })
        .setOrigin(0.5)
        .setDepth(21)
        // Readable as well when the whole house is in view.
        .setScale(Math.max(1, 0.9 / this.scene.cameras.main.zoom));
      // Smooth letters. The town draws everything else with hard pixels.
      sign.texture.setFilter(0);
      this.scene.tweens.add({
        targets: sign,
        y: sign.y - 30,
        alpha: 0,
        duration: 1_600,
        ease: "Sine.easeOut",
        onComplete: () => sign.destroy(),
      });
    }
  }

  // ── Who is who ────────────────────────────────────────

  private workerOf(agent: TeamAgentId): Worker | null {
    const seat = this.seats.find((candidate) => agentOfSeat(candidate) === agent);
    return this.workerManager.findBySeatId(seat?.seatId);
  }

  private stageOf(agent: TeamAgentId): Stage {
    const status = this.agents.find((candidate) => candidate.id === agent)?.status;
    return status ? STAGE[status] : "free";
  }

  private dutyOf(agent: TeamAgentId): Duty | null {
    const worker = this.workerOf(agent);
    if (!worker) {
      this.duties.delete(agent);
      return null;
    }
    const known = this.duties.get(agent);
    if (known?.worker === worker) return known;
    const duty: Duty = { worker, order: "", errand: null, workingAt: null };
    this.duties.set(agent, duty);
    return duty;
  }
}

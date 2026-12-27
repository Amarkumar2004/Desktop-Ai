import type * as Phaser from "phaser";
import { AGENT_COLOUR, agentOfSeat } from "@/lib/agentTeam/townSeats";
import type {
  AgentRuntimeState,
  TeamAgentId,
  TeamHandoff,
  TeamPlace,
} from "@/lib/agentTeam/types";
import type { SeatState } from "@/types/game";
import { guestPoint, helperSpots, workSpot, type Point } from "../config/workplaces";
import { Worker, makePaper } from "../entities/Worker";
import { helperLook } from "../utils/helperLooks";
import type { POIDef } from "../utils/MapHelpers";
import type { Pathfinder } from "../utils/Pathfinder";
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

/** How long an agent stands beside a colleague to say what it brings. */
const HANDOVER_MS = 3_400;
const HANDOVER_TEXT = 72;

interface Duty {
  worker: Worker;
  /** What the character was last told to do. Empty until the first order. */
  order: string;
  /** The handoff that it is bringing to a colleague. */
  errand: string | null;
  /** The place where it is at work now, once it has arrived. */
  workingAt: TeamPlace | null;
}

interface Helper {
  worker: Worker;
  lead: TeamAgentId;
  leaving: boolean;
}

/** Lets the four characters do on the map what the agents of the team really do. */
export class TeamDirector {
  private seats: SeatState[] = [];
  private agents: AgentRuntimeState[] = [];
  private handoff: TeamHandoff | null = null;
  private lastHandoff = "";
  private readonly duties = new Map<TeamAgentId, Duty>();
  private readonly helpers = new Map<string, Helper>();
  private readonly signTimer: Phaser.Time.TimerEvent | null;
  private signCount = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly workerManager: WorkerManager,
    private readonly points: POIDef[],
    private readonly pathfinder: Pathfinder,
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

  /** Call in every frame. The helpers belong to no seat, so nobody else moves them. */
  updateHelpers() {
    for (const { worker } of this.helpers.values()) worker.update();
  }

  destroy() {
    this.signTimer?.destroy();
    for (const { worker } of this.helpers.values()) worker.destroy();
    this.helpers.clear();
    this.duties.clear();
  }

  // ── Orders ────────────────────────────────────────────

  private direct() {
    this.directHandoff();
    for (const agent of this.agents) this.directAgent(agent);
    this.directHelpers();
  }

  private directAgent(agent: AgentRuntimeState) {
    const duty = this.dutyOf(agent.id);
    if (!duty) return;
    const { worker } = duty;
    const stage = STAGE[agent.status];
    const running = stage === "work" || stage === "wait";
    worker.teamTask = { taskId: agent.taskId ?? null, running };
    worker.showPlate({
      name: worker.label,
      state: stage,
      colour: AGENT_COLOUR[agent.id],
      percent: running ? agent.progress : undefined,
      text: stage === "work" ? agent.taskSnippet : stage === "failed" ? "Stopped by a problem" : "",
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
    const spot = workSpot(place, this.points);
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

    const place = this.agents.find((agent) => agent.id === handoff.to)?.place ?? "desk";
    const desk = { x: colleague.homeX, y: colleague.homeY };
    duty.errand = handoff.id;
    duty.order = "errand";
    duty.workingAt = null;
    worker.carry(true);
    worker.callOn(
      guestPoint(place, this.points, desk),
      workSpot(place, this.points) ?? { x: desk.x, y: desk.y + 34 },
      () => {
        if (duty.errand !== handoff.id) return;
        this.passPaper(worker, colleague);
        worker.showBubble(text, HANDOVER_MS);
        this.scene.time.delayedCall(HANDOVER_MS, () => {
          if (duty.errand !== handoff.id) return;
          duty.errand = null;
          duty.order = "errand done";
          this.direct();
        });
      },
    );
  }

  // ── Helpers ───────────────────────────────────────────

  /** Every helper that the server reports at work gets a character of its own. */
  private directHelpers() {
    const wanted = new Set<string>();
    for (const agent of this.agents) {
      const lead = this.workerOf(agent.id);
      if (!lead || STAGE[agent.status] !== "work" || !agent.helpers?.length) continue;
      const spots = helperSpots(agent.id, this.freeDesks());
      agent.helpers.forEach((facts, index) => {
        if (facts.status !== "working") return;
        const key = `${agent.taskId ?? agent.id}/${facts.id}`;
        wanted.add(key);
        let helper = this.helpers.get(key);
        if (!helper) {
          const look = helperLook(this.scene, index);
          const worker = new Worker(this.scene, lead.sprite.x, lead.sprite.y, look, key, facts.name);
          worker.setPathfinder(this.pathfinder);
          helper = { worker, lead: agent.id, leaving: true };
          this.helpers.set(key, helper);
          worker.sprite.setAlpha(0);
        }
        if (helper.leaving) {
          helper.leaving = false;
          this.scene.tweens.add({ targets: helper.worker.sprite, alpha: 1, duration: 350 });
          helper.worker.goToWork(spots[index % spots.length], true);
        }
        helper.worker.showPlate({
          name: facts.name,
          state: "work",
          colour: AGENT_COLOUR[agent.id],
          text: facts.activity,
        });
      });
    }
    for (const [key, helper] of this.helpers) {
      if (!wanted.has(key) && !helper.leaving) this.dismiss(key, helper);
    }
  }

  /** A helper brings its findings back to the agent and leaves. */
  private dismiss(key: string, helper: Helper) {
    const { worker } = helper;
    helper.leaving = true;
    worker.showPlate({ name: worker.label, state: "done" });
    const lead = this.workerOf(helper.lead)?.sprite ?? worker.sprite;
    const feet = { x: lead.x, y: lead.y + 34 };
    worker.callOn(feet, feet, () => {
      if (!helper.leaving) return;
      this.scene.tweens.add({
        targets: worker.sprite,
        alpha: 0,
        duration: 350,
        onComplete: () => {
          if (!helper.leaving || this.helpers.get(key) !== helper) return;
          this.helpers.delete(key);
          worker.destroy();
        },
      });
    });
  }

  private freeDesks() {
    const taken = new Set(this.seats.filter((seat) => seat.assigned).map((seat) => seat.seatId));
    return this.workerManager.seatDefs.filter((desk) => !taken.has(desk.seatId));
  }

  // ── What the user sees fly by ─────────────────────────

  private passPaper(from: Worker, to: Worker) {
    from.carry(false);
    const paper = makePaper(this.scene).setPosition(from.sprite.x, from.sprite.y - 30);
    this.scene.tweens.add({
      targets: paper,
      x: to.sprite.x,
      y: to.sprite.y - 10,
      duration: 700,
      delay: 250,
      ease: "Sine.easeInOut",
      onComplete: () => paper.destroy(),
    });
  }

  private raiseSigns() {
    this.signCount += 1;
    for (const [agent, { worker, workingAt }] of this.duties) {
      if (!workingAt || worker.paused) continue;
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
        // Readable as well when the whole office is in view.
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

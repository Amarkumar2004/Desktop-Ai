import * as Phaser from "phaser";
import { leaderOf, SPECIALIST_SECTIONS, SPECIALISTS, type SpecialistSection } from "@/data/specialists";
import { gameEvents } from "@/lib/events";
import { HOUSE, type CabinPlan } from "../config/house";
import { RoomSign } from "../entities/RoomSign";
import { Worker } from "../entities/Worker";
import type { Habits } from "../entities/worker/types";
import { personKey } from "../utils/characters";
import type { Pathfinder } from "../utils/Pathfinder";
import type { Places } from "./Places";

/** The leaders like to meet the others. */
const HABITS: Habits = { roam: 0.65, stops: 2 };
/** Every third one is somewhere in the house already when the town opens. */
const OUTSIDE_EVERY = 3;
/** White walls lie around the floor of a cabin. */
const INSIDE = 9;

export interface Leader {
  readonly section: SpecialistSection;
  readonly name: string;
  readonly cabin: CabinPlan;
  readonly worker: Worker;
}

/** Everybody who has a cabin: one leader for each department, who stands for all its people. */
export class Leaders {
  readonly all: Leader[];
  private readonly signs = new Map<SpecialistSection, RoomSign>();
  private readonly lights = new Map<SpecialistSection, Phaser.GameObjects.Graphics>();
  private readonly calm = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  constructor(
    private readonly scene: Phaser.Scene,
    places: Places,
    pathfinder: Pathfinder,
  ) {
    this.all = HOUSE.cabins.map((cabin) => {
      const { section, seat } = cabin;
      const person = leaderOf(section);
      const worker = new Worker(scene, seat.x, seat.y, personKey(person.id), `cabin-${section}`, person.name, "down");
      worker.setPathfinder(pathfinder);
      worker.setPlaces(places, HABITS);
      places.addCabin(worker, cabin.guests.map((stand) => ({ ...stand, room: section })));
      // Whoever is clicked, the manager takes the task.
      const clicked = () => gameEvents.emit("open-manager", `${person.name} (${SPECIALIST_SECTIONS[section]})`);
      worker.onClick(clicked);
      this.signs.set(section, new RoomSign(scene, cabin, SPECIALIST_SECTIONS[section], person.name, clicked));
      const leader = { section, name: person.name, cabin, worker };
      this.rest(leader);
      return leader;
    });
    this.all.forEach(({ worker }, i) => {
      if (i % OUTSIDE_EVERY === 1) worker.beginOutside();
    });
  }

  get workers(): Worker[] {
    return this.all.map(({ worker }) => worker);
  }

  /** The plate of somebody without work. */
  rest({ section, name, worker }: Leader) {
    const team = SPECIALISTS.filter((person) => person.section === section).length;
    const about = `${SPECIALIST_SECTIONS[section]}: leads ${team} ${team === 1 ? "agent" : "agents"}`;
    worker.showPlate({ name, state: "free", about, quiet: true });
  }

  /** Lights up the cabins in which somebody works. */
  setWorking(section: SpecialistSection, working: number, colour: string) {
    this.signs.get(section)?.setWorking(working);
    const light = this.lights.get(section);
    if (light && light.getData("colour") === (working ? colour : "")) return;
    if (light) {
      this.scene.tweens.killTweensOf(light);
      light.destroy();
      this.lights.delete(section);
    }
    const cabin = this.all.find((leader) => leader.section === section)?.cabin;
    if (working && cabin) this.lights.set(section, this.lightUp(cabin, colour));
  }

  private lightUp({ x, y, width, height }: CabinPlan, colour: string) {
    const tint = Phaser.Display.Color.HexStringToColor(colour).color;
    const light = this.scene.add.graphics().setDepth(4.5).setData("colour", colour);
    light.fillStyle(tint, 0.14).fillRect(x + INSIDE, y + INSIDE, width - 2 * INSIDE, height - 2 * INSIDE);
    light.lineStyle(6, tint, 1).strokeRect(x + INSIDE + 3, y + INSIDE + 3, width - 2 * INSIDE - 6, height - 2 * INSIDE - 6);
    if (!this.calm) {
      this.scene.tweens.add({ targets: light, alpha: 0.55, duration: 900, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }
    return light;
  }

  /** Call it once per frame. */
  update() {
    for (const { worker } of this.all) worker.update();
  }

  /** Call it once per frame, after the camera has moved. */
  arrangeSigns() {
    for (const sign of this.signs.values()) sign.update();
  }

  destroy() {
    for (const { worker } of this.all) worker.destroy();
    for (const sign of this.signs.values()) sign.destroy();
    for (const light of this.lights.values()) this.scene.tweens.killTweensOf(light);
    this.signs.clear();
    this.lights.clear();
    this.all.length = 0;
  }
}

import type * as Phaser from "phaser";
import { overlayOf } from "../utils/overlay";

export interface PlateContent {
  name: string;
  state: "free" | "wait" | "work" | "done" | "failed" | "you";
  /** Colour of the progress bar. */
  colour?: string;
  /** The character's own part of the task, 0 to 100. Without it there is no bar. */
  percent?: number;
  /** What the character does now. Nobody has one without a task. */
  text?: string;
  /** Who this is. It shows while the user points at the character. */
  about?: string;
  /** What a click does. It shows while the user points at the character. */
  action?: string;
  /** Hidden while the whole house is in view, or it would be full of names. */
  quiet?: boolean;
}

export interface PlateBox {
  /** Middle of the upper edge, in pixels of the screen. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Below this zoom the whole house is in view and the characters stand close together. */
const FAR_ZOOM = 0.8;
const GAP = 3;
/** A pointer that moves less than this between pressing and letting go has clicked. */
export const CLICK_DISTANCE = 8;
/** A plate further down than this no longer seems to belong to its character. */
const MAX_SHIFT = 90;

const covers = (a: PlateBox, b: PlateBox) =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 && a.y < b.y + b.height && b.y < a.y + a.height;

/** How far each plate has to move down so that it does not cover the one above it. */
export function spreadPlates(boxes: PlateBox[]): number[] {
  const shifts = boxes.map(() => 0);
  const placed: PlateBox[] = [];
  const fromTheTop = boxes.map((_, index) => index).sort((a, b) => boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x);
  for (const index of fromTheTop) {
    const box = { ...boxes[index] };
    for (let above = placed.find((other) => covers(other, box)); above; above = placed.find((other) => covers(other, box))) {
      box.y = above.y + above.height + GAP;
    }
    if (box.y - boxes[index].y > MAX_SHIFT) box.y = boxes[index].y;
    shifts[index] = box.y - boxes[index].y;
    placed.push(box);
  }
  return shifts;
}

const plates = new Set<AgentPlate>();

/** Puts the plates in their places. Call it once per frame, after the characters have moved. */
export function arrangePlates(scene: Phaser.Scene) {
  // A hidden plate must not push the others away.
  const shown = [...plates].filter((plate) => plate.scene === scene && plate.box().height > 0);
  const shifts = spreadPlates(shown.map((plate) => plate.box()));
  shown.forEach((plate, index) => plate.settle(shifts[index]));
}

/** The name below a character with its live progress. It is as large at every zoom. */
export class AgentPlate {
  readonly scene: Phaser.Scene;
  private readonly el = document.createElement("div");
  private readonly name = document.createElement("span");
  private readonly percent = document.createElement("span");
  private readonly bar = document.createElement("div");
  private readonly fill = document.createElement("i");
  private readonly text = document.createElement("div");
  private readonly action = document.createElement("div");
  private x = -1000;
  private y = 0;
  private far = false;
  private shift = 0;
  private place = "";
  /** Measured again only after the plate has changed. */
  private size: { width: number; height: number } | null = null;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.el.className = "agent-plate";
    // The same facts stand in the window of the manager and on the Tasks page.
    this.el.setAttribute("aria-hidden", "true");
    const top = document.createElement("div");
    top.className = "agent-plate__top";
    this.name.className = "agent-plate__name";
    this.percent.className = "agent-plate__percent";
    this.bar.className = "agent-plate__bar";
    this.text.className = "agent-plate__text";
    this.action.className = "agent-plate__action";
    top.append(this.name, this.percent);
    this.bar.append(this.fill);
    this.el.append(top, this.bar, this.text, this.action);
    overlayOf(scene).append(this.el);
    plates.add(this);
    this.settle(0);
  }

  set({ name, state, colour, percent, text, about = "", action = "", quiet = false }: PlateContent) {
    const measured = percent !== undefined;
    this.el.dataset.state = state;
    this.name.textContent = name;
    this.percent.textContent = measured ? `${Math.round(percent)}%` : state === "done" ? "done" : "";
    this.bar.hidden = !measured;
    this.fill.style.width = `${measured ? Math.max(0, Math.min(100, percent)) : 0}%`;
    if (colour) this.el.style.setProperty("--agent-colour", colour);
    this.text.textContent = text || about;
    this.text.hidden = !text && !about;
    this.action.textContent = action;
    this.action.hidden = !action;
    this.el.classList.toggle("agent-plate--about", !text);
    this.el.classList.toggle("agent-plate--quiet", quiet);
    this.size = null;
  }

  /** The user points at the character. Then the plate shows everything that it knows. */
  setPointed(pointed: boolean) {
    this.el.classList.toggle("agent-plate--pointed", pointed);
    this.size = null;
  }

  /** The plate is easier to hit than a small character that walks around. */
  onClick(clicked: () => void) {
    let from: { x: number; y: number } | null = null;
    this.el.classList.add("agent-plate--open");
    this.el.addEventListener("pointerenter", () => this.setPointed(true));
    this.el.addEventListener("pointerleave", () => this.setPointed(false));
    this.el.addEventListener("pointerdown", ({ clientX: x, clientY: y }) => {
      from = { x, y };
    });
    this.el.addEventListener("click", ({ clientX, clientY }) => {
      if (from && Math.hypot(clientX - from.x, clientY - from.y) < CLICK_DISTANCE) clicked();
      from = null;
    });
  }

  /** The middle of the upper edge belongs at this point of the map. */
  moveTo(worldX: number, worldY: number) {
    const cam = this.scene.cameras.main;
    this.x = Math.round((worldX - cam.worldView.x) * cam.zoom + cam.x);
    this.y = Math.round((worldY - cam.worldView.y) * cam.zoom + cam.y);
    const far = cam.zoom < FAR_ZOOM;
    if (far === this.far) return;
    this.far = far;
    this.el.classList.toggle("agent-plate--far", far);
    this.size = null;
  }

  box(): PlateBox {
    this.size ??= { width: this.el.offsetWidth, height: this.el.offsetHeight };
    return { x: this.x, y: this.y, ...this.size };
  }

  /** Glides to its place, so that nothing jumps when two characters walk past each other. */
  settle(shift: number) {
    const rest = shift - this.shift;
    this.shift = Math.abs(rest) < 1 ? shift : this.shift + rest * 0.2;
    const place = `translate(${this.x}px, ${Math.round(this.y + this.shift)}px) translateX(-50%)`;
    if (place === this.place) return;
    this.place = place;
    this.el.style.transform = place;
  }

  destroy() {
    plates.delete(this);
    this.el.remove();
  }
}

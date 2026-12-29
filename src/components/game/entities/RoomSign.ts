import type * as Phaser from "phaser";
import type { CabinPlan } from "../config/house";
import { overlayOf } from "../utils/overlay";

/** Cabins that are narrower than this on the screen only have room for the name of the department. */
const NARROW = 190;

/** The name of a department on the wall of its cabin. It can be read at every zoom. */
export class RoomSign {
  private readonly el = document.createElement("button");
  private readonly note = document.createElement("span");
  private place = "";

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly cabin: CabinPlan,
    label: string,
    private readonly leader: string,
    clicked: () => void,
  ) {
    const name = document.createElement("b");
    name.textContent = label;
    this.el.type = "button";
    this.el.className = "room-sign";
    this.el.title = `${label}: led by ${leader}`;
    // One button for the keyboard opens the same window, so nobody has to walk through all signs.
    this.el.tabIndex = -1;
    this.el.setAttribute("aria-hidden", "true");
    this.el.append(name, this.note);
    this.el.addEventListener("click", clicked);
    overlayOf(scene).append(this.el);
    this.setWorking(0);
  }

  setWorking(working: number) {
    this.note.textContent = working ? `${working} working` : this.leader;
    this.el.classList.toggle("room-sign--busy", working > 0);
  }

  /** Follows the camera. Call it once per frame. */
  update() {
    const cam = this.scene.cameras.main;
    const x = Math.round((this.cabin.sign.x - cam.worldView.x) * cam.zoom + cam.x);
    const y = Math.round((this.cabin.sign.y - cam.worldView.y) * cam.zoom + cam.y);
    const place = `translate(${x}px, ${y}px) translateX(-50%)`;
    if (place === this.place) return;
    this.place = place;
    this.el.style.transform = place;
    const width = Math.round(this.cabin.width * cam.zoom);
    this.el.style.maxWidth = `${width - 4}px`;
    this.el.classList.toggle("room-sign--small", width < NARROW);
  }

  destroy() {
    this.el.remove();
  }
}

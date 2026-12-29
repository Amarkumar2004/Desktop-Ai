import * as Phaser from "phaser";
import { CAMERA_LERP, ZOOM_SENSITIVITY, ZOOM_MAX, CAMERA_DRAG_THRESHOLD } from "@/lib/constants";
import type { Area, Point } from "../config/house";

/** One click on plus or minus. */
const ZOOM_STEP = 1.4;
const GLIDE_MS = 650;
/** How near the view comes to a cabin. */
const CLOSEST = 1.4;
/** The house does not open smaller than this if the window has room in one direction. */
const READABLE_ZOOM = 0.45;
/** A house that is only a little smaller than that is shown as a whole. */
const NEARLY = 0.75;
/** The buttons lie in this strip above the house, so that they never cover a room. */
const TOP = 46;
const BOTTOM = 6;

export class CameraController {
  cameraDragging = false;
  cameraFollowing = true;
  /** The user has chosen what to look at. From then on the view stays with the user. */
  private userMoved = false;
  /** Where the last work began. */
  private workPoint: Point | null = null;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly playerSprite: Phaser.Physics.Arcade.Sprite,
    /** The part of the map that can be seen. */
    private readonly area: Area,
  ) {}

  /** The whole house fits into the view. */
  getFitZoom(cam: Phaser.Cameras.Scene2D.Camera): number {
    const [wide, high] = this.zooms(cam);
    return Math.min(wide, high);
  }

  private zooms(cam: Phaser.Cameras.Scene2D.Camera): [wide: number, high: number] {
    if (cam.width <= 0 || cam.height <= 0) return [READABLE_ZOOM, READABLE_ZOOM];
    return [cam.width / this.area.width, Math.max(1, cam.height - TOP - BOTTOM) / this.area.height];
  }

  /** On an upright screen the whole house would be tiny. There it fills the height and is moved sideways. */
  private getFirstZoom(cam: Phaser.Cameras.Scene2D.Camera): number {
    const [wide, high] = this.zooms(cam);
    const whole = Math.min(wide, high);
    const readable = Math.min(READABLE_ZOOM, Math.max(wide, high));
    return whole > readable * NEARLY ? whole : readable;
  }

  /** The point in the middle of the view when an area lies in the middle below the buttons. */
  private middleOf({ x, y, width, height }: Area, zoom: number): Point {
    return { x: x + width / 2, y: y + height / 2 - (TOP - BOTTOM) / zoom / 2 };
  }

  init() {
    const cam = this.scene.cameras.main;
    cam.setBackgroundColor("#1a1814");
    cam.setRoundPixels(true);
    this.cameraFollowing = false;

    const begin = () => {
      cam.setZoom(this.getFirstZoom(cam));
      this.updateCameraBounds();
      if (this.cameraFollowing) return;
      const { x, y } = this.middleOf(this.area, cam.zoom);
      cam.centerOn(x, y);
      this.userMoved = false;
      if (this.workPoint) this.showPoint(this.workPoint);
    };
    begin();
    this.scene.scale.on("resize", begin);
    this.scene.events.once("destroy", () => this.scene.scale?.off("resize", begin));
    this.initWheel(cam);
    this.initCameraDrag(cam);
  }

  private limit(cam: Phaser.Cameras.Scene2D.Camera, zoom: number) {
    return Phaser.Math.Clamp(zoom, this.getFitZoom(cam), ZOOM_MAX);
  }

  private initWheel(cam: Phaser.Cameras.Scene2D.Camera) {
    const canvas = this.scene?.game?.canvas;
    // Signs and plates lie over the picture. The wheel does the same above them.
    const view = canvas?.parentElement;
    if (!view) return;

    const onWheel = (e: WheelEvent) => {
      if (!cam || !cam.scaleManager?.displayScale || !this.scene?.game) {
        view.removeEventListener("wheel", onWheel);
        return;
      }
      e.preventDefault();
      const delta = e.ctrlKey ? e.deltaY * 3 : e.deltaY;
      const oldZoom = cam.zoom;
      const newZoom = this.limit(cam, oldZoom - delta * ZOOM_SENSITIVITY);
      if (Math.abs(newZoom - oldZoom) < 0.001) return;
      this.userMoved = true;

      const scale = cam.scaleManager.displayScale;
      if (!scale.x || !scale.y) return;

      const box = canvas.getBoundingClientRect();
      const sx = (e.clientX - box.left) / scale.x;
      const sy = (e.clientY - box.top) / scale.y;
      const worldBefore = cam.getWorldPoint(sx, sy);
      cam.setZoom(newZoom);
      this.updateCameraBounds();

      const worldAfter = cam.getWorldPoint(sx, sy);
      cam.scrollX += worldBefore.x - worldAfter.x;
      cam.scrollY += worldBefore.y - worldAfter.y;
    };
    view.addEventListener("wheel", onWheel, { passive: false });
    this.scene.events?.once("shutdown", () => view.removeEventListener("wheel", onWheel));
    this.scene.events?.once("destroy", () => view.removeEventListener("wheel", onWheel));
  }

  private initCameraDrag(cam: Phaser.Cameras.Scene2D.Camera) {
    let lastX = 0;
    let lastY = 0;

    this.scene.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.leftButtonDown()) {
        this.cameraDragging = true;
        lastX = pointer.x;
        lastY = pointer.y;
      }
    });

    this.scene.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      if (!this.cameraDragging || !pointer.leftButtonDown()) return;

      const dx = lastX - pointer.x;
      const dy = lastY - pointer.y;
      lastX = pointer.x;
      lastY = pointer.y;

      if (Math.abs(dx) > CAMERA_DRAG_THRESHOLD || Math.abs(dy) > CAMERA_DRAG_THRESHOLD) {
        this.userMoved = true;
        if (this.cameraFollowing) {
          cam.stopFollow();
          this.cameraFollowing = false;
        }
        cam.scrollX += dx / cam.zoom;
        cam.scrollY += dy / cam.zoom;
      }
    });

    this.scene.input.on("pointerup", () => {
      this.cameraDragging = false;
    });
  }

  /**
   * Moves the view just far enough to show a place where work begins.
   * Does nothing once the user has moved the view.
   */
  showPoint(point: Point) {
    this.workPoint = point;
    if (this.userMoved || this.cameraFollowing) return;
    const cam = this.scene.cameras.main;
    const centreX = cam.scrollX + cam.width / 2;
    const centreY = cam.scrollY + cam.height / 2;
    // How far the point is outside the middle of the view, with room for the character and its plate.
    const missing = (distance: number, viewSize: number) => {
      const room = Math.max(viewSize / 4, viewSize / 2 - 100);
      return Math.sign(distance) * Math.max(0, Math.abs(distance) - room);
    };
    const dx = missing(point.x - centreX, cam.width / cam.zoom);
    const dy = missing(point.y - centreY, cam.height / cam.zoom);
    if (dx || dy) cam.pan(centreX + dx, centreY + dy, 900, "Sine.easeInOut", true);
  }

  /** Moves and zooms so that a part of the house fills the view. */
  showArea(area: Area) {
    const cam = this.scene.cameras.main;
    const fits = Math.min(cam.width / area.width, (cam.height - TOP - BOTTOM) / area.height);
    this.glideTo(area, Math.min(this.limit(cam, fits), CLOSEST));
  }

  /** The house as it was when the town opened. */
  showHouse() {
    this.glideTo(this.area, this.getFirstZoom(this.scene.cameras.main));
  }

  private glideTo(area: Area, zoom: number) {
    const cam = this.scene.cameras.main;
    this.userMoved = true;
    if (this.cameraFollowing) {
      cam.stopFollow();
      this.cameraFollowing = false;
    }
    const { x, y } = this.middleOf(area, zoom);
    cam.pan(x, y, GLIDE_MS, "Sine.easeInOut", true);
    cam.zoomTo(zoom, GLIDE_MS, "Sine.easeInOut", true, () => this.updateCameraBounds());
  }

  /** One step closer or further away. */
  zoomBy(direction: 1 | -1) {
    const cam = this.scene.cameras.main;
    this.userMoved = true;
    const zoom = this.limit(cam, cam.zoom * ZOOM_STEP ** direction);
    cam.zoomTo(zoom, GLIDE_MS / 2, "Sine.easeInOut", true, () => this.updateCameraBounds());
  }

  resumeCameraFollow() {
    this.userMoved = true;
    if (this.cameraFollowing) return;
    this.scene.cameras.main.startFollow(this.playerSprite, true, CAMERA_LERP, CAMERA_LERP);
    this.cameraFollowing = true;
  }

  /** Keeps the house in view, and in the middle when there is more room than it needs. */
  updateCameraBounds() {
    const cam = this.scene.cameras.main;
    const { x, width } = this.area;
    const y = this.area.y - TOP / cam.zoom;
    const height = this.area.height + (TOP + BOTTOM) / cam.zoom;
    const viewWidth = Math.max(width, cam.width / cam.zoom);
    const viewHeight = Math.max(height, cam.height / cam.zoom);
    cam.setBounds(x - (viewWidth - width) / 2, y - (viewHeight - height) / 2, viewWidth, viewHeight);
  }
}

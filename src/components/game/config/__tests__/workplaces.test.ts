import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { PF_PADDING } from "@/lib/constants";
import type { TeamPlace } from "@/lib/agentTeam/types";
import { buildCollisionRects, parsePOIs, parseSpawns } from "../../utils/MapHelpers";
import { Pathfinder } from "../../utils/Pathfinder";
import { makeWorkAnims } from "../animations";
import { guestPoint, helperSpots, workSpot, type WorkSpot } from "../workplaces";

vi.mock("phaser", () => ({}));

/** The real map of the office, read the way the game reads it. */
const file = JSON.parse(readFileSync("public/maps/office2.json", "utf8"));
const map = {
  widthInPixels: file.width * file.tilewidth,
  heightInPixels: file.height * file.tileheight,
  getObjectLayer: (name: string) =>
    file.layers.find((layer: { name: string }) => layer.name === name) ?? null,
} as never;
const rect = { body: { setSize() {} }, setVisible() {}, setActive() {} };
const pathfinder = new Pathfinder(
  file.width * file.tilewidth,
  file.height * file.tileheight,
  buildCollisionRects(map, { create: () => rect } as never),
  PF_PADDING,
);
const points = parsePOIs(map);
const desks = parseSpawns(map).workerSpawns;
const PLACES: TeamPlace[] = ["bookshelf", "whiteboard", "workbench"];
/** From the middle of a sprite to its feet. */
const FEET = 34;

/** How far from its goal a character ends up. */
function missedBy(from: { x: number; y: number }, to: { x: number; y: number }) {
  const path = pathfinder.findPath(from.x, from.y + FEET, to.x, to.y);
  if (!path) return Infinity;
  const end = path[path.length - 1];
  return Math.hypot(end.x - to.x, end.y - to.y);
}

describe("workplaces on the office map", () => {
  it("has a desk for each agent and shows every one of them at work", () => {
    expect(desks.length).toBeGreaterThanOrEqual(4);
    const moves = makeWorkAnims("x").map((anim) => anim.key);
    const spots = [
      ...PLACES.map((place) => workSpot(place, points)),
      ...helperSpots("SPY", []),
      ...helperSpots("EURO", desks),
    ];
    expect(spots).not.toContain(null);
    for (const spot of spots as WorkSpot[]) {
      expect(moves).toContain(`x:${spot.move}-${spot.facing}`);
    }
    for (const desk of desks) expect(moves).toContain(`x:type-${desk.facing}`);
  });

  it("can be reached from every desk", () => {
    for (const desk of desks) {
      for (const place of PLACES) {
        const spot = workSpot(place, points)!;
        expect(missedBy(desk, spot), `${desk.seatId} to ${place}`).toBeLessThan(64);
        const guest = guestPoint(place, points, desk);
        expect(missedBy(desk, guest), `${desk.seatId} to a guest at ${place}`).toBeLessThan(40);
      }
      for (const other of desks) {
        const guest = guestPoint("desk", points, other);
        expect(missedBy(desk, guest), `${desk.seatId} to ${other.seatId}`).toBeLessThan(40);
      }
    }
  });

  it("has three separate places for the helpers of each agent", () => {
    for (const spots of [helperSpots("SPY", []), helperSpots("EURO", []), helperSpots("EURO", desks)]) {
      const three = spots.slice(0, 3);
      expect(new Set(three.map(({ x, y }) => `${x} ${y}`)).size).toBe(3);
      for (const spot of three) {
        const feet = spot.seated ? { x: spot.x, y: spot.y + FEET } : spot;
        expect(missedBy(desks[0], feet), `${spot.x} ${spot.y}`).toBeLessThan(64);
      }
    }
  });
});

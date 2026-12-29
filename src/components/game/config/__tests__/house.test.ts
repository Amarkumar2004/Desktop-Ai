import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SPECIALIST_SECTIONS } from "@/data/specialists";
import { PF_PADDING } from "@/lib/constants";
import { Pathfinder } from "../../utils/Pathfinder";
import { makeWorkAnims } from "../animations";
import { cabinOf, guestStands, HOUSE, SEATS, type Point } from "../house";

const BLOCKS = HOUSE.blocks.map(([x, y, width, height]) => ({ x, y, width, height }));
const ways = new Pathfinder(HOUSE.width, HOUSE.height, BLOCKS, PF_PADDING);
/** From the middle of a character to the point that walks along the way. */
const BODY = 33.6;
const feetOf = ({ x, y }: Point) => ({ x, y: y + BODY });
const START = { x: 576, y: 340 };

/** How far from the place somebody has to stop who walks there from the corridor. */
function missedBy(to: Point): number {
  const end = ways.findPath(START.x, START.y, to.x, to.y)?.at(-1);
  return end ? Math.hypot(end.x - to.x, end.y - to.y) : Infinity;
}
const overlaps = (a: Point, b: Point, wide: number, high: number) =>
  Math.abs(a.x - b.x) < wide && Math.abs(a.y - b.y) < high;

describe("the house of Agent Town", () => {
  it("belongs to the pictures that lie beside it", () => {
    const hash = createHash("sha256");
    for (const name of ["house", "house-things"]) hash.update(readFileSync(`public/maps/${name}.png`));
    expect(HOUSE.version).toBe(hash.digest("hex").slice(0, 10));
    for (const [name] of HOUSE.things) if (name !== "cauldron") expect(HOUSE.frames[name], name).toBeDefined();
  });

  it("has one cabin for every department", () => {
    const sections = HOUSE.cabins.map(({ section }) => section);
    expect([...sections].sort()).toEqual(Object.keys(SPECIALIST_SECTIONS).sort());
    expect(cabinOf("design")?.section).toBe("design");
    for (const a of HOUSE.cabins) {
      for (const b of HOUSE.cabins) if (a !== b) expect(overlaps(a, b, a.width, a.height)).toBe(false);
    }
  });

  it("keeps the desks that the settings of the user know", () => {
    expect(SEATS.map(({ seatId, index }) => [seatId, index])).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => [`seat-${i}`, i]));
  });

  it("lets everybody reach every desk, every cabin and every place", () => {
    const { boss, seats, cabins, places, work } = HOUSE;
    // Whoever sits stands up beside the chair, so the way may end a little earlier.
    for (const seat of [boss, ...seats, ...cabins.map((cabin) => cabin.seat)]) {
      expect(missedBy(feetOf(seat)), `desk at ${seat.x},${seat.y}`).toBeLessThan(26);
    }
    for (const place of places) {
      const feet = place.seated ? feetOf(place) : place;
      expect(missedBy(feet), `${place.room} at ${place.x},${place.y}`).toBeLessThan(place.seated ? 34 : 12);
    }
    const guests = [...seats, ...cabins, ...Object.values(work)].flatMap((item) => item.guests);
    for (const stand of [...guests, ...Object.values(work)]) {
      expect(missedBy(stand), `${stand.x},${stand.y}`).toBeLessThan(12);
    }
    // And away from every chair again.
    for (const chair of [boss, ...seats, ...cabins.map((cabin) => cabin.seat), ...places.filter((place) => place.seated)]) {
      const { x, y } = feetOf(chair);
      const end = ways.findPath(x, y, START.x, START.y)?.at(-1);
      expect(end && Math.hypot(end.x - START.x, end.y - START.y), `chair at ${chair.x},${chair.y}`).toBeLessThan(20);
    }
  });

  it("gives everybody room", () => {
    const { places, seats, cabins, work } = HOUSE;
    const feet = places.map((place) => (place.seated ? feetOf(place) : place));
    feet.forEach((a, i) => feet.slice(i + 1).forEach((b) => expect(overlaps(a, b, 30, 20), `${a.x},${a.y}`).toBe(false)));
    for (const { guests } of [...seats, ...cabins, ...Object.values(work)]) {
      expect(guests.length).toBeGreaterThan(1);
      guests.forEach((a, i) => guests.slice(i + 1).forEach((b) => expect(overlaps(a, b, 20, 14)).toBe(false)));
    }
  });

  it("only asks for movements that the characters have", () => {
    const moves = makeWorkAnims("x").map(({ key }) => key);
    const { places, work, seats } = HOUSE;
    for (const { move, facing } of [...places, ...Object.values(work)]) {
      if (move) expect(moves).toContain(`x:${move}-${facing}`);
    }
    for (const { facing } of seats) expect(moves).toContain(`x:type-${facing}`);
  });

  it("knows where colleagues stand who bring something", () => {
    expect(guestStands("desk", "seat-0")).toBe(HOUSE.seats[0].guests);
    expect(guestStands("whiteboard", "seat-0")).toBe(HOUSE.work.whiteboard.guests);
    expect(guestStands("desk", "nobody")).toEqual([]);
  });
});

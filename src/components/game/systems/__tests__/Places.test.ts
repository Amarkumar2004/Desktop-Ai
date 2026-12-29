import { describe, expect, it } from "vitest";
import type { Place } from "../../config/house";
import { isIn, Places } from "../Places";

const place = (room: string, x: number): Place => ({ room, x, y: 0, facing: "down" });
const host = () => {
  const person = { status: "idle", away: false, isAtHomePose: () => !person.away };
  return person;
};

describe("places in the house for a free moment", () => {
  it("gives every chair to one person only and takes it back", () => {
    const places = new Places([place("cafe", 1), place("cafe", 2)]);
    const [a, b, c] = [{}, {}, {}];
    const taken = [places.take(a)?.x, places.take(b)?.x];
    expect(taken.sort()).toEqual([1, 2]);
    expect(places.take(c)).toBeNull();
    places.leave(a);
    expect(places.take(c)).not.toBeNull();
    // Nobody goes to the place again where they just were.
    expect(places.take(c)).toBeNull();
  });

  it("prefers the coffee shop, but not always", () => {
    const rooms = [place("cafe", 1), place("library", 2)];
    expect(new Places(rooms, () => 0).take({})?.room).toBe("cafe");
    expect(new Places(rooms, () => 0.99).take({})?.room).toBe("library");
  });

  it("only sends visitors to a leader who is in and free", () => {
    const [kanika, rishi] = [host(), host()];
    const places = new Places([]);
    places.addCabin(kanika, [place("design", 1), place("design", 2)]);
    expect(places.take(kanika)).toBeNull();
    expect(places.isVisited(kanika)).toBe(false);

    const visit = places.take(rishi)!;
    expect(visit.host).toBe(kanika);
    expect(places.isVisited(kanika)).toBe(true);
    expect(isIn(visit)).toBe(true);
    kanika.away = true;
    expect(isIn(visit)).toBe(false);
    places.leave(rishi);
    expect(places.isVisited(kanika)).toBe(false);
    expect(places.take(rishi)).toBeNull();
    kanika.away = false;
    kanika.status = "working";
    expect(places.take(rishi)).toBeNull();
  });
});

import type { Place } from "../config/house";

/** Somebody whom others can visit. */
export interface Host {
  isAtHomePose(): boolean;
  readonly status: string;
}

export interface FreePlace extends Place {
  /** The leader in whose cabin this is. */
  host?: Host;
}

/** How much people like each part of the house. The cabins of the others count as one. */
const LIKED: Record<string, number> = { cafe: 8, cabin: 5, corridor: 3, library: 3, lab: 2, office: 2 };

/** Who is where in a free moment, so that two never take the same chair. */
export class Places {
  private readonly all: FreePlace[];
  private readonly taken = new Map<FreePlace, object>();

  constructor(places: Place[], private readonly random: () => number = Math.random) {
    this.all = [...places];
  }

  /** The places beside the desk of a leader. Others come for a talk while the leader is in. */
  addCabin(host: Host, places: Place[]) {
    for (const place of places) this.all.push({ ...place, host });
  }

  /** Finds a free place for somebody, who gives back the last one. */
  take(who: object): FreePlace | null {
    const last = this.placeOf(who);
    this.leave(who);
    const rooms = new Map<string, FreePlace[]>();
    for (const place of this.all) {
      if (place === last || this.taken.has(place) || place.host === who || !isIn(place)) continue;
      const room = place.host ? "cabin" : place.room;
      rooms.set(room, [...(rooms.get(room) ?? []), place]);
    }
    const sum = [...rooms.keys()].reduce((total, room) => total + (LIKED[room] ?? 1), 0);
    let left = this.random() * sum;
    for (const [room, places] of rooms) {
      left -= LIKED[room] ?? 1;
      if (left >= 0) continue;
      const place = places[Math.floor(this.random() * places.length)];
      this.taken.set(place, who);
      return place;
    }
    return null;
  }

  leave(who: object) {
    const place = this.placeOf(who);
    if (place) this.taken.delete(place);
  }

  /** Somebody stands in the cabin or is on the way to it. It would be rude to leave now. */
  isVisited(host: object): boolean {
    return [...this.taken.keys()].some((place) => place.host === host);
  }

  private placeOf(who: object): FreePlace | null {
    for (const [place, person] of this.taken) if (person === who) return place;
    return null;
  }
}

/** False when the leader of this cabin is out or at work. Every other place is always open. */
export const isIn = ({ host }: FreePlace) => !host || (host.isAtHomePose() && host.status === "idle");

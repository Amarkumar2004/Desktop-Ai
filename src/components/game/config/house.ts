/**
 * The house of Agent Town: who sits where, and where people can go.
 * scripts/build-town-map.mjs writes the plan together with the two pictures of the house.
 */
import type { SpecialistSection } from "@/data/specialists";
import type { TeamPlace } from "@/lib/agentTeam/types";
import type { SeatDef } from "../utils/MapHelpers";
import type { Direction, WorkMove } from "./animations";
import plan from "./house.json";

export interface Point {
  x: number;
  y: number;
}

export interface Area extends Point {
  width: number;
  height: number;
}

/** A place to walk to. x and y are between the feet. */
export interface Stand extends Point {
  facing: Direction;
}

/** Somewhere to stay for a while. */
export interface Place extends Stand {
  room: string;
  move?: WorkMove;
  /** x and y are the exact pose on a chair then. */
  seated?: boolean;
}

/** Where one of the four agents does its work, and where colleagues stand who bring something. */
export interface WorkSpot extends Stand {
  move: WorkMove;
  guests: Stand[];
}

/** The room of a department. Its leader sits behind the desk. */
export interface CabinPlan extends Area {
  section: SpecialistSection;
  /** Middle of the upper edge of the sign. */
  sign: Point;
  seat: Point;
  guests: Stand[];
}

type Box = [x: number, y: number, width: number, height: number];

interface HousePlan {
  /** Changes with the pictures, so that a browser does not show old ones. */
  version: string;
  width: number;
  height: number;
  /** The house with a small edge. */
  view: Area;
  boss: Stand;
  work: Record<Exclude<TeamPlace, "desk">, WorkSpot>;
  cabins: CabinPlan[];
  seats: Array<{ seatId: string; guests: Stand[] } & Stand>;
  places: Place[];
  /** Left edge and lower end of each door. */
  doors: Array<[x: number, y: number]>;
  /** Things that hide whoever is behind them. `base` is the line on which they stand. */
  things: Array<[name: string, x: number, y: number, base: number]>;
  /** Where nobody can walk. */
  blocks: Box[];
  /** Where each thing is in the picture of the things. */
  frames: Record<string, Box>;
}

export const HOUSE = plan as unknown as HousePlan;

/** The desks of the team, in the form that the rest of the app knows. */
export const SEATS: SeatDef[] = HOUSE.seats.map(({ seatId, x, y, facing }, index) => ({ seatId, x, y, facing, index }));

/** The way from the middle of a character down to the line on which it stands. */
export const FEET = 44;

/** What stands further down in the picture is nearer and hides what is behind it. */
export const depthAt = (line: number) => 5 + line / 10_000;

export function cabinOf(section: SpecialistSection): CabinPlan | null {
  return HOUSE.cabins.find((cabin) => cabin.section === section) ?? null;
}

/** The place for a kind of work, or null for the own desk. */
export function workSpot(place: TeamPlace): WorkSpot | null {
  return place === "desk" ? null : HOUSE.work[place];
}

/** Where colleagues stand to hand something to an agent who works at this place. */
export function guestStands(place: TeamPlace, seatId: string): Stand[] {
  return workSpot(place)?.guests ?? HOUSE.seats.find((seat) => seat.seatId === seatId)?.guests ?? [];
}

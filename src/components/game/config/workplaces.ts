/**
 * Where on the office map the agents do each kind of work.
 * The places are named points of the map file, so they move along when the map is changed.
 */
import type { TeamAgentId, TeamPlace } from "@/lib/agentTeam/types";
import type { POIDef, SeatDef } from "../utils/MapHelpers";
import type { Direction, WorkMove } from "./animations";

export interface Point {
  x: number;
  y: number;
}

export interface WorkSpot extends Point {
  facing: Direction;
  move: WorkMove;
  /** x and y are the exact pose on a chair. Without it they are a point to walk up to. */
  seated?: boolean;
}

const PLACES: Record<
  Exclude<TeamPlace, "desk">,
  { point: string; facing: Direction; move: WorkMove; guest: Point }
> = {
  // Research: SPY reads in the library.
  bookshelf: { point: "Bookshelf 4", facing: "down", move: "read", guest: { x: -64, y: 60 } },
  // Analysis: EURO compares designs at the board with the chart.
  whiteboard: { point: "Whiteboard 2", facing: "up", move: "write", guest: { x: 60, y: 70 } },
  // Testing: SUSI tries out the result in the workshop.
  workbench: { point: "Workbench1", facing: "left", move: "try", guest: { x: 100, y: -40 } },
};

/** The point beside a desk where a colleague stands who brings something. */
const DESK_GUEST: Point = { x: 52, y: 44 };

/** The place for a kind of work, or null for the own desk. */
export function workSpot(place: TeamPlace, points: POIDef[]): WorkSpot | null {
  if (place === "desk") return null;
  const { point, facing, move } = PLACES[place];
  const at = points.find((item) => item.name === point);
  return at ? { x: at.x, y: at.y, facing, move } : null;
}

/** Where a colleague stands to hand something to an agent who works at this place. */
export function guestPoint(place: TeamPlace, points: POIDef[], desk: Point): Point {
  const spot = workSpot(place, points);
  if (!spot || place === "desk") return { x: desk.x + DESK_GUEST.x, y: desk.y + DESK_GUEST.y };
  const { guest } = PLACES[place];
  return { x: spot.x + guest.x, y: spot.y + guest.y };
}

/** Two chairs and the rug of the library. */
const READING_PLACES: WorkSpot[] = [
  { x: 850, y: 514, facing: "right", move: "sit", seated: true },
  { x: 1087, y: 516, facing: "right", move: "sit", seated: true },
  { x: 1104, y: 372, facing: "down", move: "read" },
];

/** Places around the two whiteboards, for when no desk is free. */
const BOARD_PLACES: WorkSpot[] = [
  { x: 336, y: 270, facing: "up", move: "write" },
  { x: 690, y: 420, facing: "down", move: "read" },
  { x: 470, y: 280, facing: "down", move: "read" },
];

/** Where the helpers of an agent work: in the library for research, at the free desks for designs. */
export function helperSpots(lead: TeamAgentId, freeDesks: SeatDef[]): WorkSpot[] {
  if (lead !== "EURO") return READING_PLACES;
  const desks = freeDesks.map(({ x, y, facing }): WorkSpot => ({ x, y, facing, move: "type", seated: true }));
  return [...desks, ...BOARD_PLACES];
}

/** Gives each of the four agents a desk in Agent Town. */
import { WORKER_SPRITES } from '@/components/game/config/animations';
import type { SeatState } from '@/types/game';
import { TEAM_AGENT_IDS, TEAM_AGENTS, type TeamAgentId } from './types';

/** The agents in the order of the desks on the map. */
const DESK_ORDER: TeamAgentId[] = ['SPY', 'EURO', 'LEX', 'SUSI'];

/** Names and roles that the town gives a seat by itself. Any other text was typed in by the user and is kept. */
const GIVEN_NAME = /^(?:alice|bob|carol|dave|seat \d+)?$/i;
const GIVEN_ROLE = /^(?:worker|agent|independent agent)?$/i;

/** Which of the four agents sits here, if any. */
export function agentOfSeat(seat: Pick<SeatState, 'label' | 'roleTitle' | 'assigned' | 'agentConfig'>): TeamAgentId | null {
  if (!seat.assigned) return null;
  const names = [seat.label, seat.roleTitle, seat.agentConfig?.identity?.name, seat.agentConfig?.agentId]
    .map((name) => name?.trim().toUpperCase());
  return TEAM_AGENT_IDS.find((id) => names.includes(id)) ?? null;
}

/** Makes sure that all four agents have a desk. Seats with a name of the user's own stay as they are. */
export function seatTeam(seats: SeatState[]): SeatState[] {
  const desks = new Map<string, TeamAgentId>();
  const seated = new Set<TeamAgentId>();
  for (const seat of seats) {
    const agent = agentOfSeat(seat);
    if (!agent || seated.has(agent)) continue;
    desks.set(seat.seatId, agent);
    seated.add(agent);
  }
  const isFree = (seat: SeatState) => !desks.has(seat.seatId) && (!seat.assigned || GIVEN_NAME.test(seat.label.trim()));
  for (const [index, agent] of DESK_ORDER.entries()) {
    if (seated.has(agent)) continue;
    const seat = [...seats.slice(index, index + 1), ...seats].find(isFree);
    if (seat) desks.set(seat.seatId, agent);
  }
  return seats.map((seat) => {
    const agent = desks.get(seat.seatId);
    if (!agent) return seat;
    const look = WORKER_SPRITES[DESK_ORDER.indexOf(agent)];
    return {
      ...seat,
      assigned: true,
      label: GIVEN_NAME.test(seat.label.trim()) || !seat.assigned ? agent : seat.label,
      roleTitle: GIVEN_ROLE.test(seat.roleTitle?.trim() ?? '') ? TEAM_AGENTS[agent].role : seat.roleTitle,
      spriteKey: seat.spriteKey ?? look.key,
      spritePath: seat.spritePath ?? look.path,
    };
  });
}

/** The colour of each agent on the dark background of the town. */
export const AGENT_COLOUR: Record<TeamAgentId, string> = { SUSI: '#6ea8ff', SPY: '#f6bd4a', EURO: '#4ade9c', LEX: '#b79cff' };

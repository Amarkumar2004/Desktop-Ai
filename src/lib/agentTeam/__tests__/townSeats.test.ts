import { describe, expect, it } from 'vitest';
import type { SeatState } from '@/types/game';
import { agentOfSeat, seatTeam } from '../townSeats';

const seat = (index: number, change: Partial<SeatState> = {}) => ({
  seatId: `seat-${index}`, label: `Seat ${index + 1}`, seatType: 'worker', assigned: false, status: 'empty', ...change,
} as SeatState);
const names = (seats: SeatState[]) => seats.map((item) => item.assigned ? item.label : null);

describe('desks of the agent team', () => {
  it('gives all four agents a desk in a new office', () => {
    const office = ['Alice', 'Bob', 'Carol', 'Dave'].map((label, index) => seat(index, { label, assigned: true, roleTitle: 'Worker', spriteKey: 'mine' }));
    const seats = seatTeam([...office, seat(4), seat(5)]);
    expect(names(seats)).toEqual(['SPY', 'EURO', 'LEX', 'SUSI', null, null]);
    expect(seats[0]).toMatchObject({ roleTitle: 'Research', spriteKey: 'mine', seatType: 'worker' });
  });

  it('keeps names and roles that the user typed in, and takes free desks instead', () => {
    const seats = seatTeam([
      seat(0, { label: 'Ravi', assigned: true, roleTitle: 'Designer', spriteKey: 'a' }),
      seat(1, { label: 'Lex', assigned: true, roleTitle: 'Coder' }),
      seat(2), seat(3), seat(4),
    ]);
    expect(names(seats)).toEqual(['Ravi', 'Lex', 'SPY', 'EURO', 'SUSI']);
    expect(seats[0]).toMatchObject({ label: 'Ravi', roleTitle: 'Designer' });
    expect(seats[1]).toMatchObject({ label: 'Lex', roleTitle: 'Coder' });
    expect(seats.map(agentOfSeat)).toEqual([null, 'LEX', 'SPY', 'EURO', 'SUSI']);
    expect(seats.every((item) => !item.assigned || item.spriteKey)).toBe(true);
  });

  it('does not change an office where the team already sits', () => {
    const office = ['SUSI', 'LEX', 'SPY', 'EURO'].map((label, index) => seat(index, { label, assigned: true, roleTitle: 'Boss of all', spriteKey: 'x', spritePath: 'y' }));
    expect(seatTeam(office)).toEqual(office);
  });

  it('knows an agent by its name, its role or its gateway agent, but only on a taken seat', () => {
    expect(agentOfSeat(seat(0, { assigned: true, label: ' euro ' }))).toBe('EURO');
    expect(agentOfSeat(seat(0, { assigned: true, agentConfig: { agentId: 'spy' } as SeatState['agentConfig'] }))).toBe('SPY');
    expect(agentOfSeat(seat(0, { label: 'SUSI' }))).toBeNull();
    expect(agentOfSeat(seat(0, { assigned: true, label: 'Spyros' }))).toBeNull();
  });
});

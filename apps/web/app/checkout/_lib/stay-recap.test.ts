import { describe, expect, test } from 'bun:test';
import { AGE_RANGES } from '@openbookings/pricing';
import { recapParty, recapRooms, stayDates } from './stay-recap';

const room = (roomName: string, adults: number, children = 0, infants = 0) => ({
  roomName,
  roomType: null,
  adults,
  children,
  infants,
});

describe('stayDates', () => {
  test('weekday, day and month on both sides', () => {
    expect(stayDates(new Date('2027-01-04T00:00:00Z'), new Date('2027-01-07T00:00:00Z'), '2027-01-01')).toBe(
      'Mon 4 Jan – Thu 7 Jan',
    );
  });

  test('across a year: the year on both sides', () => {
    expect(stayDates(new Date('2026-12-31T00:00:00Z'), new Date('2027-01-02T00:00:00Z'), '2026-12-16')).toBe(
      'Thu 31 Dec 2026 – Sat 2 Jan 2027',
    );
  });
});

describe('recapRooms', () => {
  test('every room, in order, a repeated room twice', () => {
    expect(recapRooms([room('Canal View Double', 2), room('Classic Double', 1), room('Classic Double', 1)])).toBe(
      'Canal View Double, Classic Double, Classic Double'
    );
  });

  test('adds the type when the name lacks it', () => {
    expect(recapRooms([{ ...room('Garden', 2), roomType: 'Suite' }])).toBe('Garden Suite');
  });
});

describe('recapParty', () => {
  test('sums the party across rooms', () => {
    expect(recapParty([room('A', 2, 1), room('B', 1, 0, 1)])).toBe(
      `3 adults, 1 child, ${AGE_RANGES.children}, 1 infant, ${AGE_RANGES.infants}`
    );
  });
});

import { describe, expect, test } from 'bun:test';
import { findGuestBookingId, readBookingPath } from './load';

const ID = '5eed4001-0000-4000-8000-000000000001';

describe('readBookingPath', () => {
  test('a booking id is loaded as it is', () => expect(readBookingPath(ID)).toEqual({ kind: 'id', id: ID }));

  test('the reference the guest sees is looked up by its 8 characters', () => {
    expect(readBookingPath('OB-5EED-4001')).toEqual({ kind: 'reference', reference: '5eed4001' });
    expect(readBookingPath('5eed4001')).toEqual({ kind: 'reference', reference: '5eed4001' });
    expect(readBookingPath('OB%205EED%204001')).toEqual({ kind: 'reference', reference: '5eed4001' });
  });

  test('an id typed in capitals or without dashes is looked up, then redirected to the real one', () => {
    expect(readBookingPath(ID.toUpperCase())).toEqual({ kind: 'reference', reference: ID });
    expect(readBookingPath(ID.replace(/-/g, ''))).toEqual({ kind: 'reference', reference: ID });
  });

  test('anything else is not a booking', () => {
    for (const raw of ['nope', '5eed400', 'OB-5EED-40011', '%', '../admin', '']) {
      expect(readBookingPath(raw)).toEqual({ kind: 'invalid' });
    }
  });
});

describe('findGuestBookingId', () => {
  test("asks for the signed-in guest's own booking only, never a pending one", async () => {
    let seen: { sql: string; values: unknown[] } | null = null;
    const id = await findGuestBookingId('5eed4001', 'guest-1', async (sql, values) => {
      seen = { sql, values };
      return [{ id: ID }];
    });
    expect(id).toBe(ID);
    expect(seen!.values).toEqual(['5eed4001', 'guest-1']);
    expect(seen!.sql).toContain('b.user_id = $2');
    expect(seen!.sql).toContain("b.status <> 'pending'");
  });

  test('no row is no booking', async () =>
    expect(await findGuestBookingId('5eed4001', 'guest-1', async () => [])).toBeNull());
});

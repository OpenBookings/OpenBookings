import { describe, expect, test } from 'bun:test';
import { allowLogin } from './login';

const answer = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const config = { secret: 'secret', hostnames: 'openbookings.co', log: () => {} };
const solved = answer({ success: true, action: 'login', hostname: 'openbookings.co' });
const down = answer({}, 500);

describe('allowLogin, enforced', () => {
  const enforced = { ...config, enforced: true };

  test('a solved token passes; none, a refused one, or one from checkout does not', async () => {
    expect(await allowLogin('token', null, 'web', { ...enforced, fetchFn: solved })).toBe(true);
    expect(await allowLogin(undefined, null, 'web', { ...enforced, fetchFn: solved })).toBe(false);
    expect(await allowLogin('token', null, 'web', { ...enforced, fetchFn: answer({ success: false }) })).toBe(false);
    const checkout = answer({ success: true, action: 'checkout', hostname: 'openbookings.co' });
    expect(await allowLogin('token', null, 'web', { ...enforced, fetchFn: checkout })).toBe(false);
  });

  test('an outage at Cloudflare or a missing setup locks nobody out', async () => {
    expect(await allowLogin('token', null, 'web', { ...enforced, fetchFn: down })).toBe(true);
    expect(await allowLogin(undefined, null, 'web', { ...enforced, secret: undefined })).toBe(true);
  });
});

describe('allowLogin, log only', () => {
  test('lets everyone through and logs the outcome, without the IP address', async () => {
    const lines: string[] = [];
    const deps = { ...config, enforced: false, log: (line: string) => void lines.push(line), fetchFn: solved };
    expect(await allowLogin(undefined, '203.0.113.7', 'business', deps)).toBe(true);
    expect(await allowLogin('token', '203.0.113.7', 'business', deps)).toBe(true);
    expect(lines).toEqual([
      '[login-turnstile] app=business outcome=missing enforced=false',
      '[login-turnstile] app=business outcome=passed enforced=false',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { DriveClient, DriveError } from './client';

const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function client(responses: Response[]) {
  const waits: number[] = [];
  let calls = 0;
  const fetchImpl = (async () => responses[Math.min(calls++, responses.length - 1)].clone()) as typeof fetch;
  return { waits, calls: () => calls, c: new DriveClient(async () => 't', fetchImpl, async (ms) => void waits.push(ms)) };
}

describe('retry with backoff', () => {
  it('retries a 429 and succeeds, waiting longer each time', async () => {
    const { c, waits, calls } = client([res(429), res(503), res(200, { id: 'x', name: 'n', mimeType: 'm' })]);
    expect((await c.getFile('x')).id).toBe('x');
    expect(calls()).toBe(3);
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBeGreaterThan(waits[0]);
  });
  it('retries a 403 only when it is a rate limit', async () => {
    const rate = res(403, { error: { errors: [{ reason: 'userRateLimitExceeded' }], message: 'slow down' } });
    const a = client([rate, res(200, { id: 'x', name: 'n', mimeType: 'm' })]);
    expect((await a.c.getFile('x')).id).toBe('x');
    const denied = client([res(403, { error: { errors: [{ reason: 'forbidden' }], message: 'no' } })]);
    await expect(denied.c.getFile('x')).rejects.toThrow('Drive API 403: no');
    expect(denied.calls()).toBe(1);
  });
  it('honours Retry-After and gives up after a few tries with the real error', async () => {
    const a = client([res(429, {}, { 'Retry-After': '7' }), res(200, { id: 'x', name: 'n', mimeType: 'm' })]);
    await a.c.getFile('x');
    expect(a.waits).toEqual([7000]);
    const dead = client([res(500, { error: { message: 'boom' } })]);
    await expect(dead.c.getFile('x')).rejects.toBeInstanceOf(DriveError);
    expect(dead.calls()).toBe(6);
  });
  it('does not retry a network failure (offline handling stays with the sync engine)', async () => {
    let n = 0;
    const c = new DriveClient(async () => 't', (async () => { n++; throw new TypeError('Failed to fetch'); }) as typeof fetch, async () => {});
    await expect(c.getFile('x')).rejects.toBeInstanceOf(TypeError);
    expect(n).toBe(1);
  });
  it('retries downloads too', async () => {
    const { c, calls } = client([res(503), new Response('hello', { status: 200 })]);
    expect(await c.downloadText('x')).toBe('hello');
    expect(calls()).toBe(2);
  });
});

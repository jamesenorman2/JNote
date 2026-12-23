import { describe, expect, it, vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { googleEmail, handleClaude, validateRequest, type ProxyDeps } from './_proxy.js';

const env = { ANTHROPIC_API_KEY: 'k', ALLOWED_EMAIL: 'Me@Example.com' };
const reply = { id: 'm1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn' } as unknown as Anthropic.Message;
const deps = (email: string | null = 'me@example.com'): ProxyDeps & { create: ReturnType<typeof vi.fn> } => ({
  emailFor: vi.fn(async () => email),
  create: vi.fn(async () => reply),
});
const post = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer t' }) =>
  new Request('https://x/api/claude', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const ok = { messages: [{ role: 'user', content: 'hello' }] };

describe('claude proxy', () => {
  it('refuses to run unconfigured (fails closed)', async () => {
    expect((await handleClaude(post(ok), { ANTHROPIC_API_KEY: 'k' }, deps())).status).toBe(503);
    expect((await handleClaude(post(ok), { ALLOWED_EMAIL: 'a@b.c' }, deps())).status).toBe(503);
  });
  it('rejects wrong method, missing token, invalid token and the wrong account', async () => {
    expect((await handleClaude(new Request('https://x', { method: 'GET' }), env, deps())).status).toBe(405);
    expect((await handleClaude(post(ok, {}), env, deps())).status).toBe(401);
    expect((await handleClaude(post(ok), env, deps(null))).status).toBe(401);
    const d = deps('stranger@example.com');
    expect((await handleClaude(post(ok), env, d)).status).toBe(403);
    expect(d.create).not.toHaveBeenCalled();
  });
  it('forwards a valid request with the server-chosen model and a capped max_tokens', async () => {
    const d = deps();
    const res = await handleClaude(post({ ...ok, model: 'claude-haiku-5-5', max_tokens: 999999, system: 'sys' }), env, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 'm1' });
    const sent = d.create.mock.calls[0][0];
    expect(sent.model).toBe('claude-opus-5-5'); // the browser's model field is ignored
    expect(sent.max_tokens).toBe(8000);
    expect(sent.system).toBe('sys');
    expect(sent.output_config).toEqual({ effort: 'medium' });
    expect('temperature' in sent).toBe(false);
  });
  it('takes the model from CLAUDE_MODEL', async () => {
    const d = deps();
    await handleClaude(post(ok), { ...env, CLAUDE_MODEL: 'claude-sonnet-5-5' }, d);
    expect(d.create.mock.calls[0][0].model).toBe('claude-sonnet-5-5');
  });
  it('validates the body', () => {
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({})).toMatch(/messages/);
    expect(validateRequest({ messages: [{ role: 'system', content: 'x' }] })).toMatch(/role/);
    expect(validateRequest({ ...ok, effort: 'max' })).toMatch(/effort/);
    expect(validateRequest({ ...ok, tools: [{ type: 'web_search_20260209', name: 'web_search', input_schema: {} }] })).toMatch(/custom/);
    expect(validateRequest({ ...ok, tools: [{ name: 't', description: 'd', input_schema: { type: 'object' } }] })).toBeNull();
  });
  it('returns 400 for bad JSON and bad shapes without calling Claude', async () => {
    const d = deps();
    expect((await handleClaude(post('{nope'), env, d)).status).toBe(400);
    expect((await handleClaude(post({ messages: [] }), env, d)).status).toBe(400);
    expect(d.create).not.toHaveBeenCalled();
  });
  it('does not leak failures as success', async () => {
    const d = deps();
    d.create.mockRejectedValueOnce(new Error('network'));
    expect((await handleClaude(post(ok), env, d)).status).toBe(502);
    d.emailFor = vi.fn(async () => { throw new Error('google down'); });
    expect((await handleClaude(post(ok), env, d)).status).toBe(502);
  });
});

describe('googleEmail', () => {
  const fetchWith = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('reads the account email from Drive', async () => {
    expect(await googleEmail('t', fetchWith(200, { user: { emailAddress: 'me@example.com' } }))).toBe('me@example.com');
  });
  it('returns null for a rejected token and throws for outages', async () => {
    expect(await googleEmail('t', fetchWith(401))).toBeNull();
    await expect(googleEmail('t', fetchWith(500))).rejects.toThrow();
  });
});

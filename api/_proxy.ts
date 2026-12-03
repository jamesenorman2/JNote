/**
 * The only server-side code in JNote: a locked-down proxy to the Claude Messages API.
 * The browser sends its Google access token; we accept it only if it belongs to the one allowed account,
 * then forward a validated request using the Claude key that lives in Vercel's environment (never in the browser).
 */
import Anthropic from '@anthropic-ai/sdk';

export interface ProxyEnv {
  ANTHROPIC_API_KEY?: string;
  /** The Google account allowed to use the proxy. Unset = proxy refuses everything. */
  ALLOWED_EMAIL?: string;
  CLAUDE_MODEL?: string;
}

export interface ProxyDeps {
  /** Email of the Google account that owns `token`, or null if the token is not valid. */
  emailFor(token: string): Promise<string | null>;
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const MAX_TOKENS_CAP = 8000;
const MAX_MESSAGES = 120;
const MAX_TOOLS = 12;
const MAX_BYTES = 3_500_000; // Vercel rejects bodies over 4.5 MB

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (status: number, message: string) => json(status, { error: { message } });

export interface ClaudeRequest {
  system?: string;
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  max_tokens?: number;
  effort?: 'low' | 'medium' | 'high';
}

/** Check the shape of a request body. Returns an error message, or null when it is acceptable. */
export function validateRequest(b: unknown): string | null {
  if (!b || typeof b !== 'object') return 'Body must be a JSON object';
  const r = b as Record<string, unknown>;
  if (!Array.isArray(r.messages) || r.messages.length === 0 || r.messages.length > MAX_MESSAGES) return 'messages must be a non-empty array (at most 120)';
  for (const m of r.messages) {
    const mm = m as Record<string, unknown>;
    if (!mm || (mm.role !== 'user' && mm.role !== 'assistant') || (typeof mm.content !== 'string' && !Array.isArray(mm.content))) return 'Each message needs role user|assistant and content';
  }
  if (r.system !== undefined && typeof r.system !== 'string') return 'system must be a string';
  if (r.max_tokens !== undefined && (typeof r.max_tokens !== 'number' || r.max_tokens < 1)) return 'max_tokens must be a positive number';
  if (r.effort !== undefined && !['low', 'medium', 'high'].includes(r.effort as string)) return 'effort must be low, medium or high';
  if (r.tools !== undefined) {
    if (!Array.isArray(r.tools) || r.tools.length > MAX_TOOLS) return 'tools must be an array (at most 12)';
    for (const t of r.tools) {
      const tt = t as Record<string, unknown>;
      // Only plain custom tools: server tools (web search, code execution…) would run, and bill, on Anthropic's side.
      if (!tt || typeof tt.name !== 'string' || typeof tt.input_schema !== 'object' || (tt.type !== undefined && tt.type !== 'custom')) return 'Only custom tools (name, description, input_schema) are allowed';
    }
  }
  return null;
}

export async function handleClaude(request: Request, env: ProxyEnv, deps: ProxyDeps): Promise<Response> {
  if (request.method !== 'POST') return fail(405, 'POST only');
  if (!env.ALLOWED_EMAIL || !env.ANTHROPIC_API_KEY) return fail(503, 'The AI function is not configured: set ANTHROPIC_API_KEY and ALLOWED_EMAIL in Vercel.');

  const auth = request.headers.get('authorization') ?? '';
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1];
  if (!token) return fail(401, 'Sign in first');
  let email: string | null;
  try {
    email = await deps.emailFor(token);
  } catch {
    return fail(502, 'Could not check your Google sign-in');
  }
  if (!email) return fail(401, 'Google did not accept this sign-in');
  if (email.toLowerCase() !== env.ALLOWED_EMAIL.trim().toLowerCase()) return fail(403, 'This account is not allowed to use JNote AI');

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) return fail(413, 'Request too large');
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return fail(413, 'Request too large');
    body = JSON.parse(text);
  } catch {
    return fail(400, 'Body is not valid JSON');
  }
  const bad = validateRequest(body);
  if (bad) return fail(400, bad);
  const req = body as ClaudeRequest;

  try {
    const message = await deps.create({
      model: env.CLAUDE_MODEL?.trim() || DEFAULT_MODEL, // chosen here, never by the browser
      max_tokens: Math.min(req.max_tokens ?? 4000, MAX_TOKENS_CAP),
      messages: req.messages,
      ...(req.system ? { system: req.system } : {}),
      ...(req.tools?.length ? { tools: req.tools } : {}),
      output_config: { effort: req.effort ?? 'medium' },
    });
    return json(200, message);
  } catch (e) {
    if (e instanceof Anthropic.APIError) return fail(e.status && e.status >= 400 ? (e.status === 401 ? 502 : e.status) : 502, `Claude: ${e.message}`);
    return fail(502, 'Could not reach Claude');
  }
}

/** Who owns this Google access token? Asking Drive works with JNote's existing scope (no extra "email" permission needed). */
export async function googleEmail(token: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const r = await fetchImpl('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { authorization: `Bearer ${token}` } });
  if (r.status === 401 || r.status === 403) return null;
  if (!r.ok) throw new Error(`Google answered ${r.status}`);
  return ((await r.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? null;
}

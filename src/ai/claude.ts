import type Anthropic from '@anthropic-ai/sdk';

export type ClaudeRequest = {
  system?: string;
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  max_tokens?: number;
  effort?: 'low' | 'medium' | 'high';
};
export type SendFn = (req: ClaudeRequest, signal?: AbortSignal) => Promise<Anthropic.Message>;

export class ClaudeError extends Error {}

/** Talks to JNote's own /api/claude function with the Google sign-in token; the Claude key never reaches the browser. */
export function makeSend(getToken: () => Promise<string>, endpoint = '/api/claude'): SendFn {
  return async (req, signal) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ClaudeError('You are offline. AI needs a connection.');
    let token: string;
    try {
      token = await getToken();
    } catch {
      throw new ClaudeError('Sign in again to use AI.');
    }
    let res: Response;
    try {
      res = await fetch(endpoint, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(req) });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ClaudeError('Could not reach the AI service.');
    }
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
    if (!res.ok) {
      const msg = (data as { error?: { message?: string } } | undefined)?.error?.message;
      if (res.status === 404) throw new ClaudeError('The AI function is not deployed here (it only exists on the Vercel site).');
      throw new ClaudeError(msg ?? `AI request failed (${res.status})`);
    }
    return data as Anthropic.Message;
  };
}

export const textOf = (m: { content: Anthropic.ContentBlock[] | Anthropic.ContentBlockParam[] | string }): string =>
  typeof m.content === 'string'
    ? m.content
    : (m.content as Array<{ type: string; text?: string }>).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');

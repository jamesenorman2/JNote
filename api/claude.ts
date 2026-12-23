import Anthropic from '@anthropic-ai/sdk';
import { googleEmail, handleClaude, type ProxyEnv } from './_proxy.js';

export async function POST(request: Request): Promise<Response> {
  const env = process.env as ProxyEnv;
  // Stay under Vercel's 60 s limit so a slow call fails with a readable message instead of a platform error page.
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? 'unset', timeout: 50_000, maxRetries: 0 });
  return handleClaude(request, env, {
    emailFor: (token) => googleEmail(token),
    create: (params) => client.messages.create(params),
  });
}

export function GET(): Response {
  return new Response('POST only', { status: 405 });
}

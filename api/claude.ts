import Anthropic from '@anthropic-ai/sdk';
import { googleEmail, handleClaude, type ProxyEnv } from './_proxy';

export async function POST(request: Request): Promise<Response> {
  const env = process.env as ProxyEnv;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? 'unset' });
  return handleClaude(request, env, {
    emailFor: (token) => googleEmail(token),
    create: (params) => client.messages.create(params),
  });
}

export function GET(): Response {
  return new Response('POST only', { status: 405 });
}

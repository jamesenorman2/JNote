import { token } from '../_auth.js';
import { deps, env } from './_env.js';

export function POST(request: Request): Promise<Response> {
  return token(request, env(), deps());
}

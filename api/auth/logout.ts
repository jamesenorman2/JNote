import { logout } from '../_auth.js';
import { deps, env } from './_env.js';

export function POST(request: Request): Promise<Response> {
  return logout(request, env(), deps());
}

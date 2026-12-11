import { logout } from '../_auth';
import { deps, env } from './_env';

export function POST(request: Request): Promise<Response> {
  return logout(request, env(), deps());
}

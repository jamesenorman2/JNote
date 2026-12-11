import { token } from '../_auth';
import { deps, env } from './_env';

export function POST(request: Request): Promise<Response> {
  return token(request, env(), deps());
}

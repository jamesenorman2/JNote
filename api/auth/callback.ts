import { callback } from '../_auth.js';
import { deps, env } from './_env.js';

export function GET(request: Request): Promise<Response> {
  return callback(request, env(), deps());
}

import { callback } from '../_auth';
import { deps, env } from './_env';

export function GET(request: Request): Promise<Response> {
  return callback(request, env(), deps());
}

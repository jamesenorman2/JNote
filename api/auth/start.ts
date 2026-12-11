import { start } from '../_auth';
import { env } from './_env';

export function GET(request: Request): Response {
  return start(request, env());
}

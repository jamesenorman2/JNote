import { start } from '../_auth.js';
import { env } from './_env.js';

export function GET(request: Request): Response {
  return start(request, env());
}

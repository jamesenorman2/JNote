import { logout } from '../_auth.js';

export function POST(request: Request): Promise<Response> {
  return logout(request);
}

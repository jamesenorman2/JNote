import { googleEmail } from '../_proxy.js';
import { googleDeps, type AuthDeps, type AuthEnv } from '../_auth.js';

export const env = () => process.env as AuthEnv;
export const deps = (): AuthDeps => ({ ...googleDeps(), emailFor: (t) => googleEmail(t) });

import { googleEmail } from '../_proxy';
import { googleDeps, type AuthDeps, type AuthEnv } from '../_auth';

export const env = () => process.env as AuthEnv;
export const deps = (): AuthDeps => ({ ...googleDeps(), emailFor: (t) => googleEmail(t) });

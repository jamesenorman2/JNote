import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Vercel runs these files with plain Node, which needs the .js ending on relative imports.
it('relative imports in api/ end in .js', () => {
  const files = readdirSync('api', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  expect(files.length).toBeGreaterThan(5);
  const bad = files.flatMap((f) =>
    [...readFileSync(join('api', f), 'utf8').matchAll(/from\s+'(\.[^']*)'/g)].filter((m) => !m[1].endsWith('.js')).map((m) => `${f}: ${m[1]}`));
  expect(bad).toEqual([]);
});

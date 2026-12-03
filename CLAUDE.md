# JNote: working notes for Claude

- Brief: `docs/BRIEF.md` (scope, storage layout, phases). Google setup: `docs/SETUP-GOOGLE.md`.
- Stack: React + TypeScript + Vite installable web app; Drive v3 via `src/drive/client.ts`.
- Drive location: `My Drive/0 - Ai Brain/JNote` (configurable via `VITE_JNOTE_*` env vars).

## Workflow (agreed with James)
- Develop on a `claude/*` branch; each push gets a Vercel preview.
- **When `npm test` and `npm run build` pass, merge to `main` and push without asking.**
  `main` is the Vercel production branch (https://jnote-omega.vercel.app).
- Never merge to `main` with failing tests or build.

## Commands
- `npm run dev` / `npm test` / `npm run build`

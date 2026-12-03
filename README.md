# JNote

A personal OneNote replacement: an installable web app (PC, phone, tablet) that stores every note as
Markdown in Google Drive under `0 - Ai Brain/JNote`. See [docs/BRIEF.md](docs/BRIEF.md) for the full brief.

**Status:** Phase 0 (sign-in, Drive folder setup, folder listing). Live at https://jnote-omega.vercel.app

## Develop
```bash
npm install
cp .env.example .env.local   # then fill in VITE_GOOGLE_CLIENT_ID (docs/SETUP-GOOGLE.md)
npm run dev                  # http://localhost:5173
npm test
npm run build
```

## Layout
- `src/auth/google.ts`: Google sign-in (Google Identity Services, token model, full Drive scope)
- `src/drive/client.ts`: minimal Drive v3 client
- `src/drive/bootstrap.ts`: finds or creates `0 - Ai Brain/JNote` and its standard subfolders
- `src/ui/`: React UI
- `docs/`: brief and setup guides

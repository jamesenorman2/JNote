# Setting up the AI features (one-time)

"Ask my notes" and the page AI (tidy, summarise, action items, tags) call Claude through a small function on
Vercel (`api/claude.ts`). The Claude key lives only in Vercel's settings; the browser never sees it. The function
only answers requests signed in as **your** Google account.

## 1. Get a Claude API key
Create an API key in the Anthropic Console (console.anthropic.com → API keys). AI use is billed to that account
by usage; set a monthly spend limit there if you want a ceiling.

## 2. Add three variables in Vercel
Vercel dashboard → the `jnote` project → Settings → Environment Variables (Production):

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | the key from step 1 (mark it Sensitive) |
| `ALLOWED_EMAIL` | the Google account you sign in to JNote with |
| `CLAUDE_MODEL` | optional. Default `claude-opus-5-5`. `claude-sonnet-5-5` is cheaper and still good for notes |

Then redeploy (Deployments → the latest → Redeploy) so the function picks them up. Until both required
variables exist the function answers "not configured" and nothing is sent to Claude.

## 3. Try it
Open https://jnote-omega.vercel.app, press **Ask**, and ask something your notes can answer. Every answer links
the pages it used. On a page, the **AI** button in the page bar offers Tidy up, Summarise, Action items and Suggest tags.

## What is sent where
- Each question sends your question plus whichever pages Claude chooses to read (their text) to Anthropic via the function. Nothing is stored by JNote on the server.
- The function checks the Google token with Drive, compares the account with `ALLOWED_EMAIL`, caps the size of a request, chooses the model itself, and refuses any tool that would run on Anthropic's side.
- AI only ever *proposes* changes. Edits and new pages appear as a before/after comparison and are written only when you press Accept or Apply. An applied edit is an ordinary edit, so page history can undo it.

## Local development
`npm run dev` does not run the function (Vite only serves the app), so AI shows "not deployed here". To try it
locally use `vercel dev` with the same variables in `.env.local`, or test on the deployed site.

# Google Cloud setup (one-off, ~15 minutes)

JNote signs in with Google and reads/writes `My Drive/0 - Ai Brain/JNote`. Google needs a
"project" that identifies the app. Do this once, signed in as the Google account that owns your Drive.

## 1. Create the project
1. Open <https://console.cloud.google.com/projectcreate>.
2. Project name: **JNote** → **Create**. Make sure it's selected in the top bar afterwards.

## 2. Turn on the Drive API
1. Open <https://console.cloud.google.com/apis/library/drive.googleapis.com>.
2. Click **Enable**.

## 3. Set up the sign-in screen
1. Open <https://console.cloud.google.com/auth/overview> → **Get started**.
2. App name **JNote**, support email = your Gmail → **Next**.
3. Audience: **External** → **Next**. Contact email: your Gmail → **Next** → agree → **Create**.
4. Go to **Audience** → under *Test users* click **Add users** → add your Gmail → **Save**.
   (Leave publishing status as **Testing**. Only you can sign in, which is what we want.)
5. Go to **Data Access** → **Add or remove scopes** → tick
   `https://www.googleapis.com/auth/drive` (*See, edit, create and delete all of your Google Drive files*)
   → **Update** → **Save**.

## 4. Create the sign-in credential
1. Open <https://console.cloud.google.com/auth/clients> → **Create client**.
2. Application type: **Web application**. Name: `JNote web`.
3. **Authorised JavaScript origins**, add both:
   - `http://localhost:5173` (local development)
   - your Vercel address, e.g. `https://jnote-xxxx.vercel.app` (Claude will give you the exact one)
4. Leave *Authorised redirect URIs* empty → **Create**.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). It's not a secret, so it's safe to paste into chat.

## 5. Hand it over
Send the Client ID to Claude. It goes into Vercel as `VITE_GOOGLE_CLIENT_ID` (and into
`.env.local` for local development).

## What you'll see on first sign-in
- "Google hasn't verified this app": expected for a personal app. Click **Continue**.
- A request to *see, edit, create and delete all your Google Drive files*. JNote needs full Drive
  access so it can see notes that Claude or other tools create there. It only works inside the
  `JNote` folder.
- JNote then creates `0 - Ai Brain/JNote` with `Inbox`, `Daily`, `.jnote/…` and `README-for-AI.md`,
  and lists them. That completes Phase 0.

## Later (Phase 7, desktop app)
The Windows desktop app will need its own *Desktop app* client, and the project switched from
**Testing** to **In production** (otherwise its sign-ins expire after 7 days). Not needed for the web app.

## 6. Stay signed in (no more "Sign in to sync" every hour)
On its own, the web app can only get one-hour passes from Google, so it asks you to sign in again and again.
JNote can instead sign in once through its own server (`api/auth/*`, see `api/_auth.ts`). The server keeps Google's
long-lived pass in an encrypted cookie that page scripts cannot read, and gives the app a fresh one-hour pass whenever it needs one.

1. Google Cloud Console → **APIs & Services → Credentials** → open the JNote *Web application* client.
   - Under *Authorised redirect URIs* add `https://jnote-omega.vercel.app/api/auth/callback`
     (and `http://localhost:3000/api/auth/callback` if you use `vercel dev`). **Save**.
   - Copy the **Client secret**. This one IS a secret: never paste it into chat or the repo.
2. **Google Auth Platform → Audience**: if *Publishing status* is **Testing**, click **Publish app** (→ *In production*).
   While the app is in Testing, Google cancels these long-lived passes after 7 days. Leaving it unverified is fine for a personal app;
   you'll keep seeing the "Google hasn't verified this app" screen when you sign in.
3. Vercel → the JNote project → **Settings → Environment Variables** (Production), add:
   - `GOOGLE_CLIENT_SECRET` = the client secret from step 1
   - `JNOTE_SESSION_SECRET` = any long random text, at least 32 characters (it encrypts the cookie; changing it signs every device out)
   - `ALLOWED_EMAIL` is probably already there for Ask; if it is set, only that Google account can sign in this way.
   Then **Deployments → ⋯ → Redeploy**.
4. On each device, tap **Sign in to sync** (or sign out and in) once. It goes to Google's sign-in page, comes back, and then stays
   signed in for months. Signing out in JNote removes the pass.

Without these settings JNote works exactly as before (Google popup, one-hour passes).

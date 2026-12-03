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

# Windows app and sharing

## Windows app
The desktop app is a thin Tauri window around the deployed web app (https://jnote-omega.vercel.app). That means:
it always runs the latest version, Google sign-in is the same as in the browser, and the offline copy lives in the
window's own storage (like the installed web app). The window is given no native powers.

**Get the installer** (the build runs on GitHub, since it needs Windows):
1. GitHub → the JNote repo → Actions → "Windows app" → Run workflow.
2. When it finishes, download the `JNote-windows-installer` artifact (a zip containing the `.exe`) and run it.
   Windows may show "Windows protected your PC" because the installer is unsigned: More info → Run anyway.
3. Pushing a tag like `desktop-v0.1.0` also attaches the installer to a draft release.

Things to know:
- The first Google sign-in opens a pop-up inside the window. If it does not appear or sign-in loops, tell me: the fallback is to open sign-in in the system browser.
- If sign-in expires every 7 days, switch the Google OAuth consent screen from "Testing" to "In production" (see `docs/SETUP-GOOGLE.md`).
- Needs the Microsoft Edge WebView2 runtime (already on Windows 10/11).
- Not built or run in the development environment; the first run on a real PC is the test.

## View-only sharing
On a page, **Share** in the page bar; for a whole folder, right-click it (or its ⋯ button) → **Share**. Then **Create share link**.
- JNote makes a snapshot (pictures embedded) as a Google Doc in `.jnote/shared` and turns on "anyone with the link can view".
- The copy never changes when your notes change. Share again for a newer one. Links inside JNote (to other pages or attachments) become plain text.
- **Stop sharing** (same screen, listed under "Shared copies") turns the link off and bins the copy.
- Some Google accounts (work or school) block link sharing; JNote then says so and removes the copy.
- Viewers see a Google Doc, so layout is close to, not identical to, the page. Tables, lists, pictures and to-dos come through; canvas pages share as their text.

# Release checklist (10 minutes, real devices)

Automated tests use a fake Google Drive. These checks cover what only real devices and the real Drive show.
Do them after a deploy that touches sync, sign-in, the editor or pictures. Note the version shown next to the app name.

## PC (Chrome or Edge)
1. **Open** jnote-omega.vercel.app. The status badge reads **Saved** within a few seconds. Click it: the panel shows "Last synced just now".
2. **Edit** a page. The badge shows "Saving 1…", then "Saved".
3. **Offline**: turn Wi-Fi off, edit a page. The badge reads **Offline · 1 waiting**. Turn Wi-Fi on: it uploads by itself.
4. **Delete** a page, then click **Undo** on the message. It comes back with its text.
5. **Move** a page to another folder (right-click → Move to…), then **Undo**.
6. **Picture**: paste a screenshot into a page, resize and crop it, then reload. The size and crop are kept.
7. **Search**: type a word from an old page in the top box. Results appear as you type.
8. **Update**: after a new deploy, the app says "A new version is ready · Reload" instead of reloading by itself.

## Phone (installed app)
1. **Open** the installed app. It opens straight to your notes, with no sign-in prompt (once "stay signed in" is set up).
2. **Edit on the phone**, then refresh the same page on the PC. The change appears within about 10 seconds.
3. **Both at once**: edit different paragraphs of one page on both devices. Both edits survive with no conflict copy.
   Edit the **same line** on both: a "(conflict …)" copy appears, listed in the sync panel.
4. **Long-press** on a canvas page: the menu offers Paste here / Text box here / Picture from file.
5. **Share** a web page from Chrome to JNote. It lands in Inbox.

## Sign-in
- Sign out and back in. Opening the app later the same day doesn't ask again.
- While the Google app is in **Testing** you'll be asked again every 7 days. After it is **published**, months.

If anything fails, open the sync panel (click the status badge), expand **Technical details**, and send a screenshot.

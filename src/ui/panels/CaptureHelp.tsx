import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from '../../brand';
import { bookmarklet } from '../../capture/clip';
import gmailScript from '../../../tools/capture/gmail-to-jnote.gs?raw';

export function CaptureHelp({ onClose }: { onClose: () => void }) {
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  // React refuses javascript: links in JSX, so it is set directly.
  useEffect(() => link.current?.setAttribute('href', bookmarklet(location.origin)), []);
  return (
    <div className="import">
      <header className="import-head">
        <h2>Capture into the Inbox</h2>
        <button className="ghost" onClick={onClose}>Close</button>
      </header>
      <p className="muted">Everything captured lands in the <strong>Inbox</strong> notebook. Open a page there and use Page → Move to… (or drag it in the library) to file it in a folder.</p>

      <h3>Web pages on your PC</h3>
      <p>Drag this to your bookmarks bar, then click it on any page (select text first to include it):</p>
      <p><a ref={link} className="filebtn" draggable onClick={(e) => e.preventDefault()}>Clip to {APP_NAME}</a></p>
      <p className="muted">Some sites block bookmarklets; use the share method below there.</p>

      <h3>Android</h3>
      <p>Install {APP_NAME} (browser menu &gt; Install app). Then “{APP_NAME}” appears in the Share sheet of Chrome and most apps.</p>

      <h3>iPhone and iPad</h3>
      <ol>
        <li>Shortcuts app &gt; + &gt; add <em>Receive</em> input from <em>Share Sheet</em> (URLs and text).</li>
        <li>Add <em>Text</em>: <code>{location.origin}/capture?url=[Shortcut Input]</code> (insert the variable, set it to URL-encode if offered).</li>
        <li>Add <em>Open URLs</em>. Name it “{APP_NAME}” and turn on <em>Show in Share Sheet</em>.</li>
      </ol>

      <h3>Email (Gmail)</h3>
      <ol>
        <li>Go to <code>script.google.com</code> &gt; New project &gt; replace the code with the script below &gt; Save.</li>
        <li>Pick the function <code>setup</code> &gt; Run &gt; approve the permissions.</li>
        <li>Label any email thread <strong>JNote</strong>. Within about 10 minutes it appears in the Inbox with its attachments, and the label becomes <em>JNote/done</em>.</li>
      </ol>
      <button
        onClick={() => void navigator.clipboard.writeText(gmailScript).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2500); })}
      >
        {copied ? 'Copied ✔' : 'Copy the Gmail script'}
      </button>
    </div>
  );
}

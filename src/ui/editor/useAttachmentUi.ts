import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/react';
import type { Workspace } from '../../auth/session';
import { dialogs } from '../common/dialogs';

/** Show, open and insert attachments for editors other than the main page editor (e.g. canvas text boxes). */
export function useAttachmentUi(ws: Workspace, pageIdRef: { current: string }, sectionRef: { current: string }) {
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const resolve = async (path: string) => {
    const blob = await ws.attachments.get(path, sectionRef.current);
    if (!blob) return undefined;
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    return url;
  };

  const open = async (href: string) => {
    const blob = await ws.attachments.get(href, sectionRef.current);
    if (!blob) return dialogs.notify("This file isn't on this device yet. Connect to the internet and try again.");
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    if (/^(image|audio|video|text)\/|pdf$/.test(blob.type)) window.open(url, '_blank');
    else {
      const a = document.createElement('a');
      a.href = url;
      a.download = decodeURIComponent(href.split('/').pop() ?? 'file');
      a.click();
    }
  };

  const insert = async (editor: Editor, files: File[]) => {
    for (const f of files) {
      const path = await ws.attachments.add(pageIdRef.current, f, f.name || 'pasted-image.png');
      const name = decodeURIComponent(path.split('/').pop()!);
      if (f.type.startsWith('image/')) editor.chain().focus().setImage({ src: path, alt: name }).run();
      else
        editor
          .chain()
          .focus()
          .insertContent([{ type: 'text', text: f.name || name, marks: [{ type: 'link', attrs: { href: path } }] }, { type: 'text', text: ' ' }])
          .run();
    }
  };
  return { resolve, open, insert };
}

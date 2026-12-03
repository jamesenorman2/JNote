import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import Image from '@tiptap/extension-image';
import type { Extensions } from '@tiptap/core';

/** Turns an attachment path in the page text into something an <img> can show (or undefined if unavailable). */
export type ResolveAttachment = (path: string) => Promise<string | undefined>;

/** Image node that shows pictures stored in the page's _attachments folder. */
function attachmentImage(resolve?: ResolveAttachment) {
  return Image.extend({
    addNodeView() {
      return ({ node }) => {
        const img = document.createElement('img');
        const src = String(node.attrs.src ?? '');
        img.alt = String(node.attrs.alt ?? '');
        if (src.startsWith('_attachments/') && resolve) {
          img.alt = img.alt || 'Loading image…';
          void resolve(src).then((url) => {
            if (url) img.src = url;
            else img.alt = 'Image not available right now (it will load when you are online)';
          });
        } else img.src = src;
        return { dom: img };
      };
    },
  }).configure({ allowBase64: false });
}

/** The extension set used by the page editor (and by tests, so they exercise the same Markdown mapping). */
export function editorExtensions(resolve?: ResolveAttachment): Extensions {
  return [
    attachmentImage(resolve),
    StarterKit,
    Markdown,
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
  ];
}

import { useRef } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { dialogs } from './dialogs';

interface Btn {
  label: string;
  title: string;
  run: (e: Editor) => void;
  active?: (e: Editor) => boolean;
}

const BUTTONS: Btn[] = [
  { label: 'H1', title: 'Heading 1', run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(), active: (e) => e.isActive('heading', { level: 1 }) },
  { label: 'H2', title: 'Heading 2', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), active: (e) => e.isActive('heading', { level: 2 }) },
  { label: 'B', title: 'Bold', run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
  { label: 'I', title: 'Italic', run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
  { label: 'S', title: 'Strikethrough', run: (e) => e.chain().focus().toggleStrike().run(), active: (e) => e.isActive('strike') },
  { label: '•', title: 'Bulleted list', run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
  { label: '1.', title: 'Numbered list', run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
  { label: '☑︎', title: 'To-do list', run: (e) => e.chain().focus().toggleTaskList().run(), active: (e) => e.isActive('taskList') },
  { label: '❝', title: 'Quote', run: (e) => e.chain().focus().toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
  { label: '</>', title: 'Code block', run: (e) => e.chain().focus().toggleCodeBlock().run(), active: (e) => e.isActive('codeBlock') },
  {
    label: '↗', title: 'Link',
    run: (e) => {
      const prev = e.getAttributes('link').href as string | undefined;
      void dialogs.ask(prev ? 'Link address (clear it to remove the link)' : 'Link address', prev ?? 'https://', 'Set link').then((href) => {
        if (href === null) return; // cancelled: leave the link as it was
        if (href === '') e.chain().focus().extendMarkRange('link').unsetLink().run();
        else e.chain().focus().extendMarkRange('link').setLink({ href }).run();
      });
    },
    active: (e) => e.isActive('link'),
  },
  { label: '▦', title: 'Insert table', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
];

const TABLE_BUTTONS: Btn[] = [
  { label: '+row', title: 'Add row below', run: (e) => e.chain().focus().addRowAfter().run() },
  { label: '+col', title: 'Add column right', run: (e) => e.chain().focus().addColumnAfter().run() },
  { label: '−row', title: 'Delete row', run: (e) => e.chain().focus().deleteRow().run() },
  { label: '−col', title: 'Delete column', run: (e) => e.chain().focus().deleteColumn().run() },
  { label: '✕ table', title: 'Delete table', run: (e) => e.chain().focus().deleteTable().run() },
];

export function Toolbar({ editor, onFiles }: { editor: Editor; onFiles: (files: File[]) => void }) {
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Re-render when the cursor moves so active buttons highlight correctly.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      active: BUTTONS.map((b) => !!b.active?.(e)),
      inTable: e.isActive('table'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <button title="Undo" disabled={!state.canUndo} onMouseDown={(ev) => ev.preventDefault()} onClick={() => editor.chain().focus().undo().run()}>↶</button>
      <button title="Redo" disabled={!state.canRedo} onMouseDown={(ev) => ev.preventDefault()} onClick={() => editor.chain().focus().redo().run()}>↷</button>
      <span className="sep" />
      {BUTTONS.map((b, i) => (
        <button key={b.title} title={b.title} className={state.active[i] ? 'on' : ''} onMouseDown={(ev) => ev.preventDefault()} onClick={() => b.run(editor)}>
          {b.label}
        </button>
      ))}
      <button title="Insert picture" onMouseDown={(ev) => ev.preventDefault()} onClick={() => imageInput.current?.click()}>Image</button>
      <button title="Attach a file" onMouseDown={(ev) => ev.preventDefault()} onClick={() => fileInput.current?.click()}>File</button>
      <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      {state.inTable && (
        <>
          <span className="sep" />
          {TABLE_BUTTONS.map((b) => (
            <button key={b.title} title={b.title} onMouseDown={(ev) => ev.preventDefault()} onClick={() => b.run(editor)}>
              {b.label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

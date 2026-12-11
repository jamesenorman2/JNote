import { useEditorState, type Editor } from '@tiptap/react';
import { useActiveEditor } from './activeEditor';

function Buttons({ editor }: { editor: Editor }) {
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ undo: !e.isDestroyed && e.can().undo(), redo: !e.isDestroyed && e.can().redo() }) });
  const keep = (ev: React.MouseEvent) => ev.preventDefault(); // keep the cursor where it was
  return (
    <span className="undo-redo">
      <button className="ghost" disabled={!s.undo} title="Undo (Ctrl+Z)" onMouseDown={keep} onClick={() => editor.chain().focus().undo().run()}>Undo</button>
      <button className="ghost" disabled={!s.redo} title="Redo (Ctrl+Y or Ctrl+Shift+Z)" onMouseDown={keep} onClick={() => editor.chain().focus().redo().run()}>Redo</button>
    </span>
  );
}

/** Undo / Redo for the text being edited, in the page bar (always visible, unlike the formatting bar). */
export function UndoRedo() {
  const editor = useActiveEditor();
  if (!editor || editor.isDestroyed) {
    return (
      <span className="undo-redo">
        <button className="ghost" disabled title="Nothing to undo">Undo</button>
        <button className="ghost" disabled title="Nothing to redo">Redo</button>
      </span>
    );
  }
  return <Buttons editor={editor} />;
}

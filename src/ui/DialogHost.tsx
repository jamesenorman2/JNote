import { useEffect, useRef, useState } from 'react';
import { finishDialog, subscribeDialogs, type DialogRequest } from './dialogs';

export function DialogHost() {
  const [req, setReq] = useState<DialogRequest | null>(null);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => subscribeDialogs(setReq), []);
  useEffect(() => {
    if (!req) return;
    opener.current ??= document.activeElement;
    setText(req.kind === 'ask' ? req.initial : '');
    setTimeout(() => (req.kind === 'ask' ? (input.current?.focus(), input.current?.select()) : ok.current?.focus()), 0);
  }, [req]);

  const doneRef = useRef<(accepted: boolean) => void>(() => {});
  useEffect(() => {
    if (!req) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), doneRef.current(req.kind === 'notify'));
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [req]);

  if (!req) return null;
  const done = (accepted: boolean) => {
    if (req.kind === 'ask') req.resolve(accepted ? text : null);
    else if (req.kind === 'confirm') req.resolve(accepted);
    else req.resolve();
    const back = opener.current as HTMLElement | null;
    finishDialog();
    if (!document.querySelector('.dialog-backdrop')) { opener.current = null; setTimeout(() => back?.focus?.(), 0); }
  };

  doneRef.current = done;

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && req.kind !== 'notify' && done(false)}>
      <form
        className="dialog"
        role={req.kind === 'notify' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={req.message}
        onSubmit={(e) => { e.preventDefault(); done(true); }}
      >
        <p>{req.message}</p>
        {req.kind === 'ask' && <input ref={input} value={text} onChange={(e) => setText(e.target.value)} aria-label={req.message} />}
        <div className="row">
          {req.kind !== 'notify' && <button type="button" className="ghost" onClick={() => done(false)}>Cancel</button>}
          <button ref={ok} type="submit" className={req.kind === 'confirm' && req.danger ? 'danger' : ''}>
            {req.kind === 'notify' ? 'OK' : req.okLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

import { useSyncExternalStore } from 'react';
import { toasts } from './toasts';

export function ToastHost() {
  const list = useSyncExternalStore(toasts.subscribe, toasts.snapshot);
  if (!list.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.text}</span>
          {t.action && <button className="ghost" onClick={() => { t.action!.run(); toasts.dismiss(t.id); }}>{t.action.label}</button>}
          <button className="ghost x" aria-label="Dismiss" onClick={() => toasts.dismiss(t.id)}>×</button>
        </div>
      ))}
    </div>
  );
}

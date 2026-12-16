import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './ui/shell/App';
import { DialogHost } from './ui/common/DialogHost';
import { ErrorBoundary } from './ui/shell/ErrorBoundary';
import { ToastHost } from './ui/common/ToastHost';
import { Version } from './ui/shell/Version';
import { toasts } from './ui/common/toasts';
import { friendlyError } from './model/friendly';
import './ui/styles.css';

// A new version is announced, not forced: the page never reloads by itself while someone is typing.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    toasts.show('A new version is ready.', { action: { label: 'Reload', run: () => void updateSW(true) }, ms: 0 });
  },
  onRegisteredSW(_url, reg) {
    // Installed apps can stay open for days: look for a new version every hour.
    if (reg) setInterval(() => void reg.update().catch(() => {}), 60 * 60_000);
  },
});

// Anything that fails without its own handler still gets a readable message rather than failing silently.
window.addEventListener('unhandledrejection', (e) => {
  const err = e.reason;
  if (err?.name === 'AbortError') return;
  console.error(err);
  if (!navigator.onLine || (err instanceof TypeError && /fetch|network|load failed|offline/i.test(err.message))) return; // network trouble: the sync badge already says "Offline"
  toasts.error(friendlyError(err));
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <DialogHost />
    <ToastHost />
    <Version />
  </StrictMode>,
);

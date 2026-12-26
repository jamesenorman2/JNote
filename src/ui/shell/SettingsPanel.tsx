import { settings, useSettings, type Settings } from './settings';

const OPTIONS: Array<{ key: keyof Settings; label: string; hint: string; wide?: boolean }> = [
  { key: 'folderOverview', label: 'Folder overview cards', hint: 'Clicking a folder shows its pages and folders as cards, with the first lines, a picture and the date.' },
  { key: 'folderTabs', label: 'Folder tabs', hint: 'The open folder’s pages and folders as coloured tabs across the top.' },
  { key: 'pathMenus', label: 'Clickable path', hint: 'Each part of the path above the page opens a list of what is inside it.' },
  { key: 'pageStepping', label: 'Previous and next page', hint: 'Buttons above the page and Alt+↑ / Alt+↓; on a phone, swipe left or right across the page.' },
  { key: 'threeColumns', label: 'Three columns', hint: 'Library (folders only), the folder’s page list, then the page. Wide screens only.', wide: true },
  { key: 'smartLists', label: 'Smart lists', hint: 'Edited today, Open to-dos and Inbox to sort, at the top of the library.' },
  { key: 'linked', label: 'Linked', hint: 'Under each note: matching handbook pages, the documents behind them, calculators and other notes.' },
];

/** Layout choices, kept on this device only. */
export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  return (
    <div className="drop-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drop-panel settings-panel" role="dialog" aria-label="Settings">
        <div className="settings-head">
          <strong>Settings</strong>
          <span className="muted">This device only</span>
          <span className="grow" />
          <button className="ghost" onClick={onClose}>Done</button>
        </div>
        {OPTIONS.map((o) => (
          <label key={o.key} className={`setting${o.wide ? ' wide-only' : ''}`}>
            <span className="text">
              <span className="label">{o.label}</span>
              <span className="hint">{o.hint}</span>
            </span>
            <input type="checkbox" role="switch" className="switch" checked={s[o.key]} onChange={(e) => settings.set({ [o.key]: e.target.checked })} />
          </label>
        ))}
      </div>
    </div>
  );
}

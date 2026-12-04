/** The app version, shown at the top of every screen so it is always clear which build is running. */
export function Version() {
  return <div className="app-version" title={`JNote ${__APP_VERSION__}\nBuilt ${new Date(__APP_BUILT__).toLocaleString()}`}>{__APP_VERSION__}</div>;
}

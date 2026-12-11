import { Component, type ReactNode } from 'react';

/**
 * If a screen crashes, show a calm explanation and a Reload button instead of a blank page. Notes live in the
 * on-device database and Drive, so reloading loses nothing that was saved (edits are saved as you type).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('JNote screen error', error);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="card crash" role="alert">
        <h1>Something went wrong on this screen</h1>
        <p>Your notes are safe: everything you typed is stored on this device and in Google Drive.</p>
        <div className="row">
          <button className="primary" onClick={() => location.reload()}>Reload</button>
          <button onClick={() => this.setState({ error: null })}>Try to carry on</button>
        </div>
        <details>
          <summary className="muted">Technical details</summary>
          <code>{error.name}: {error.message}</code>
        </details>
      </main>
    );
  }
}

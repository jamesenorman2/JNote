/** The app's symbol (same drawing as the icon, tools/make-icons.mjs), in the current text colour. */
export function AppMark({ size = '1.1em' }: { size?: string }) {
  return (
    <svg className="app-mark" width={size} height={size} viewBox="136 128 256 280" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="30" strokeLinecap="round" strokeLinejoin="round">
      <path d="M 166 346 L 166 300 L 300 166 Q 322 144 344 166 Q 366 188 344 210 L 210 344 Z" />
      <path d="M 280 186 L 324 230" />
      <path d="M 166 384 H 346" />
    </svg>
  );
}

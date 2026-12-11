/** The app's symbol (same drawing as the icon, tools/make-icons.mjs), in the current text colour. */
export function AppMark({ size = '1.1em' }: { size?: string }) {
  return (
    <svg className="app-mark" width={size} height={size} viewBox="128 112 256 288" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="30" strokeLinecap="round" strokeLinejoin="round">
      <path d="M 161 152 Q 161 128 185 128 H 291 L 351 188 V 360 Q 351 384 327 384 H 185 Q 161 384 161 360 Z" />
      <path d="M 211 262 H 301 M 211 320 H 271" />
    </svg>
  );
}

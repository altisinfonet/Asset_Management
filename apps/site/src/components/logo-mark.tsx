/**
 * Placeholder mark (a label with a QR-like pattern) until the real logo is decided (F-15). Same drawing as
 * src/app/icon.svg; the fill follows the theme's primary colour.
 */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="var(--color-primary)" />
      <g fill="var(--color-primary-on)">
        <path fillRule="evenodd" d="M7 7h8v8H7zm2 2v4h4V9z" />
        <path fillRule="evenodd" d="M17 7h8v8h-8zm2 2v4h4V9z" />
        <path fillRule="evenodd" d="M7 17h8v8H7zm2 2v4h4v-4z" />
        <rect x="17" y="17" width="3" height="3" rx="0.5" />
        <rect x="22" y="17" width="3" height="3" rx="0.5" />
        <rect x="19.5" y="19.5" width="3" height="3" rx="0.5" />
        <rect x="17" y="22" width="3" height="3" rx="0.5" />
        <rect x="22" y="22" width="3" height="3" rx="0.5" />
      </g>
    </svg>
  );
}

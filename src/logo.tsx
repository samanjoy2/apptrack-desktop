import { useId } from 'react';

/** The app logo. Same shapes as scripts/logo.py, which draws the Windows, tray, installer and Chrome icons. */
export function Logo({ size = 38 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return <svg width={size} height={size} viewBox="40 40 944 944" aria-hidden="true" className="logo">
    <defs>
      <linearGradient id={`tile${id}`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#4f7dff" /><stop offset="1" stopColor="#7a5cff" />
      </linearGradient>
      <radialGradient id={`shine${id}`} cx="200" cy="80" r="520" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#fff" stopOpacity=".28" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
      <filter id={`shadow${id}`} x="-20%" y="-20%" width="140%" height="150%">
        <feDropShadow dx="0" dy="20" stdDeviation="26" floodColor="#281e78" floodOpacity=".35" />
      </filter>
    </defs>
    <rect x="40" y="40" width="944" height="944" rx="230" fill={`url(#tile${id})`} />
    <rect x="40" y="40" width="944" height="944" rx="230" fill={`url(#shine${id})`} />
    <rect className="logo-back" x="332" y="250" width="440" height="450" rx="80" fill="#fff" fillOpacity=".41" />
    <g className="logo-front" filter={`url(#shadow${id})`}>
      <rect x="262" y="330" width="440" height="450" rx="80" fill="#fff" />
      <path className="logo-check" d="M372 560 L450 638 L596 476" fill="none" stroke="#5460ff" strokeWidth="66" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  </svg>;
}

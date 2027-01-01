import React, { useId } from 'react';

interface CosmoLogoProps {
  compact?: boolean;
}

export const CosmoLogo: React.FC<CosmoLogoProps> = ({ compact = false }) => {
  const uid = useId();
  const orbitGradA = `${uid}-orbit-a`;
  const orbitGradB = `${uid}-orbit-b`;
  const coreGlow = `${uid}-core-glow`;

  return (
    <div className="cosmo-logo" aria-label="COSMO 3.0">
      <svg
        className="cosmo-logo-mark"
        width={compact ? 30 : 36}
        height={compact ? 30 : 36}
        viewBox="0 0 44 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={orbitGradA} x1="4" y1="8" x2="40" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#91B9D1" />
            <stop offset="50%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#818CF8" />
          </linearGradient>
          <linearGradient id={orbitGradB} x1="8" y1="36" x2="38" y2="10" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#47D5C0" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#91B9D1" stopOpacity="0.45" />
          </linearGradient>
          <radialGradient id={coreGlow} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="22" cy="22" r="17" fill={`url(#${coreGlow})`} />
        <circle
          cx="22"
          cy="22"
          r="17.5"
          stroke="rgba(145, 185, 209, 0.32)"
          strokeWidth="1.1"
          strokeDasharray="66 18"
        />
        <ellipse
          cx="22"
          cy="22"
          rx="18.2"
          ry="8.2"
          transform="rotate(-28 22 22)"
          stroke={`url(#${orbitGradA})`}
          strokeWidth="1.65"
        />
        <ellipse
          cx="22"
          cy="22"
          rx="15.2"
          ry="6.6"
          transform="rotate(34 22 22)"
          stroke={`url(#${orbitGradB})`}
          strokeWidth="1.2"
        />
        <path
          d="M22 17.6 L24.6 22 L22 26.4 L19.4 22 Z"
          fill="#E8F4FF"
        />
        <circle cx="36.2" cy="14.2" r="2.2" fill="#47D5C0" />
      </svg>
      <div className="cosmo-wordmark-wrap">
        <span className="cosmo-wordmark">COSMO</span>
        {!compact && <span className="cosmo-version-tag">3.0 · LAB ARCHITECTURE</span>}
      </div>
    </div>
  );
};

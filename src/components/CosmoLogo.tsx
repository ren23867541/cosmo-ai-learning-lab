import React from 'react';

interface CosmoLogoProps {
  compact?: boolean;
}

export const CosmoLogo: React.FC<CosmoLogoProps> = ({ compact = false }) => {
  return (
    <div className="cosmo-logo" aria-label="COSMO 3.0">
      <svg
        className="cosmo-logo-mark"
        width={compact ? 28 : 34}
        height={compact ? 28 : 34}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <circle
          cx="20"
          cy="20"
          r="15"
          stroke="rgba(49, 155, 255, 0.28)"
          strokeWidth="1.25"
        />
        <ellipse
          cx="20"
          cy="20"
          rx="16.5"
          ry="7.5"
          transform="rotate(-28 20 20)"
          stroke="#319BFF"
          strokeWidth="1.6"
        />
        <ellipse
          cx="20"
          cy="20"
          rx="14"
          ry="6"
          transform="rotate(34 20 20)"
          stroke="#47D5C0"
          strokeOpacity="0.72"
          strokeWidth="1.15"
        />
        <circle cx="20" cy="20" r="3.4" fill="#E6F1FF" />
        <circle cx="33.2" cy="12.8" r="2.1" fill="#47D5C0" />
      </svg>
      <div className="cosmo-wordmark-wrap">
        <span className="cosmo-wordmark">COSMO</span>
        {!compact && <span className="cosmo-version-tag">3.0 · PHASE 1</span>}
      </div>
    </div>
  );
};

import React from 'react';

interface NathanAiIconProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<NathanAiIconProps['size']>, string> = {
  xs: 'h-6 w-6',
  sm: 'h-8 w-8',
  md: 'h-11 w-11',
  lg: 'h-12 w-12',
  xl: 'h-20 w-20',
};

export const NathanAiIcon: React.FC<NathanAiIconProps> = ({ size = 'md', className = '' }) => {
  const gradId = React.useId();
  return (
    <div
      className={`${SIZE_MAP[size]} ${className} relative shrink-0 rounded-full flex items-center justify-center select-none`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="h-full w-full drop-shadow-sm">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#10c998" />
            <stop offset="35%" stopColor="#06b6d4" />
            <stop offset="70%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="32" r="28" fill="#081316" />
        <circle
          cx="32"
          cy="32"
          r="21"
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="6.5"
        />
        <circle
          cx="32"
          cy="32"
          r="11"
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="2.5"
          opacity="0.7"
        />
      </svg>
    </div>
  );
};

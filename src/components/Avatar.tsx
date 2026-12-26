import React, { useEffect, useState } from 'react';
import { Users, Bookmark } from 'lucide-react';
import { getInitials, safeAvatarUrl } from '../lib/media';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isGroup?: boolean;
  isSelf?: boolean;
  online?: boolean;
  ring?: 'unseen' | 'seen' | 'none';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-20 w-20 text-xl',
};

const BG_PALETTE = [
  'bg-[#0f2942] text-white',
  'bg-[#1e3a8a] text-white',
  'bg-[#334155] text-white',
  'bg-[#1d4ed8] text-white',
  'bg-[#312e81] text-white',
  'bg-[#0c4a6e] text-white',
];

function pickColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return BG_PALETTE[Math.abs(hash) % BG_PALETTE.length];
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src = '',
  size = 'md',
  isGroup = false,
  isSelf = false,
  online = false,
  ring = 'none',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const validSrc = safeAvatarUrl(src);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const ringClass =
    ring === 'unseen'
      ? 'ring-2 ring-[#1d6feb] ring-offset-2 ring-offset-white dark:ring-offset-[#0d1826]'
      : ring === 'seen'
        ? 'ring-2 ring-[#64748b]/45 ring-offset-2 ring-offset-white dark:ring-offset-[#0d1826]'
        : '';

  return (
    <div className={`relative shrink-0 rounded-full ${ringClass}`}>
      <div
        className={`${SIZE_CLASSES[size]} flex items-center justify-center rounded-full overflow-hidden font-semibold select-none ${
          isSelf
            ? 'bg-[#1d6feb] text-white'
            : isGroup
              ? 'bg-[#0f2942] dark:bg-[#1e3a5f] text-white'
              : pickColor(name || 'user')
        }`}
      >
        {isSelf ? (
          <Bookmark className="h-[46%] w-[46%]" />
        ) : isGroup && (!validSrc || imgFailed) ? (
          <Users className="h-[48%] w-[48%]" />
        ) : validSrc && !imgFailed ? (
          <img
            src={validSrc}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>
      {online && !isGroup && !isSelf && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#22c55e] ring-2 ring-white dark:ring-[#0d1826]"
        />
      )}
    </div>
  );
};

import React from 'react';

interface NflLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  showSubtitle?: boolean;
}

export const NflLogo: React.FC<NflLogoProps> = ({
  size = 'md',
  showText = false,
  showSubtitle = false,
}) => {
  const box =
    size === 'sm'
      ? 'h-11 w-11 rounded-xl'
      : size === 'lg'
        ? 'h-28 w-28 rounded-[28px]'
        : size === 'xl'
          ? 'h-36 w-36 rounded-[32px]'
          : 'h-14 w-14 rounded-2xl';
  const textClass =
    size === 'sm'
      ? 'text-lg'
      : size === 'lg'
        ? 'text-3xl'
        : size === 'xl'
          ? 'text-4xl'
          : 'text-2xl';

  return (
    <div className="inline-flex items-center gap-3 shrink-0 select-none">
      <div
        className={`${box} relative shrink-0 overflow-hidden bg-[#0a1316] ring-1 ring-white/15 shadow-md`}
      >
        <img
          src="/assets/aistudio/image_c9d504f5.png"
          alt="NFL Chatter"
          className="h-full w-full object-cover"
        />
      </div>
      {showText && (
        <div className="leading-none">
          <span
            className={`${textClass} font-bold tracking-tight text-[#0f172a] dark:text-[#e8eef6]`}
          >
            NFL Chatter
          </span>
          {showSubtitle && (
            <span className="block mt-1 text-[11px] font-medium text-[#64748b] dark:text-[#94a3b8]">
              Private Real-Time Messaging
            </span>
          )}
        </div>
      )}
    </div>
  );
};

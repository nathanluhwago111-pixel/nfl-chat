import React from 'react';
import { Crown } from 'lucide-react';

interface FounderBadgeProps {
  compact?: boolean;
}

export const FounderBadge: React.FC<FounderBadgeProps> = ({ compact = false }) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full bg-[#f59e0b]/18 text-[#d97706] dark:text-[#fbbf24] border border-[#f59e0b]/35 font-bold uppercase tracking-wider shrink-0 ${
      compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]'
    }`}
    title="Verified Founder of NFL Chatter"
  >
    <Crown className={compact ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
    FOUNDER
  </span>
);

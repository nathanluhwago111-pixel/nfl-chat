import React, { useEffect, useState } from 'react';
import { Users, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getInitials, safeAvatarUrl } from '../lib/media';

export interface ProfilePhotoTarget {
  name: string;
  src: string;
  subtitle?: string;
  isGroup?: boolean;
}

interface ProfilePhotoViewerModalProps {
  target: ProfilePhotoTarget | null;
  onClose: () => void;
}

export const ProfilePhotoViewerModal: React.FC<ProfilePhotoViewerModalProps> = ({
  target,
  onClose,
}) => {
  const [zoomed, setZoomed] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setZoomed(false);
    setImgError(false);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const validSrc = safeAvatarUrl(target.src);
  const hasPhoto = Boolean(validSrc && !imgError);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${target.name} profile picture`}
      onClick={onClose}
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 backdrop-blur-md select-none"
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3.5 bg-gradient-to-b from-black/80 to-transparent text-white"
      >
        <div className="min-w-0">
          <h2 className="truncate text-base sm:text-lg font-semibold leading-tight">
            {target.name}
          </h2>
          {target.subtitle && (
            <p className="truncate text-xs text-white/70 mt-0.5">{target.subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasPhoto && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              {zoomed ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close full-screen photo"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Full-Screen Photo Canvas */}
      <div className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-8">
        {hasPhoto ? (
          <img
            src={validSrc}
            alt={target.name}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            onClick={(e) => {
              e.stopPropagation();
              setZoomed((z) => !z);
            }}
            className={`rounded-2xl object-contain shadow-2xl transition-transform duration-200 ${
              zoomed
                ? 'max-h-none max-w-none w-[min(92vw,760px)] cursor-zoom-out scale-105'
                : 'max-h-[82vh] max-w-[94vw] w-auto h-auto cursor-zoom-in'
            }`}
          />
        ) : (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col items-center justify-center gap-4 text-center"
          >
            <div className="flex h-52 w-52 sm:h-64 sm:w-64 items-center justify-center rounded-full bg-[#0f2942] text-white text-5xl sm:text-6xl font-bold ring-2 ring-white/15 shadow-2xl">
              {target.isGroup ? (
                <Users className="h-24 w-24 text-white/90" />
              ) : (
                <span>{getInitials(target.name)}</span>
              )}
            </div>
            <p className="text-sm text-white/65">No profile picture uploaded yet</p>
          </div>
        )}
      </div>
    </div>
  );
};

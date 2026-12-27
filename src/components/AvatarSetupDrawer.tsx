import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  DEFAULT_AVATAR_CONFIG,
  processUploadedAvatarFile,
  sampleFaceTonesFromImage,
  type AvatarGesture,
  type NathanAvatarConfig,
} from '../lib/nathanAvatar';

interface AvatarSetupDrawerProps {
  config: NathanAvatarConfig;
  onChange: (next: NathanAvatarConfig) => void;
  onRemovePhoto: () => void;
  onPreviewGesture: (gesture: AvatarGesture) => void;
  onToggleDemoSpeak: () => void;
  demoSpeaking: boolean;
  onClose: () => void;
}

export const AvatarSetupDrawer: React.FC<AvatarSetupDrawerProps> = ({
  config,
  onChange,
  onRemovePhoto,
  onPreviewGesture,
  onToggleDemoSpeak,
  demoSpeaking,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    setUploading(true);
    try {
      const processed = await processUploadedAvatarFile(file);
      onChange(processed);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not load image.');
    } finally {
      setUploading(false);
    }
  };

  const handleMouthChange = (patch: Partial<Pick<NathanAvatarConfig, 'mouthX' | 'mouthY' | 'mouthWidth'>>) => {
    const next: NathanAvatarConfig = { ...config, ...patch };
    if (next.mode === 'photo' && next.photoDataUrl) {
      const img = new Image();
      img.onload = () => {
        const tones = sampleFaceTonesFromImage(img, next.mouthX, next.mouthY);
        onChange({ ...next, ...tones });
      };
      img.src = next.photoDataUrl;
    }
    onChange(next);
  };

  const hasPhoto = Boolean(config.photoDataUrl);

  return (
    <div className="fixed inset-x-0 bottom-0 z-[70] flex justify-center px-3 pb-3 sm:items-center sm:inset-0 sm:bg-black/45 sm:backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl border border-white/12 bg-[#0b1726]/95 backdrop-blur-xl text-white shadow-2xl overflow-hidden">
        {/* Grab handle on mobile */}
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" />

        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/10">
          <div>
            <h3 className="text-base font-semibold tracking-tight">Nathan AI Avatar</h3>
            <p className="text-xs text-white/60">
              Choose the studio character or upload your own photo
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close avatar setup"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/8 hover:bg-white/16 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[68vh] overflow-y-auto thin-scroll px-5 py-4 space-y-5">
          {/* Avatar mode selector */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/8 p-1">
            <button
              type="button"
              onClick={() => onChange({ ...config, mode: 'studio' })}
              className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                config.mode === 'studio'
                  ? 'bg-white text-[#0f172a] shadow-sm'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Studio Avatar
            </button>
            <button
              type="button"
              disabled={!hasPhoto && !uploading}
              onClick={() => hasPhoto && onChange({ ...config, mode: 'photo' })}
              className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                config.mode === 'photo'
                  ? 'bg-white text-[#0f172a] shadow-sm'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              My Photo
            </button>
          </div>

          {/* Photo upload controls */}
          <div className="space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
            />
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-4 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                {hasPhoto ? 'Change photo' : 'Upload my photo'}
              </button>
              {hasPhoto && (
                <button
                  type="button"
                  onClick={onRemovePhoto}
                  aria-label="Remove uploaded photo"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-red-500/18 hover:bg-red-500/28 text-red-200 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {uploadError && (
              <p className="text-xs font-medium text-red-300">{uploadError}</p>
            )}
            <p className="text-[11px] leading-relaxed text-white/55">
              Use a clear front-facing portrait with a closed mouth for the smoothest lip sync.
              Your photo stays saved privately on this device.
            </p>
          </div>

          {/* Mouth lip-sync alignment controls (shown only in My Photo mode) */}
          {config.mode === 'photo' && hasPhoto && (
            <div className="space-y-3 border-t border-white/10 pt-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-white/90">Align Lip Sync to Mouth</p>
                <button
                  type="button"
                  onClick={() =>
                    handleMouthChange({
                      mouthX: DEFAULT_AVATAR_CONFIG.mouthX,
                      mouthY: DEFAULT_AVATAR_CONFIG.mouthY,
                      mouthWidth: DEFAULT_AVATAR_CONFIG.mouthWidth,
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38bdf8] hover:opacity-85 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-white/70">
                  <span>Left / Right</span>
                  <span className="font-mono tabular-nums">{Math.round(config.mouthX * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={0.75}
                  step={0.005}
                  value={config.mouthX}
                  onChange={(e) => handleMouthChange({ mouthX: Number(e.target.value) })}
                  className="w-full accent-[#38bdf8]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-white/70">
                  <span>Up / Down</span>
                  <span className="font-mono tabular-nums">{Math.round(config.mouthY * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.35}
                  max={0.85}
                  step={0.005}
                  value={config.mouthY}
                  onChange={(e) => handleMouthChange({ mouthY: Number(e.target.value) })}
                  className="w-full accent-[#38bdf8]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-white/70">
                  <span>Mouth Width</span>
                  <span className="font-mono tabular-nums">{Math.round(config.mouthWidth * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.09}
                  max={0.28}
                  step={0.005}
                  value={config.mouthWidth}
                  onChange={(e) => handleMouthChange({ mouthWidth: Number(e.target.value) })}
                  className="w-full accent-[#38bdf8]"
                />
              </label>
            </div>
          )}

          {/* Gesture & lip-sync live preview controls */}
          <div className="space-y-2.5 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-white/90">Preview Gestures & Lip Sync</p>
              <button
                type="button"
                onClick={onToggleDemoSpeak}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  demoSpeaking
                    ? 'bg-[#10c998] text-[#052e23]'
                    : 'bg-white/10 hover:bg-white/18 text-white'
                }`}
              >
                <Play className="h-3 w-3 fill-current" />
                {demoSpeaking ? 'Stop test' : 'Test lips'}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {(['wave', 'explain', 'laugh', 'think'] as AvatarGesture[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => onPreviewGesture(g)}
                  className="min-h-[38px] rounded-lg bg-white/8 hover:bg-white/16 text-xs font-medium capitalize text-white/90 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white/12 hover:bg-white/20 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            <Check className="h-4 w-4" />
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

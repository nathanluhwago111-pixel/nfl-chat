import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Pause, Play } from 'lucide-react';
import { loadChatMediaDataUrl } from '../lib/chatService';
import { formatDuration, safeExternalUrl } from '../lib/media';

const audioCache = new Map<string, string>();

interface VoiceNotePlayerProps {
  chatId: string;
  mediaId: string;
  mediaUrl?: string;
  fileName?: string;
  durationSec: number;
  isMine: boolean;
}

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  chatId,
  mediaId,
  mediaUrl,
  fileName,
  durationSec,
  isMine,
}) => {
  const safeUrl = mediaUrl ? safeExternalUrl(mediaUrl) : '';
  const [src, setSrc] = useState<string>(() => safeUrl || audioCache.get(mediaId) || '');
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationSec || 0);
  const [rate, setRate] = useState<1 | 1.5 | 2>(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const bars = useMemo(() => {
    const seedKey = mediaId || fileName || 'audio';
    let seed = 0;
    for (let i = 0; i < seedKey.length; i++) {
      seed = (seed * 31 + seedKey.charCodeAt(i)) | 0;
    }
    return Array.from({ length: 26 }, (_, idx) => {
      const val = Math.abs(Math.sin(seed * 0.13 + idx * 0.85));
      return Math.round(24 + val * 72);
    });
  }, [mediaId, fileName]);

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  const ensureLoaded = async (): Promise<string> => {
    if (src) return src;
    if (safeUrl) {
      setSrc(safeUrl);
      return safeUrl;
    }
    if (!mediaId) return '';
    const cached = audioCache.get(mediaId);
    if (cached) {
      setSrc(cached);
      return cached;
    }
    setLoading(true);
    try {
      const loaded = await loadChatMediaDataUrl(chatId, mediaId);
      if (loaded) {
        audioCache.set(mediaId, loaded);
        setSrc(loaded);
      }
      return loaded;
    } finally {
      setLoading(false);
    }
  };

  const togglePlay = async () => {
    if (loading) return;
    if (!src) {
      const loaded = await ensureLoaded();
      if (!loaded) return;
      requestAnimationFrame(() => {
        if (audioRef.current) {
          audioRef.current.playbackRate = rate;
          audioRef.current.play().catch(() => {});
        }
      });
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (playing) el.pause();
    else {
      el.playbackRate = rate;
      el.play().catch(() => {});
    }
  };

  const cycleRate = () => {
    const next: 1 | 1.5 | 2 = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const handleDownload = async () => {
    const url = await ensureLoaded();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `nfl_voice_${mediaId}.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleScrub = (index: number) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    el.currentTime = (index / bars.length) * duration;
    setCurrentTime(el.currentTime);
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-[235px] max-w-[300px] py-1">
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
        />
      )}

      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-white hover:bg-[#1558c4] transition-colors cursor-pointer"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 fill-current translate-x-[1px]" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex h-7 items-center gap-[2px]">
          {bars.map((height, idx) => {
            const filled = idx / bars.length <= progress;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleScrub(idx)}
                aria-label="Seek voice message"
                className="flex h-full flex-1 items-center justify-center cursor-pointer"
              >
                <span
                  style={{ height: `${height}%` }}
                  className={`block w-[2.5px] rounded-full transition-colors ${
                    filled
                      ? 'bg-[#1d6feb] dark:bg-[#60a5fa]'
                      : isMine
                        ? 'bg-[#0f2942]/25 dark:bg-white/30'
                        : 'bg-[#64748b]/40'
                  }`}
                />
              </button>
            );
          })}
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[11px] font-mono-tabular opacity-80">
          <span>{formatDuration(playing || currentTime > 0 ? currentTime : duration)}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cycleRate}
              className="rounded px-1 py-0.5 text-[10px] font-semibold hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              {rate}x
            </button>
            <button
              type="button"
              onClick={handleDownload}
              aria-label="Download voice note"
              className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Download className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

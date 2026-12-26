import React, { useEffect, useState } from 'react';
import { Download, FileText, ImageOff, Loader2 } from 'lucide-react';
import { loadChatMediaDataUrl } from '../lib/chatService';
import { formatFileSize, safeExternalUrl } from '../lib/media';

const mediaCache = new Map<string, string>();

interface MessageMediaProps {
  kind: 'image' | 'video' | 'file';
  chatId: string;
  mediaId: string;
  mediaUrl: string;
  fileName: string;
  fileSize: number;
  alt: string;
  onPreview: (url: string) => void;
}

export const MessageMedia: React.FC<MessageMediaProps> = ({
  kind,
  chatId,
  mediaId,
  mediaUrl,
  fileName,
  fileSize,
  alt,
  onPreview,
}) => {
  const initial = mediaUrl ? safeExternalUrl(mediaUrl) : mediaCache.get(mediaId) || '';
  const [src, setSrc] = useState(initial);
  const [loading, setLoading] = useState(!initial && Boolean(mediaId));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (mediaUrl) {
      setSrc(safeExternalUrl(mediaUrl));
      setLoading(false);
      return;
    }
    if (!mediaId) return;
    const cached = mediaCache.get(mediaId);
    if (cached) {
      setSrc(cached);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    loadChatMediaDataUrl(chatId, mediaId)
      .then((dataUrl) => {
        if (!active) return;
        if (dataUrl) {
          mediaCache.set(mediaId, dataUrl);
          setSrc(dataUrl);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [chatId, mediaId, mediaUrl]);

  const triggerDownload = async () => {
    if (!src) return;
    const a = document.createElement('a');
    a.href = src;
    a.download = fileName || `nfl_${kind}`;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (loading) {
    return (
      <div className="flex h-36 w-60 items-center justify-center rounded-xl bg-black/10 dark:bg-white/5">
        <Loader2 className="h-5 w-5 animate-spin text-[#64748b]" />
      </div>
    );
  }

  if (failed || !src) {
    return (
      <div className="flex h-28 w-56 flex-col items-center justify-center gap-1.5 rounded-xl bg-black/10 dark:bg-white/5 text-xs text-[#64748b]">
        <ImageOff className="h-5 w-5" />
        <span>Attachment unavailable</span>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className="space-y-1.5 max-w-[320px]">
        <video
          src={src}
          controls
          playsInline
          className="max-h-72 w-full rounded-xl bg-black"
        />
        <div className="flex items-center justify-between gap-2 text-[11px] opacity-80">
          <span className="truncate">{fileName || 'Video clip'}</span>
          <button
            type="button"
            onClick={triggerDownload}
            className="inline-flex shrink-0 items-center gap-1 hover:underline cursor-pointer"
          >
            <Download className="h-3 w-3" />
            Save
          </button>
        </div>
      </div>
    );
  }

  if (kind === 'file') {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-black/6 dark:bg-black/25 px-3 py-2.5 min-w-[230px] max-w-[300px]">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1d6feb] text-white">
          <FileText className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{fileName || 'Document'}</p>
          <p className="text-[11px] font-mono-tabular opacity-75">
            {fileSize > 0 ? formatFileSize(fileSize) : 'File attachment'}
          </p>
        </div>
        <button
          type="button"
          onClick={triggerDownload}
          aria-label={`Download ${fileName || 'file'}`}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
        >
          <Download className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative group/img">
      <button
        type="button"
        onClick={() => onPreview(src)}
        className="block overflow-hidden rounded-xl cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6feb]"
      >
        <img
          src={src}
          alt={alt || fileName || 'Shared photo'}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="max-h-72 w-full min-w-[200px] max-w-[320px] object-cover rounded-xl"
        />
      </button>
      <button
        type="button"
        onClick={triggerDownload}
        aria-label="Download photo"
        className="opacity-0 group-hover/img:opacity-100 transition-opacity absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
      >
        <Download className="h-4 w-4" />
      </button>
    </div>
  );
};

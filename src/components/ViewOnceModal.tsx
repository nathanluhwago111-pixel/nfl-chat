import React, { useEffect, useState } from 'react';
import {
  EyeOff,
  FileText,
  Flame,
  Loader2,
  X,
} from 'lucide-react';
import { loadChatMediaDataUrl, markMessageViewedOnce } from '../lib/chatService';
import { formatFileSize, safeExternalUrl } from '../lib/media';
import type { MessageDoc } from '../lib/types';

interface ViewOnceModalProps {
  chatId: string;
  message: MessageDoc;
  resolvedText: string;
  viewerUid: string;
  isDirectChat: boolean;
  onClose: () => void;
}

export const ViewOnceModal: React.FC<ViewOnceModalProps> = ({
  chatId,
  message,
  resolvedText,
  viewerUid,
  isDirectChat,
  onClose,
}) => {
  const [src, setSrc] = useState<string>(() =>
    message.mediaUrl ? safeExternalUrl(message.mediaUrl) : ''
  );
  const [loading, setLoading] = useState<boolean>(
    !message.mediaUrl && Boolean(message.mediaId) && message.type !== 'text'
  );
  const [error, setError] = useState('');
  const [textPreview, setTextPreview] = useState('');
  const [consumed, setConsumed] = useState(false);

  // Snapshot text/caption once when opened so wiping Firestore doesn't blank the active viewer
  const [snapshotText] = useState(resolvedText || message.text || '');
  const [snapshotFileName] = useState(message.fileName || 'Attachment');
  const [snapshotFileSize] = useState(message.fileSize || 0);
  const [snapshotMime] = useState(message.mediaMime || '');

  useEffect(() => {
    let active = true;

    const consume = async () => {
      if (consumed) return;
      setConsumed(true);
      try {
        await markMessageViewedOnce(chatId, message, viewerUid, isDirectChat);
      } catch {
        // Non-fatal if already marked
      }
    };

    const load = async () => {
      if (message.type === 'text') {
        await consume();
        return;
      }

      let mediaSrc = message.mediaUrl ? safeExternalUrl(message.mediaUrl) : '';
      if (!mediaSrc && message.mediaId) {
        try {
          setLoading(true);
          mediaSrc = await loadChatMediaDataUrl(chatId, message.mediaId);
        } catch {
          if (active) setError('Could not load this View Once attachment.');
          setLoading(false);
          return;
        }
      }

      if (!active) return;

      if (!mediaSrc) {
        setError('This View Once content is no longer available.');
        setLoading(false);
        return;
      }

      setSrc(mediaSrc);

      // For plain text/JSON/CSV/code files, decode inline for view-only reading
      if (
        message.type === 'file' &&
        mediaSrc.startsWith('data:') &&
        (snapshotMime.startsWith('text/') ||
          snapshotMime === 'application/json' ||
          /\.(txt|md|csv|json|xml|log)$/i.test(snapshotFileName))
      ) {
        try {
          const commaIdx = mediaSrc.indexOf(',');
          if (commaIdx >= 0) {
            const decoded = atob(mediaSrc.slice(commaIdx + 1));
            setTextPreview(decoded.slice(0, 40000));
          }
        } catch {
          // Fallback to metadata card
        }
      }

      setLoading(false);
      await consume();
    };

    load();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isAudioFile =
    message.type === 'voice' ||
    (message.type === 'file' && snapshotMime.startsWith('audio/'));

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Top Bar */}
      <div className="flex h-16 shrink-0 items-center justify-between px-4 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#10c998] text-[#10c998] text-xs font-bold shrink-0">
            1
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight">
              View Once · {message.senderName}
            </p>
            <p className="text-[11px] text-white/60 inline-flex items-center gap-1">
              <EyeOff className="h-3 w-3" />
              Disappears after you close this view
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close view once"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Viewer Body */}
      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-white/70">
            <Loader2 className="h-7 w-7 animate-spin text-[#10c998]" />
            <p className="text-xs">Opening View Once...</p>
          </div>
        ) : error ? (
          <div className="max-w-sm rounded-2xl bg-white/10 p-5 text-center space-y-2">
            <Flame className="h-7 w-7 text-amber-400 mx-auto" />
            <p className="text-sm font-semibold">{error}</p>
          </div>
        ) : message.type === 'text' ? (
          <div className="max-w-lg w-full rounded-2xl bg-white/10 border border-white/15 p-6 text-center space-y-3">
            <p className="text-lg sm:text-xl leading-relaxed whitespace-pre-wrap break-words">
              {snapshotText}
            </p>
          </div>
        ) : message.type === 'image' ? (
          <div className="flex flex-col items-center gap-3 max-w-full">
            <img
              src={src}
              alt="View once photo"
              draggable={false}
              className="max-h-[75vh] max-w-[92vw] rounded-xl object-contain pointer-events-none"
            />
            {snapshotText && (
              <p className="max-w-lg text-center text-sm text-white/90 whitespace-pre-wrap">
                {snapshotText}
              </p>
            )}
          </div>
        ) : message.type === 'video' ? (
          <div className="flex flex-col items-center gap-3 w-full max-w-2xl">
            <video
              src={src}
              controls
              autoPlay
              playsInline
              controlsList="nodownload noplaybackrate"
              disablePictureInPicture
              className="max-h-[75vh] w-full rounded-xl bg-black"
            />
            {snapshotText && (
              <p className="max-w-lg text-center text-sm text-white/90 whitespace-pre-wrap">
                {snapshotText}
              </p>
            )}
          </div>
        ) : isAudioFile ? (
          <div className="w-full max-w-sm rounded-2xl bg-white/10 border border-white/15 p-6 text-center space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-[#10c998] to-[#1d6feb]">
              <span className="text-2xl font-bold">1</span>
            </div>
            <div>
              <p className="text-sm font-bold truncate">{snapshotFileName}</p>
              <p className="text-xs text-white/60 mt-0.5">
                Listen once — cannot be replayed after closing
              </p>
            </div>
            <audio
              src={src}
              controls
              autoPlay
              controlsList="nodownload"
              className="w-full"
            />
            {snapshotText && (
              <p className="text-xs text-white/85 whitespace-pre-wrap pt-1">{snapshotText}</p>
            )}
          </div>
        ) : snapshotMime === 'application/pdf' ? (
          <div className="w-full max-w-3xl h-[76vh] rounded-xl overflow-hidden bg-white">
            <iframe
              src={`${src}#toolbar=0&navpanes=0`}
              title={snapshotFileName}
              className="w-full h-full border-0"
            />
          </div>
        ) : textPreview ? (
          <div className="w-full max-w-2xl max-h-[75vh] overflow-y-auto rounded-2xl bg-white/10 border border-white/15 p-5 space-y-2">
            <div className="flex items-center gap-2 text-xs text-white/70 pb-2 border-b border-white/10">
              <FileText className="h-4 w-4 text-[#10c998]" />
              <span className="truncate font-semibold">{snapshotFileName}</span>
            </div>
            <pre className="text-xs sm:text-sm whitespace-pre-wrap break-words font-mono text-white/95">
              {textPreview}
            </pre>
          </div>
        ) : (
          <div className="w-full max-w-sm rounded-2xl bg-white/10 border border-white/15 p-6 text-center space-y-3">
            <FileText className="h-12 w-12 text-[#10c998] mx-auto" />
            <p className="text-base font-bold break-words">{snapshotFileName}</p>
            <p className="text-xs text-white/65">
              {snapshotFileSize > 0 ? formatFileSize(snapshotFileSize) : 'File attachment'} · View
              Once opened
            </p>
            <p className="text-[11px] text-white/55">
              This file type can&apos;t be previewed inline without downloading, and downloading is
              disabled for View Once privacy.
            </p>
          </div>
        )}
      </div>

      {/* Bottom close CTA */}
      <div className="shrink-0 p-4 border-t border-white/10 flex justify-center">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl bg-[#10c998] hover:opacity-95 px-6 py-2.5 text-sm font-bold text-[#052e2b] cursor-pointer"
        >
          Close &amp; Hide Forever
        </button>
      </div>
    </div>
  );
};

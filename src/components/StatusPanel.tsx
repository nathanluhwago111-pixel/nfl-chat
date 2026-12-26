import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Headphones,
  Image as ImageIcon,
  Mic,
  Plus,
  Square,
  Trash2,
  Type,
  Video,
  X,
} from 'lucide-react';
import { deleteStatus, markStatusViewed, publishStatus, toggleStatusReaction } from '../lib/chatService';
import {
  blobToDataUrl,
  compressImageToDataUrl,
  formatDuration,
  formatFileSize,
  formatRelativeTime,
  QUICK_REACTIONS,
  STATUS_COLORS,
  validateAudioFile,
  validateVideoFile,
} from '../lib/media';
import type { ContactEntry, StatusDoc, StatusType, UserProfile } from '../lib/types';
import { Avatar } from './Avatar';
import type { ProfilePhotoTarget } from './ProfilePhotoViewerModal';

interface StatusPanelProps {
  me: UserProfile;
  statuses: StatusDoc[];
  usersById: Record<string, UserProfile>;
  savedContacts: Record<string, ContactEntry>;
  onViewProfilePhoto: (target: ProfilePhotoTarget) => void;
}

interface StatusGroup {
  userId: string;
  userName: string;
  userPhotoURL: string;
  items: StatusDoc[];
  hasUnseen: boolean;
}

const EQ_BAR_HEIGHTS = [16, 28, 42, 34, 52, 26, 46, 38, 22, 48, 30, 18];

export const StatusPanel: React.FC<StatusPanelProps> = ({
  me,
  statuses,
  usersById,
  savedContacts,
  onViewProfilePhoto,
}) => {
  const [composerOpen, setComposerOpen] = useState(false);
  const [composeMode, setComposeMode] = useState<StatusType>('text');
  const [caption, setCaption] = useState('');
  const [bgColor, setBgColor] = useState(STATUS_COLORS[0]);
  const [imagePreview, setImagePreview] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState('');
  const [recordedDataUrl, setRecordedDataUrl] = useState('');
  const [recordedMime, setRecordedMime] = useState('');
  const [durationSec, setDurationSec] = useState(0);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');

  const [viewerGroup, setViewerGroup] = useState<StatusGroup | null>(null);
  const [viewerIdx, setViewerIdx] = useState(0);
  const [showViewersList, setShowViewersList] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);

  // Clean up object URLs & recorder on unmount
  useEffect(() => {
    return () => {
      if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      mediaRecorderRef.current?.stream?.getTracks().forEach((t) => t.stop());
    };
  }, [mediaPreviewUrl]);

  const resetComposer = () => {
    if (recording) stopRecording(true);
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setComposeMode('text');
    setCaption('');
    setImagePreview('');
    setSelectedFile(null);
    setMediaPreviewUrl('');
    setRecordedDataUrl('');
    setRecordedMime('');
    setDurationSec(0);
    setRecSec(0);
    setError('');
  };

  const closeComposer = () => {
    resetComposer();
    setComposerOpen(false);
  };

  const activeStatuses = useMemo(() => {
    const nowMs = Date.now();
    return statuses.filter((s) => {
      const exp = s.expiresAt?.toMillis?.() ?? nowMs + 1000;
      return exp > nowMs;
    });
  }, [statuses]);

  const { myStatuses, otherGroups } = useMemo(() => {
    const mine: StatusDoc[] = [];
    const byUser = new Map<string, StatusDoc[]>();
    for (const s of activeStatuses) {
      if (s.userId === me.uid) {
        mine.push(s);
      } else if (!savedContacts[s.userId]?.hidden) {
        const list = byUser.get(s.userId) || [];
        list.push(s);
        byUser.set(s.userId, list);
      }
    }
    const sortAsc = (a: StatusDoc, b: StatusDoc) =>
      (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0);
    mine.sort(sortAsc);
    const groups: StatusGroup[] = [];
    byUser.forEach((items, userId) => {
      items.sort(sortAsc);
      const last = items[items.length - 1];
      groups.push({
        userId,
        userName: last.userName,
        userPhotoURL: last.userPhotoURL,
        items,
        hasUnseen: items.some((i) => !i.viewedBy.includes(me.uid)),
      });
    });
    groups.sort((a, b) => Number(b.hasUnseen) - Number(a.hasUnseen));
    return { myStatuses: mine, otherGroups: groups };
  }, [activeStatuses, me.uid, savedContacts]);

  const openViewer = (group: StatusGroup) => {
    setViewerGroup(group);
    setViewerIdx(0);
    const first = group.items[0];
    if (first && first.userId !== me.uid) {
      markStatusViewed(first.id, first.viewedBy, me.uid);
    }
  };

  const stepViewer = (delta: number) => {
    if (!viewerGroup) return;
    const next = viewerIdx + delta;
    if (next < 0) return;
    if (next >= viewerGroup.items.length) {
      setViewerGroup(null);
      return;
    }
    setViewerIdx(next);
    const item = viewerGroup.items[next];
    if (item && item.userId !== me.uid) {
      markStatusViewed(item.id, item.viewedBy, me.uid);
    }
  };

  const handlePickImage = async (file: File) => {
    setError('');
    try {
      const compressed = await compressImageToDataUrl(file, 960);
      setImagePreview(compressed.dataUrl);
      setSelectedFile(null);
      setRecordedDataUrl('');
      setComposeMode('image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handlePickVideo = (file: File) => {
    setError('');
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setSelectedFile(file);
    setRecordedDataUrl('');
    setMediaPreviewUrl(URL.createObjectURL(file));
    setDurationSec(0);
    setComposeMode('video');
  };

  const handlePickAudioFile = (file: File) => {
    setError('');
    const validationErr = validateAudioFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setSelectedFile(file);
    setRecordedDataUrl('');
    setMediaPreviewUrl(URL.createObjectURL(file));
    setDurationSec(0);
    setComposeMode('audio');
  };

  const startRecording = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser. Try uploading an audio file.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const elapsed = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        const blob = new Blob(recChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        try {
          const dataUrl = await blobToDataUrl(blob);
          if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
          setSelectedFile(null);
          setRecordedDataUrl(dataUrl);
          setRecordedMime(blob.type || 'audio/webm');
          setMediaPreviewUrl(URL.createObjectURL(blob));
          setDurationSec(elapsed);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Recording too large. Keep it under 45s.');
        }
      };

      mediaRecorderRef.current = recorder;
      recStartRef.current = Date.now();
      setRecSec(0);
      setRecording(true);
      recorder.start();
      recTimerRef.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - recStartRef.current) / 1000);
        setRecSec(s);
        if (s >= 55) stopRecording(false);
      }, 400);
    } catch {
      setError('Microphone permission denied. You can upload an audio file instead.');
    }
  };

  const stopRecording = (discard: boolean) => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    setRecording(false);
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      if (discard) {
        rec.ondataavailable = null;
        rec.onstop = () => {
          rec.stream.getTracks().forEach((t) => t.stop());
        };
      }
      rec.stop();
    }
    mediaRecorderRef.current = null;
  };

  const handlePublish = async () => {
    setError('');
    if (composeMode === 'text' && !caption.trim()) {
      setError('Write something to share.');
      return;
    }
    if (composeMode === 'image' && !imagePreview) {
      setError('Select a photo to share.');
      return;
    }
    if (composeMode === 'video' && !selectedFile) {
      setError('Select a video clip to share.');
      return;
    }
    if (composeMode === 'audio' && !selectedFile && !recordedDataUrl) {
      setError('Record a voice update or choose an audio file.');
      return;
    }

    setPublishing(true);
    try {
      await publishStatus({
        user: me,
        type: composeMode,
        caption,
        bgColor,
        mediaDataUrl:
          composeMode === 'image'
            ? imagePreview
            : composeMode === 'audio' && recordedDataUrl
              ? recordedDataUrl
              : '',
        mediaFile:
          composeMode === 'video' || (composeMode === 'audio' && !recordedDataUrl)
            ? selectedFile || undefined
            : undefined,
        mediaMime:
          composeMode === 'audio' && recordedDataUrl
            ? recordedMime
            : selectedFile?.type || '',
        fileName:
          composeMode === 'audio' && recordedDataUrl
            ? 'voice_status.webm'
            : selectedFile?.name || '',
        durationSec,
      });
      closeComposer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish status.');
    } finally {
      setPublishing(false);
    }
  };

  const handleDeleteCurrent = async (item: StatusDoc) => {
    await deleteStatus(item.id);
    if (!viewerGroup) return;
    const remaining = viewerGroup.items.filter((i) => i.id !== item.id);
    if (remaining.length === 0) {
      setViewerGroup(null);
    } else {
      setViewerGroup({ ...viewerGroup, items: remaining });
      setViewerIdx(Math.min(viewerIdx, remaining.length - 1));
    }
  };

  const currentItem = viewerGroup?.items[viewerIdx] || null;
  const currentMediaSrc = currentItem ? currentItem.mediaDataUrl || currentItem.mediaUrl || '' : '';
  const isTimedSlide =
    currentItem?.type === 'text' || currentItem?.type === 'image';

  const typeLabel = (type: StatusType) =>
    type === 'video' ? 'Video' : type === 'audio' ? 'Audio' : type === 'image' ? 'Photo' : 'Update';

  return (
    <div className="flex h-full flex-col">
      {/* My status row */}
      <div className="px-3 py-2">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
          <button
            type="button"
            onClick={() =>
              onViewProfilePhoto({
                name: me.displayName,
                src: me.photoURL,
                subtitle: `@${me.username || 'nfl_user'}`,
              })
            }
            aria-label="View my profile picture"
            className="shrink-0 rounded-full cursor-pointer"
          >
            <Avatar
              name={me.displayName}
              src={me.photoURL}
              size="lg"
              ring={myStatuses.length > 0 ? 'unseen' : 'none'}
            />
          </button>
          <button
            type="button"
            onClick={() => {
              if (myStatuses.length > 0) {
                openViewer({
                  userId: me.uid,
                  userName: 'My status',
                  userPhotoURL: me.photoURL,
                  items: myStatuses,
                  hasUnseen: false,
                });
              } else {
                setComposerOpen(true);
              }
            }}
            className="flex flex-1 items-center gap-3 text-left min-w-0 cursor-pointer"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium text-[#111b21] dark:text-[#e9edef]">
                My status
              </p>
              <p className="truncate text-[13px] text-[#667781] dark:text-[#8696a0]">
                {myStatuses.length > 0
                  ? `${myStatuses.length} update${myStatuses.length > 1 ? 's' : ''} · ${formatRelativeTime(
                      myStatuses[myStatuses.length - 1].createdAt?.toDate?.() || null
                    )}`
                  : 'Share text, photo, video, or audio'}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            aria-label="New status update"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-white hover:bg-[#1558c4] transition-colors cursor-pointer"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Others */}
      <div className="flex-1 overflow-y-auto thin-scroll px-3 pb-4">
        <div className="px-2 pt-3 pb-2 text-xs font-medium text-[#1d6feb]">
          Recent updates
        </div>
        {otherGroups.length === 0 ? (
          <p className="px-2 py-6 text-sm text-[#667781] dark:text-[#8696a0]">
            Photos, videos, audio clips, and text updates stay live here for 24 hours.
          </p>
        ) : (
          <div className="space-y-0.5">
            {otherGroups.map((group) => {
              const latest = group.items[group.items.length - 1];
              return (
                <div
                  key={group.userId}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onViewProfilePhoto({
                        name: group.userName,
                        src: group.userPhotoURL,
                      })
                    }
                    aria-label={`View ${group.userName} photo`}
                    className="shrink-0 rounded-full cursor-pointer"
                  >
                    <Avatar
                      name={group.userName}
                      src={group.userPhotoURL}
                      size="lg"
                      ring={group.hasUnseen ? 'unseen' : 'seen'}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => openViewer(group)}
                    className="min-w-0 flex-1 text-left border-b border-black/6 dark:border-white/6 pb-2.5 cursor-pointer"
                  >
                    <p className="truncate text-[15px] font-medium text-[#111b21] dark:text-[#e9edef]">
                      {group.userName}
                    </p>
                    <p className="truncate text-[13px] text-[#667781] dark:text-[#8696a0]">
                      {typeLabel(latest.type)} · {formatRelativeTime(latest.createdAt?.toDate?.() || null)}
                    </p>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md overflow-hidden rounded-2xl bg-[#111b21] text-white border border-white/10 animate-sheet-up">
            <div className="flex items-center justify-between gap-2 px-3 py-3 border-b border-white/10">
              <div className="flex items-center gap-1 p-1 bg-white/5 rounded-lg overflow-x-auto">
                {(
                  [
                    { id: 'text', label: 'Text', icon: Type },
                    { id: 'image', label: 'Photo', icon: ImageIcon },
                    { id: 'video', label: 'Video', icon: Video },
                    { id: 'audio', label: 'Audio', icon: Headphones },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setError('');
                      setComposeMode(id);
                      if (id === 'image' && !imagePreview) imageInputRef.current?.click();
                      if (id === 'video' && !selectedFile) videoInputRef.current?.click();
                    }}
                    className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer shrink-0 ${
                      composeMode === id ? 'bg-[#1d6feb] text-white' : 'text-[#aebac1] hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={closeComposer}
                aria-label="Close composer"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Hidden file pickers */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePickImage(file);
                e.target.value = '';
              }}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePickVideo(file);
                e.target.value = '';
              }}
            />
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4,audio/webm,audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePickAudioFile(file);
                e.target.value = '';
              }}
            />

            {/* Text Mode */}
            {composeMode === 'text' && (
              <div
                style={{ backgroundColor: bgColor }}
                className="flex min-h-[280px] flex-col items-center justify-center p-6 transition-colors"
              >
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value.slice(0, 500))}
                  placeholder="Type a status update..."
                  rows={4}
                  className="w-full resize-none bg-transparent text-center text-2xl font-semibold text-white placeholder-white/60 focus:outline-none"
                />
                <div className="mt-6 flex items-center gap-2">
                  {STATUS_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setBgColor(color)}
                      style={{ backgroundColor: color }}
                      aria-label={`Select color ${color}`}
                      className={`h-7 w-7 rounded-full border-2 cursor-pointer transition-transform ${
                        bgColor === color ? 'border-white scale-110' : 'border-white/30'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Image Mode */}
            {composeMode === 'image' && (
              <div className="bg-[#0b141a]">
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Status preview"
                    className="max-h-72 w-full object-contain"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="flex h-60 w-full flex-col items-center justify-center gap-2 text-sm text-[#aebac1] hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="h-8 w-8" />
                    Choose a photo
                  </button>
                )}
                <div className="p-3 border-t border-white/10">
                  <input
                    value={caption}
                    onChange={(e) => setCaption(e.target.value.slice(0, 500))}
                    placeholder="Add a caption..."
                    className="w-full rounded-lg bg-[#202c33] px-3 py-2 text-sm text-white placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#1d6feb]"
                  />
                </div>
              </div>
            )}

            {/* Video Mode */}
            {composeMode === 'video' && (
              <div className="bg-[#0b141a]">
                {selectedFile && mediaPreviewUrl ? (
                  <div className="relative">
                    <video
                      src={mediaPreviewUrl}
                      controls
                      playsInline
                      onLoadedMetadata={(e) => {
                        const dur = (e.currentTarget as HTMLVideoElement).duration;
                        if (Number.isFinite(dur)) setDurationSec(Math.round(dur));
                      }}
                      className="max-h-72 w-full bg-black object-contain"
                    />
                    <div className="flex items-center justify-between px-3 py-1.5 text-[11px] text-[#aebac1] bg-black/50">
                      <span className="truncate max-w-[65%]">{selectedFile.name}</span>
                      <span className="font-mono-tabular">
                        {formatFileSize(selectedFile.size)}
                        {durationSec > 0 ? ` · ${formatDuration(durationSec)}` : ''}
                      </span>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    className="flex h-60 w-full flex-col items-center justify-center gap-2 text-sm text-[#aebac1] hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <Video className="h-8 w-8" />
                    <span>Choose a video (MP4, WebM, MOV)</span>
                    <span className="text-[11px] text-[#8696a0]">Up to 15 MB · clips under 250 KB post instantly</span>
                  </button>
                )}
                <div className="p-3 border-t border-white/10 flex items-center gap-2">
                  <input
                    value={caption}
                    onChange={(e) => setCaption(e.target.value.slice(0, 500))}
                    placeholder="Add a caption..."
                    className="flex-1 rounded-lg bg-[#202c33] px-3 py-2 text-sm text-white placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#1d6feb]"
                  />
                  {selectedFile && (
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="rounded-lg bg-white/10 hover:bg-white/15 px-3 py-2 text-xs text-white cursor-pointer"
                    >
                      Change
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Audio Mode (Record live OR Upload file) */}
            {composeMode === 'audio' && (
              <div style={{ backgroundColor: bgColor }} className="transition-colors">
                <div className="flex min-h-[240px] flex-col items-center justify-center gap-4 p-6 text-center">
                  {mediaPreviewUrl ? (
                    <>
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15">
                        <Headphones className="h-7 w-7 text-white" />
                      </div>
                      <p className="text-sm font-medium text-white truncate max-w-full">
                        {recordedDataUrl
                          ? `Voice status (${formatDuration(durationSec)})`
                          : selectedFile?.name || 'Audio clip'}
                      </p>
                      <audio
                        src={mediaPreviewUrl}
                        controls
                        onLoadedMetadata={(e) => {
                          const dur = (e.currentTarget as HTMLAudioElement).duration;
                          if (!recordedDataUrl && Number.isFinite(dur)) {
                            setDurationSec(Math.round(dur));
                          }
                        }}
                        className="w-full max-w-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
                          setMediaPreviewUrl('');
                          setSelectedFile(null);
                          setRecordedDataUrl('');
                          setDurationSec(0);
                        }}
                        className="text-xs text-white/80 hover:text-white underline cursor-pointer"
                      >
                        Remove &amp; choose another
                      </button>
                    </>
                  ) : recording ? (
                    <>
                      <div className="flex items-end justify-center gap-1 h-12">
                        {EQ_BAR_HEIGHTS.slice(0, 8).map((h, i) => (
                          <div
                            key={i}
                            style={{ height: `${h}px`, animationDelay: `${i * 90}ms` }}
                            className="w-1.5 rounded-full bg-white animate-eq-bar"
                          />
                        ))}
                      </div>
                      <p className="font-mono-tabular text-lg font-semibold text-white">
                        {formatDuration(recSec)}
                      </p>
                      <button
                        type="button"
                        onClick={() => stopRecording(false)}
                        className="inline-flex items-center gap-2 rounded-full bg-red-500 hover:bg-red-600 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
                      >
                        <Square className="h-4 w-4 fill-current" />
                        Stop recording
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={startRecording}
                        className="flex h-16 w-16 items-center justify-center rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors cursor-pointer"
                        aria-label="Record voice status"
                      >
                        <Mic className="h-7 w-7" />
                      </button>
                      <div>
                        <p className="text-sm font-semibold text-white">Record a voice status</p>
                        <p className="text-xs text-white/75 mt-0.5">or upload an audio file (MP3, WAV, M4A)</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => audioInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-black/25 hover:bg-black/35 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Headphones className="h-3.5 w-3.5" />
                        Upload audio file
                      </button>
                    </>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    {STATUS_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setBgColor(color)}
                        style={{ backgroundColor: color }}
                        aria-label={`Select color ${color}`}
                        className={`h-6 w-6 rounded-full border-2 cursor-pointer transition-transform ${
                          bgColor === color ? 'border-white scale-110' : 'border-white/30'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <div className="p-3 bg-[#0b141a]/80 border-t border-white/10">
                  <input
                    value={caption}
                    onChange={(e) => setCaption(e.target.value.slice(0, 500))}
                    placeholder="Add a caption or song title..."
                    className="w-full rounded-lg bg-[#202c33] px-3 py-2 text-sm text-white placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#1d6feb]"
                  />
                </div>
              </div>
            )}

            {error && <p className="px-4 pt-2 text-xs text-red-400">{error}</p>}
            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-white/10">
              <button
                type="button"
                onClick={closeComposer}
                className="rounded-lg px-4 py-2 text-sm text-[#aebac1] hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishing || recording}
                onClick={handlePublish}
                className="rounded-lg bg-[#1d6feb] hover:bg-[#1558c4] disabled:opacity-60 px-5 py-2 text-sm font-medium text-white cursor-pointer"
              >
                {publishing ? 'Sharing...' : 'Share status'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Story Viewer Modal */}
      {viewerGroup && currentItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b141a]/95 p-4">
          <div className="relative flex h-full max-h-[680px] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-[#111b21] border border-white/10">
            {/* Progress bars */}
            <div className="absolute top-0 left-0 right-0 z-20 p-3 bg-gradient-to-b from-black/70 to-transparent">
              <div className="flex gap-1">
                {viewerGroup.items.map((item, idx) => (
                  <div key={item.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
                    <div
                      key={`${item.id}-${viewerIdx}`}
                      onAnimationEnd={() => {
                        if (idx === viewerIdx && isTimedSlide) stepViewer(1);
                      }}
                      className={`h-full bg-white ${
                        idx < viewerIdx
                          ? 'w-full'
                          : idx === viewerIdx
                            ? isTimedSlide
                              ? 'w-full animate-status-progress'
                              : 'w-full opacity-90'
                            : 'w-0'
                      }`}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between text-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      onViewProfilePhoto({
                        name: viewerGroup.userId === me.uid ? me.displayName : viewerGroup.userName,
                        src: viewerGroup.userPhotoURL,
                      })
                    }
                    aria-label="View profile picture"
                    className="shrink-0 rounded-full cursor-pointer"
                  >
                    <Avatar name={viewerGroup.userName} src={viewerGroup.userPhotoURL} size="sm" />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{viewerGroup.userName}</p>
                    <p className="text-[11px] text-white/75">
                      {typeLabel(currentItem.type)} ·{' '}
                      {formatRelativeTime(currentItem.createdAt?.toDate?.() || null)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {currentItem.userId === me.uid && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCurrent(currentItem)}
                      aria-label="Delete status"
                      className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewerGroup(null)}
                    aria-label="Close status viewer"
                    className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Slide Body */}
            <div
              style={{
                backgroundColor:
                  currentItem.type === 'text' || currentItem.type === 'audio'
                    ? currentItem.bgColor
                    : '#0b141a',
              }}
              className="flex flex-1 items-center justify-center p-6 pt-20 text-center"
            >
              {currentItem.type === 'image' && currentMediaSrc ? (
                <img
                  src={currentMediaSrc}
                  alt={currentItem.caption || 'Status photo'}
                  className="max-h-full max-w-full object-contain rounded-lg"
                />
              ) : currentItem.type === 'video' && currentMediaSrc ? (
                <video
                  key={currentItem.id}
                  src={currentMediaSrc}
                  controls
                  autoPlay
                  playsInline
                  onEnded={() => stepViewer(1)}
                  className="max-h-full max-w-full rounded-lg bg-black"
                />
              ) : currentItem.type === 'audio' && currentMediaSrc ? (
                <div className="flex w-full flex-col items-center gap-5 px-4">
                  <div className="flex items-end justify-center gap-1.5 h-16">
                    {EQ_BAR_HEIGHTS.map((h, i) => (
                      <div
                        key={i}
                        style={{ height: `${h}px`, animationDelay: `${i * 75}ms` }}
                        className="w-2 rounded-full bg-white/85 animate-eq-bar"
                      />
                    ))}
                  </div>
                  <div className="max-w-full">
                    <p className="text-lg font-semibold text-white">
                      {currentItem.caption || currentItem.fileName || 'Audio status'}
                    </p>
                    {currentItem.durationSec ? (
                      <p className="mt-1 text-xs font-mono-tabular text-white/75">
                        {formatDuration(currentItem.durationSec)}
                      </p>
                    ) : null}
                  </div>
                  <audio
                    key={currentItem.id}
                    src={currentMediaSrc}
                    controls
                    autoPlay
                    onEnded={() => stepViewer(1)}
                    className="w-full max-w-xs"
                  />
                </div>
              ) : (
                <p className="text-2xl font-semibold text-white leading-snug whitespace-pre-wrap break-words">
                  {currentItem.caption}
                </p>
              )}
            </div>

            {/* Navigation buttons */}
            <button
              type="button"
              onClick={() => stepViewer(-1)}
              aria-label="Previous status"
              className="absolute left-2 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/30 text-white hover:bg-black/50 cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => stepViewer(1)}
              aria-label="Next status"
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/30 text-white hover:bg-black/50 cursor-pointer"
            >
              <ChevronRight className="h-5 w-5" />
            </button>

            {/* Footer: Reactions + Viewers List */}
            <div className="bg-black/80 px-4 py-3 text-white space-y-2.5">
              {(currentItem.type === 'image' || currentItem.type === 'video') &&
                currentItem.caption && (
                  <p className="text-center text-sm">{currentItem.caption}</p>
                )}

              {/* Quick Emoji Reactions */}
              {currentItem.userId !== me.uid && (
                <div className="flex items-center justify-center gap-1.5">
                  {QUICK_REACTIONS.map((emoji) => {
                    const selected = currentItem.reactions?.[me.uid] === emoji;
                    return (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          toggleStatusReaction(
                            currentItem.id,
                            currentItem.reactions,
                            me.uid,
                            emoji
                          );
                          // Optimistically mirror in viewer state
                          setViewerGroup((prev) => {
                            if (!prev) return prev;
                            return {
                              ...prev,
                              items: prev.items.map((it) => {
                                if (it.id !== currentItem.id) return it;
                                const next = { ...(it.reactions || {}) };
                                if (next[me.uid] === emoji) delete next[me.uid];
                                else next[me.uid] = emoji;
                                return { ...it, reactions: next };
                              }),
                            };
                          });
                        }}
                        className={`flex h-9 w-9 items-center justify-center rounded-full text-lg transition-transform cursor-pointer ${
                          selected
                            ? 'bg-white/25 scale-110 ring-1 ring-white/50'
                            : 'bg-white/10 hover:bg-white/20'
                        }`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Viewers toggle for own statuses */}
              {currentItem.userId === me.uid && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setShowViewersList((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 px-3 py-1 text-xs text-white font-mono-tabular cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>
                      {currentItem.viewedBy.filter((id) => id !== me.uid).length} views
                      {Object.keys(currentItem.reactions || {}).length > 0
                        ? ` · ${Object.keys(currentItem.reactions || {}).length} reactions`
                        : ''}
                    </span>
                  </button>

                  {showViewersList && (
                    <div className="mt-2.5 max-h-36 overflow-y-auto thin-scroll rounded-xl bg-white/10 p-2 text-left space-y-1.5">
                      {currentItem.viewedBy.filter((id) => id !== me.uid).length === 0 ? (
                        <p className="py-2 text-center text-xs text-white/65">No views yet</p>
                      ) : (
                        currentItem.viewedBy
                          .filter((id) => id !== me.uid)
                          .map((uid) => {
                            const viewer = usersById[uid];
                            const reaction = currentItem.reactions?.[uid];
                            return (
                              <div key={uid} className="flex items-center justify-between gap-2 px-1.5 py-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onViewProfilePhoto({
                                        name: viewer?.displayName || 'NFL Chatter Member',
                                        src: viewer?.photoURL || '',
                                        subtitle: viewer?.username ? `@${viewer.username}` : undefined,
                                      })
                                    }
                                    aria-label={`View ${viewer?.displayName || 'Member'} photo`}
                                    className="shrink-0 rounded-full cursor-pointer"
                                  >
                                    <Avatar
                                      name={viewer?.displayName || 'Member'}
                                      src={viewer?.photoURL || ''}
                                      size="sm"
                                    />
                                  </button>
                                  <div className="min-w-0">
                                    <p className="truncate text-xs font-semibold text-white">
                                      {viewer?.displayName || 'NFL Chatter Member'}
                                    </p>
                                    {viewer?.username && (
                                      <p className="truncate text-[10px] text-white/60">
                                        @{viewer.username}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                {reaction && <span className="text-base">{reaction}</span>}
                              </div>
                            );
                          })
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

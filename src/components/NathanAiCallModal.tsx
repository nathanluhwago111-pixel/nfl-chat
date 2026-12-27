import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Captions,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  UserRound,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { formatDuration } from '../lib/media';
import {
  clearNathanAvatarConfig,
  DEFAULT_AVATAR_CONFIG,
  detectGestureFromText,
  GESTURE_LABELS,
  loadNathanAvatarConfig,
  saveNathanAvatarConfig,
  type AvatarGesture,
  type NathanAvatarConfig,
} from '../lib/nathanAvatar';
import {
  appendCallTranscriptToChat,
  type NathanCallTranscriptEntry,
} from '../lib/nathanCallHistory';
import {
  DEFAULT_NATHAN_VOICE,
  normalizeNathanVoiceId,
  type NathanVoiceId,
} from '../lib/nathanVoices';
import { unlockAudioEngine } from '../lib/ringtone';
import type { UserProfile } from '../lib/types';
import { AvatarSetupDrawer } from './AvatarSetupDrawer';
import { NathanAiAvatarCanvas } from './NathanAiAvatarCanvas';
import { NathanAiIcon } from './NathanAiIcon';

type LiveCallPhase = 'connecting' | 'connected' | 'error' | 'ended';
export type NathanCallMode = 'audio' | 'video';

interface TranscriptTurn {
  id: string;
  speaker: 'user' | 'ai';
  text: string;
  isFinal: boolean;
}

interface NathanAiCallModalProps {
  me: UserProfile;
  voice?: NathanVoiceId;
  initialMode?: NathanCallMode;
  onClose: () => void;
}

function downsampleTo16kPcmBase64(input: Float32Array, sourceRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;
  if (sourceRate === targetRate) {
    samples = input;
  } else {
    const ratio = sourceRate / targetRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] ?? 0;
      const s1 = input[idx + 1] ?? s0;
      samples[i] = s0 + (s1 - s0) * frac;
    }
  }

  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64PcmToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function formatMicError(err: unknown): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Your browser does not support microphone access. Make sure you are on HTTPS.';
  }
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Allow microphone access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is already in use by another app.';
  }
  return err instanceof Error ? err.message : 'Unable to start call.';
}

export const NathanAiCallModal: React.FC<NathanAiCallModalProps> = ({
  me,
  voice = DEFAULT_NATHAN_VOICE,
  initialMode = 'audio',
  onClose,
}) => {
  const selectedVoice = normalizeNathanVoiceId(voice);
  const [callMode, setCallMode] = useState<NathanCallMode>(initialMode);
  const [phase, setPhase] = useState<LiveCallPhase>('connecting');
  const [statusNote, setStatusNote] = useState(
    initialMode === 'video' ? 'Starting video call...' : 'Calling Nathan AI...'
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [selfCamOn, setSelfCamOn] = useState(false);
  const [selfCamNotice, setSelfCamNotice] = useState('');
  const [showCaptions, setShowCaptions] = useState(true);
  const [avatarDrawerOpen, setAvatarDrawerOpen] = useState(false);
  const [demoSpeaking, setDemoSpeaking] = useState(false);
  const [avatarConfig, setAvatarConfig] = useState<NathanAvatarConfig>(() =>
    loadNathanAvatarConfig(me.uid)
  );
  const [gesture, setGesture] = useState<AvatarGesture>('idle');
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string>(selectedVoice);
  const [transcripts, setTranscripts] = useState<TranscriptTurn[]>([]);
  const [attempt, setAttempt] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const selfVideoStreamRef = useRef<MediaStream | null>(null);
  const selfVideoElRef = useRef<HTMLVideoElement | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const zeroGainRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const connectedAtRef = useRef<number | null>(null);
  const closedRef = useRef(false);
  const readyRef = useRef(false);
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const speakerMutedRef = useRef(false);
  speakerMutedRef.current = speakerMuted;
  const userSpeakingRef = useRef(false);
  userSpeakingRef.current = userSpeaking;
  const gestureTimerRef = useRef<number | null>(null);
  const demoTimerRef = useRef<number | null>(null);
  const pendingAutoHangupRef = useRef(false);
  const aiTurnDoneRef = useRef(false);
  const autoHangupTimerRef = useRef<number | null>(null);
  const autoHangupHardTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const fullTranscriptsRef = useRef<Array<NathanCallTranscriptEntry & { isFinal: boolean }>>([]);
  const callSavedRef = useRef(false);
  const callModeRef = useRef<NathanCallMode>(initialMode);
  callModeRef.current = callMode;
  const transcriptsEndRef = useRef<HTMLDivElement | null>(null);

  const persistCurrentCallTranscript = useCallback(() => {
    if (callSavedRef.current) return;
    const entries = fullTranscriptsRef.current;
    if (entries.length === 0) return;
    callSavedRef.current = true;
    const duration = connectedAtRef.current
      ? Math.floor((Date.now() - connectedAtRef.current) / 1000)
      : 0;
    appendCallTranscriptToChat(
      me.uid,
      entries.map(({ id, speaker, text, createdAt }) => ({ id, speaker, text, createdAt })),
      callModeRef.current,
      duration
    );
  }, [me.uid]);

  const triggerGesture = useCallback((next: AvatarGesture, durationMs = 3600) => {
    setGesture(next);
    if (gestureTimerRef.current) {
      window.clearTimeout(gestureTimerRef.current);
      gestureTimerRef.current = null;
    }
    if (next !== 'idle') {
      gestureTimerRef.current = window.setTimeout(() => {
        setGesture('idle');
        gestureTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  const stopSelfCamera = useCallback(() => {
    if (selfVideoStreamRef.current) {
      selfVideoStreamRef.current.getTracks().forEach((t) => t.stop());
      selfVideoStreamRef.current = null;
    }
    if (selfVideoElRef.current) {
      selfVideoElRef.current.srcObject = null;
    }
    setSelfCamOn(false);
  }, []);

  const handleToggleSelfCamera = async () => {
    setSelfCamNotice('');
    if (selfCamOn) {
      stopSelfCamera();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setSelfCamNotice('Camera is unavailable in this browser.');
      return;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 360 }, height: { ideal: 480 } },
        audio: false,
      });
      if (closedRef.current) {
        camStream.getTracks().forEach((t) => t.stop());
        return;
      }
      selfVideoStreamRef.current = camStream;
      setSelfCamOn(true);
      if (selfVideoElRef.current) {
        selfVideoElRef.current.srcObject = camStream;
        await selfVideoElRef.current.play().catch(() => {});
      }
    } catch {
      setSelfCamNotice('Camera permission denied.');
    }
  };

  useEffect(() => {
    if (selfCamOn && selfVideoElRef.current && selfVideoStreamRef.current) {
      selfVideoElRef.current.srcObject = selfVideoStreamRef.current;
      void selfVideoElRef.current.play().catch(() => {});
    }
  }, [selfCamOn, callMode]);

  useEffect(() => {
    transcriptsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts]);

  useEffect(() => {
    if (phase !== 'connected') return;
    if (!connectedAtRef.current) connectedAtRef.current = Date.now();
    const timer = window.setInterval(() => {
      if (connectedAtRef.current) {
        setElapsedSec(Math.floor((Date.now() - connectedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Prevent automatic PWA SW reload while live call is active
  useEffect(() => {
    document.documentElement.dataset.nflInCall = '1';
    return () => {
      delete document.documentElement.dataset.nflInCall;
      window.dispatchEvent(new CustomEvent('nfl:call-ended'));
    };
  }, []);

  useEffect(() => {
    if (!outputGainRef.current) return;
    outputGainRef.current.gain.value = speakerMuted ? 0 : 1;
  }, [speakerMuted]);

  const stopAllPlayback = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore stopped source
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setAiSpeaking(false);
  };

  const cleanupResources = () => {
    persistCurrentCallTranscript();
    closedRef.current = true;
    readyRef.current = false;

    if (gestureTimerRef.current) {
      window.clearTimeout(gestureTimerRef.current);
      gestureTimerRef.current = null;
    }
    if (demoTimerRef.current) {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    if (autoHangupTimerRef.current) {
      window.clearTimeout(autoHangupTimerRef.current);
      autoHangupTimerRef.current = null;
    }
    if (autoHangupHardTimerRef.current) {
      window.clearTimeout(autoHangupHardTimerRef.current);
      autoHangupHardTimerRef.current = null;
    }
    pendingAutoHangupRef.current = false;
    aiTurnDoneRef.current = false;

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'hangup' }));
        }
        ws.close();
      } catch {
        // Ignore ws close
      }
    }

    stopAllPlayback();
    stopSelfCamera();

    try {
      processorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    processorRef.current = null;

    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      // Ignore
    }
    sourceNodeRef.current = null;

    try {
      zeroGainRef.current?.disconnect();
    } catch {
      // Ignore
    }
    zeroGainRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    analyserRef.current = null;

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    outputGainRef.current = null;
  };

  const appendTranscript = (speaker: 'user' | 'ai', chunk: string, finalize = false) => {
    const clean = chunk;
    if (!clean && !finalize) return;
    const nowTs = Date.now();

    // Record full un-truncated transcript for saving to Nathan AI chat history
    const full = fullTranscriptsRef.current;
    const fullLast = full[full.length - 1];
    if (fullLast && fullLast.speaker === speaker && !fullLast.isFinal) {
      fullLast.text = `${fullLast.text}${clean}`;
      fullLast.isFinal = finalize;
    } else if (clean.trim()) {
      for (let i = 0; i < full.length; i++) {
        if (!full[i].isFinal) full[i].isFinal = true;
      }
      full.push({
        id: `${speaker}_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
        speaker,
        text: clean.trimStart(),
        createdAt: nowTs,
        isFinal: finalize,
      });
    }

    setTranscripts((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last && last.speaker === speaker && !last.isFinal) {
        next[next.length - 1] = {
          ...last,
          text: `${last.text}${clean}`,
          isFinal: finalize,
        };
      } else if (clean.trim()) {
        for (let i = 0; i < next.length; i++) {
          if (!next[i].isFinal) {
            next[i] = { ...next[i], isFinal: true };
          }
        }
        next.push({
          id: `${speaker}_${nowTs}_${Math.random().toString(36).slice(2, 6)}`,
          speaker,
          text: clean.trimStart(),
          isFinal: finalize,
        });
      }
      return next.slice(-14);
    });
  };

  const markLatestAiFinal = () => {
    const full = fullTranscriptsRef.current;
    for (let i = full.length - 1; i >= 0; i--) {
      if (full[i].speaker === 'ai' && !full[i].isFinal) {
        full[i].isFinal = true;
        break;
      }
    }
    setTranscripts((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].speaker === 'ai' && !next[i].isFinal) {
          next[i] = { ...next[i], isFinal: true };
          break;
        }
      }
      return next;
    });
  };

  useEffect(() => {
    closedRef.current = false;
    readyRef.current = false;
    connectedAtRef.current = null;
    fullTranscriptsRef.current = [];
    callSavedRef.current = false;
    setPhase('connecting');
    setStatusNote(initialMode === 'video' ? 'Starting video call...' : 'Calling Nathan AI...');
    setErrorMsg('');
    setElapsedSec(0);
    setAiSpeaking(false);
    setUserSpeaking(false);
    setTranscripts([]);

    let cancelled = false;

    const startLiveCall = async () => {
      try {
        unlockAudioEngine();

        const currentUser = auth.currentUser;
        if (!currentUser) {
          throw new Error('Please sign in to call Nathan AI.');
        }

        const [micStream, idToken] = await Promise.all([
          navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          }),
          currentUser.getIdToken(),
        ]);

        if (cancelled || closedRef.current) {
          micStream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = micStream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('Your browser does not support real-time calls.');
        }

        const inputCtx = new AudioCtx();
        inputCtxRef.current = inputCtx;
        if (inputCtx.state === 'suspended') {
          await inputCtx.resume().catch(() => {});
        }

        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        outputCtxRef.current = outputCtx;
        if (outputCtx.state === 'suspended') {
          await outputCtx.resume().catch(() => {});
        }

        const outGain = outputCtx.createGain();
        outGain.gain.value = speakerMutedRef.current ? 0 : 1;

        // Wire AnalyserNode before destination so live voice audio drives lip-sync at 60fps
        const analyser = outputCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        analyserRef.current = analyser;

        outGain.connect(analyser);
        analyser.connect(outputCtx.destination);
        outputGainRef.current = outGain;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/api/nathan-ai-live?token=${encodeURIComponent(idToken)}&voice=${encodeURIComponent(selectedVoice)}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled || closedRef.current) return;
          setStatusNote('Answering...');
        };

        ws.onmessage = (event) => {
          if (cancelled || closedRef.current) return;
          let msg: {
            type?: string;
            data?: string;
            text?: string;
            error?: string;
            voiceName?: string;
          } | null = null;
          try {
            msg = JSON.parse(String(event.data || ''));
          } catch {
            return;
          }
          if (!msg?.type) return;

          if (msg.type === 'ready') {
            readyRef.current = true;
            connectedAtRef.current = Date.now();
            setPhase('connected');
            setStatusNote('Connected');
            setActiveVoiceLabel(msg.voiceName || selectedVoice);
            triggerGesture('wave', 3200);
            return;
          }

          if (msg.type === 'audio' && msg.data && outputCtxRef.current && outputGainRef.current) {
            const ctx = outputCtxRef.current;
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => {});
            }
            const float32 = base64PcmToFloat32(msg.data);
            if (float32.length === 0) return;
            const buffer = ctx.createBuffer(1, float32.length, 24000);
            buffer.getChannelData(0).set(float32);

            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(outputGainRef.current);

            if (!pendingAutoHangupRef.current) {
              aiTurnDoneRef.current = false;
            }
            if (autoHangupTimerRef.current) {
              window.clearTimeout(autoHangupTimerRef.current);
              autoHangupTimerRef.current = null;
            }

            const startAt = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
            nextStartTimeRef.current = startAt + buffer.duration;
            activeSourcesRef.current.add(src);
            setAiSpeaking(true);

            src.onended = () => {
              activeSourcesRef.current.delete(src);
              if (activeSourcesRef.current.size === 0) {
                setAiSpeaking(false);
                if (pendingAutoHangupRef.current && !closedRef.current) {
                  const delayMs = aiTurnDoneRef.current ? 180 : 650;
                  if (autoHangupTimerRef.current) window.clearTimeout(autoHangupTimerRef.current);
                  autoHangupTimerRef.current = window.setTimeout(() => {
                    if (!closedRef.current) {
                      cleanupResources();
                      onCloseRef.current();
                    }
                  }, delayMs);
                }
              }
            };
            src.start(startAt);
            return;
          }

          if (msg.type === 'interrupted') {
            stopAllPlayback();
            markLatestAiFinal();
            return;
          }

          if (msg.type === 'inputTranscript' && msg.text) {
            if (!pendingAutoHangupRef.current) {
              aiTurnDoneRef.current = false;
            }
            appendTranscript('user', msg.text, false);
            return;
          }

          if (msg.type === 'outputTranscript' && msg.text) {
            appendTranscript('ai', msg.text, false);
            const detected = detectGestureFromText(msg.text);
            if (detected) {
              triggerGesture(detected, detected === 'laugh' ? 3400 : 3800);
            }
            return;
          }

          if (msg.type === 'turnComplete') {
            markLatestAiFinal();
            aiTurnDoneRef.current = true;
            if (pendingAutoHangupRef.current && activeSourcesRef.current.size === 0 && !closedRef.current) {
              if (autoHangupTimerRef.current) window.clearTimeout(autoHangupTimerRef.current);
              autoHangupTimerRef.current = window.setTimeout(() => {
                if (!closedRef.current) {
                  cleanupResources();
                  onCloseRef.current();
                }
              }, 180);
            }
            return;
          }

          if (msg.type === 'hangupAfterSpeech') {
            if (!pendingAutoHangupRef.current) {
              pendingAutoHangupRef.current = true;
              readyRef.current = false; // stop sending more mic audio
              setStatusNote('Hanging up...');
              // Only hang up immediately if audio for the goodbye has already started and finished
              if (activeSourcesRef.current.size === 0 && aiTurnDoneRef.current) {
                autoHangupTimerRef.current = window.setTimeout(() => {
                  if (!closedRef.current) {
                    cleanupResources();
                    onCloseRef.current();
                  }
                }, 220);
              }
              // Hard safety timeout so the call ALWAYS disconnects even if stream stalls
              if (!autoHangupHardTimerRef.current) {
                autoHangupHardTimerRef.current = window.setTimeout(() => {
                  if (!closedRef.current) {
                    cleanupResources();
                    onCloseRef.current();
                  }
                }, 4800);
              }
            }
            return;
          }

          if (msg.type === 'error') {
            readyRef.current = false;
            setErrorMsg(msg.error || 'Call failed. Please try again.');
            setPhase('error');
            setStatusNote('Call failed');
            return;
          }

          if (msg.type === 'ended') {
            readyRef.current = false;
            persistCurrentCallTranscript();
            setPhase((prev) => (prev === 'error' ? prev : 'ended'));
            setStatusNote('Call ended');
          }
        };

        ws.onerror = () => {
          if (cancelled || closedRef.current) return;
          readyRef.current = false;
          setErrorMsg(
            'Could not reach Nathan AI live service. Please check your connection and try again.'
          );
          setPhase('error');
          setStatusNote('Connection failed');
        };

        ws.onclose = () => {
          if (cancelled || closedRef.current) return;
          readyRef.current = false;
          setPhase((prev) => {
            if (prev === 'error' || prev === 'ended') return prev;
            setStatusNote('Call ended');
            return 'ended';
          });
        };

        const srcNode = inputCtx.createMediaStreamSource(micStream);
        sourceNodeRef.current = srcNode;
        const processor = inputCtx.createScriptProcessor(2048, 1, 1);
        processorRef.current = processor;
        const zeroGain = inputCtx.createGain();
        zeroGain.gain.value = 0;
        zeroGainRef.current = zeroGain;

        let lastSpeakUiUpdate = 0;
        processor.onaudioprocess = (ev) => {
          if (closedRef.current || !readyRef.current || mutedRef.current) {
            if (userSpeakingRef.current) setUserSpeaking(false);
            return;
          }
          const socket = wsRef.current;
          if (!socket || socket.readyState !== WebSocket.OPEN) return;

          const inputData = ev.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < inputData.length; i += 8) {
            sumSq += inputData[i] * inputData[i];
          }
          const rms = Math.sqrt(sumSq / Math.max(1, Math.floor(inputData.length / 8)));
          const now = Date.now();
          if (now - lastSpeakUiUpdate > 140) {
            lastSpeakUiUpdate = now;
            setUserSpeaking(rms > 0.018);
          }

          const b64 = downsampleTo16kPcmBase64(inputData, inputCtx.sampleRate);
          if (b64) {
            socket.send(JSON.stringify({ audio: b64 }));
          }
        };

        srcNode.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(inputCtx.destination);
      } catch (err: unknown) {
        if (cancelled || closedRef.current) return;
        setErrorMsg(formatMicError(err));
        setPhase('error');
        setStatusNote('Unable to connect');
      }
    };

    void startLiveCall();

    return () => {
      cancelled = true;
      cleanupResources();
    };
  }, [attempt, initialMode, selectedVoice, triggerGesture]);

  const handleEndCall = () => {
    cleanupResources();
    onClose();
  };

  const handleRetry = () => {
    cleanupResources();
    setAttempt((n) => n + 1);
  };

  const handleAvatarConfigChange = (next: NathanAvatarConfig) => {
    setAvatarConfig(next);
    saveNathanAvatarConfig(me.uid, next);
  };

  const handleRemoveAvatarPhoto = () => {
    clearNathanAvatarConfig(me.uid);
    setAvatarConfig(DEFAULT_AVATAR_CONFIG);
  };

  const handleToggleDemoSpeak = () => {
    if (demoSpeaking) {
      setDemoSpeaking(false);
      if (demoTimerRef.current) {
        window.clearTimeout(demoTimerRef.current);
        demoTimerRef.current = null;
      }
      return;
    }
    setDemoSpeaking(true);
    if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    demoTimerRef.current = window.setTimeout(() => {
      setDemoSpeaking(false);
      demoTimerRef.current = null;
    }, 3200);
  };

  const callerFirstName = me.displayName?.split(/\s+/)[0] || 'You';
  const latestTurn = transcripts[transcripts.length - 1] ?? null;
  const activeMoodLabel =
    phase === 'connected'
      ? aiSpeaking || demoSpeaking
        ? gesture !== 'idle'
          ? GESTURE_LABELS[gesture]
          : 'Speaking'
        : muted
          ? 'Muted'
          : userSpeaking
            ? 'Listening to you'
            : gesture !== 'idle'
              ? GESTURE_LABELS[gesture]
              : 'Listening'
      : statusNote;

  const isVideo = callMode === 'video';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040911] sm:p-4">
      <div
        className={`relative flex h-full w-full flex-col overflow-hidden bg-[#07131f] text-white shadow-2xl sm:rounded-3xl sm:border sm:border-white/10 ${
          isVideo ? 'sm:h-[90vh] sm:max-h-[780px] sm:max-w-4xl' : 'sm:h-[90vh] sm:max-h-[680px] sm:max-w-md'
        }`}
      >
        {/* Full-bleed live animated avatar stage (Video Call mode) */}
        {isVideo && (
          <div className="absolute inset-0">
            <NathanAiAvatarCanvas
              config={avatarConfig}
              analyserRef={analyserRef}
              aiSpeaking={aiSpeaking}
              userSpeaking={userSpeaking && !muted}
              gesture={gesture}
              connected={phase === 'connected'}
              showCalibrationGuide={avatarDrawerOpen && avatarConfig.mode === 'photo'}
              demoSpeaking={demoSpeaking}
            />
            {/* Measured contrast scrims so header & bottom controls stay effortlessly readable */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/70 via-black/30 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-black/82 via-black/42 to-transparent" />
          </div>
        )}

        {/* Audio-only atmospheric background */}
        {!isVideo && (
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0b1b2b] via-[#07131f] to-[#050d16]" />
        )}

        {/* Top Header — clean unboxed metadata separated by typographic middle dots */}
        <div className="relative z-10 flex w-full items-center justify-between gap-4 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold tracking-tight text-white">
              Nathan AI
            </h2>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-white/75 truncate">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${
                  phase === 'connected'
                    ? 'bg-[#10c998]'
                    : phase === 'error'
                      ? 'bg-red-400'
                      : 'bg-[#38bdf8]'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">{activeMoodLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{activeVoiceLabel}</span>
              {phase === 'connected' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">
                    {formatDuration(elapsedSec)}
                  </span>
                </>
              )}
            </div>
          </div>

          {isVideo && (
            <button
              type="button"
              onClick={() => setAvatarDrawerOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-black/40 hover:bg-black/55 backdrop-blur-md border border-white/15 px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserRound className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>{avatarConfig.mode === 'photo' ? 'My Avatar' : 'Set Avatar'}</span>
            </button>
          )}
        </div>

        {/* Self-view camera PiP (Video mode only) */}
        {isVideo && selfCamOn && (
          <div className="absolute right-4 top-20 z-20 h-32 w-24 sm:h-40 sm:w-28 overflow-hidden rounded-2xl border border-white/25 bg-[#0a1420] shadow-xl">
            <video
              ref={selfVideoElRef}
              autoPlay
              muted
              playsInline
              className="h-full w-full object-cover -scale-x-100"
            />
          </div>
        )}

        {/* Audio-only center orb */}
        {!isVideo ? (
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center min-h-0">
            <div className="relative flex items-center justify-center">
              {phase === 'connected' && (
                <>
                  <span
                    className={`absolute h-36 w-36 rounded-full transition-all duration-300 ${
                      aiSpeaking
                        ? 'bg-[#10c998]/22 scale-110'
                        : userSpeaking && !muted
                          ? 'bg-[#38bdf8]/18 scale-105'
                          : 'bg-[#06b6d4]/10 scale-100'
                    }`}
                  />
                  <span
                    className={`absolute h-28 w-28 rounded-full border transition-all duration-200 ${
                      aiSpeaking
                        ? 'border-[#10c998]/60 scale-105'
                        : userSpeaking && !muted
                          ? 'border-[#38bdf8]/50 scale-105'
                          : 'border-white/10 scale-100'
                    }`}
                  />
                </>
              )}
              <div className="relative flex h-24 w-24 items-center justify-center rounded-full bg-[#0d1f33] ring-2 ring-white/15 shadow-xl">
                <NathanAiIcon size="lg" />
              </div>
            </div>

            <div className="mt-6 w-full max-w-sm">
              {phase === 'error' ? (
                <div className="rounded-2xl border border-red-400/25 bg-red-500/12 p-4 text-center">
                  <AlertTriangle className="mx-auto h-6 w-6 text-red-300" />
                  <p className="mt-2 text-xs leading-relaxed text-red-100">{errorMsg}</p>
                </div>
              ) : showCaptions && transcripts.length > 0 ? (
                <div className="max-h-40 overflow-y-auto thin-scroll rounded-2xl border border-white/10 bg-white/5 px-3.5 py-2.5 space-y-2 text-left">
                  {transcripts.map((t) => (
                    <div key={t.id} className="text-xs leading-relaxed">
                      <span
                        className={`font-semibold mr-1.5 ${
                          t.speaker === 'ai' ? 'text-[#38bdf8]' : 'text-[#10c998]'
                        }`}
                      >
                        {t.speaker === 'ai' ? 'Nathan AI:' : `${callerFirstName}:`}
                      </span>
                      <span className="text-white/90">{t.text}</span>
                    </div>
                  ))}
                  <div ref={transcriptsEndRef} />
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-white/65">
                  {phase === 'connecting'
                    ? 'Connecting live audio line — Nathan AI picks up immediately.'
                    : 'Speak naturally in English, Swahili, or any language. Switch to Video anytime to see gestures and lip sync.'}
                </p>
              )}
            </div>
          </div>
        ) : (
          /* Video mode spacer + floating live caption bar */
          <div className="relative z-10 flex flex-1 flex-col justify-end px-4 sm:px-8 pb-3 min-h-0 pointer-events-none">
            {selfCamNotice && (
              <p className="mx-auto mb-2 text-xs font-medium text-amber-300 bg-black/55 px-3 py-1.5 rounded-lg">
                {selfCamNotice}
              </p>
            )}

            {phase === 'error' ? (
              <div className="pointer-events-auto mx-auto mb-2 w-full max-w-md rounded-2xl border border-red-400/30 bg-[#1c0c12]/90 backdrop-blur-md p-4 text-center">
                <AlertTriangle className="mx-auto h-5 w-5 text-red-300" />
                <p className="mt-1.5 text-xs leading-relaxed text-red-100">{errorMsg}</p>
              </div>
            ) : (
              showCaptions &&
              latestTurn && (
                <div className="mx-auto mb-2 max-w-xl rounded-2xl bg-black/48 backdrop-blur-md border border-white/10 px-4 py-2.5 text-center">
                  <p className="text-xs sm:text-sm leading-relaxed text-white/95 line-clamp-3">
                    <span
                      className={`font-semibold mr-1.5 ${
                        latestTurn.speaker === 'ai' ? 'text-[#38bdf8]' : 'text-[#10c998]'
                      }`}
                    >
                      {latestTurn.speaker === 'ai' ? 'Nathan AI:' : `${callerFirstName}:`}
                    </span>
                    {latestTurn.text}
                  </p>
                </div>
              )
            )}
          </div>
        )}

        {/* Bottom Controls Bar (touch target >= 44px) */}
        <div className="relative z-10 flex w-full flex-wrap items-center justify-center gap-2.5 sm:gap-3 px-4 pb-6 pt-2">
          {phase === 'error' || phase === 'ended' ? (
            <>
              <button
                type="button"
                onClick={handleRetry}
                className="flex min-h-[48px] items-center gap-2 rounded-full bg-[#1d6feb] hover:bg-[#1558c4] px-6 text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                Call Again
              </button>
              <button
                type="button"
                onClick={handleEndCall}
                className="flex min-h-[48px] items-center gap-2 rounded-full bg-white/14 hover:bg-white/22 px-6 text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                title={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer ${
                  muted
                    ? 'bg-white text-[#0f172a]'
                    : 'bg-white/16 hover:bg-white/26 text-white'
                }`}
              >
                {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>

              <button
                type="button"
                onClick={() => setSpeakerMuted((s) => !s)}
                aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                title={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                className={`flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer ${
                  speakerMuted
                    ? 'bg-white text-[#0f172a]'
                    : 'bg-white/16 hover:bg-white/26 text-white'
                }`}
              >
                {speakerMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>

              <button
                type="button"
                onClick={() => setCallMode((m) => (m === 'video' ? 'audio' : 'video'))}
                aria-label={isVideo ? 'Switch to audio only' : 'Switch to video call'}
                title={isVideo ? 'Switch to audio only' : 'Switch to video call'}
                className={`flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer ${
                  isVideo
                    ? 'bg-[#1d6feb] hover:bg-[#1558c4] text-white'
                    : 'bg-white/16 hover:bg-white/26 text-white'
                }`}
              >
                {isVideo ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
              </button>

              {isVideo && (
                <button
                  type="button"
                  onClick={() => void handleToggleSelfCamera()}
                  aria-label={selfCamOn ? 'Turn off my camera' : 'Turn on my camera'}
                  title={selfCamOn ? 'Turn off my camera' : 'Turn on my camera'}
                  className={`flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer ${
                    selfCamOn
                      ? 'bg-[#10c998] text-[#04241b]'
                      : 'bg-white/16 hover:bg-white/26 text-white'
                  }`}
                >
                  {selfCamOn ? <Camera className="h-5 w-5" /> : <CameraOff className="h-5 w-5" />}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowCaptions((c) => !c)}
                aria-label={showCaptions ? 'Hide captions' : 'Show captions'}
                title={showCaptions ? 'Hide captions' : 'Show captions'}
                className={`flex h-12 w-12 items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer ${
                  showCaptions
                    ? 'bg-white/26 text-white'
                    : 'bg-white/12 hover:bg-white/22 text-white/65'
                }`}
              >
                <Captions className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={handleEndCall}
                aria-label="End live call"
                title="End call"
                className="flex h-13 w-13 items-center justify-center rounded-full bg-red-600 hover:bg-red-700 text-white shadow-lg transition-colors cursor-pointer"
              >
                <PhoneOff className="h-5 w-5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Avatar Photo Upload & Lip-Sync Calibration Drawer */}
      {avatarDrawerOpen && (
        <AvatarSetupDrawer
          config={avatarConfig}
          onChange={handleAvatarConfigChange}
          onRemovePhoto={handleRemoveAvatarPhoto}
          onPreviewGesture={(g) => triggerGesture(g, 3200)}
          onToggleDemoSpeak={handleToggleDemoSpeak}
          demoSpeaking={demoSpeaking}
          onClose={() => setAvatarDrawerOpen(false)}
        />
      )}
    </div>
  );
};

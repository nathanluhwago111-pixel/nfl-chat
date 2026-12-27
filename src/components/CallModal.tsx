import React, { useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RotateCcw,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDuration, makeSafeId, safeAvatarUrl } from '../lib/media';
import {
  getSavedRingtoneId,
  startIncomingRingtone,
  startOutgoingRingback,
  unlockAudioEngine,
  type RingController,
} from '../lib/ringtone';
import { sendBackgroundPushNotification } from '../lib/pushClient';
import type { CallDoc, CallMode, UserProfile } from '../lib/types';
import { Avatar } from './Avatar';

// STUN-first peer-to-peer WebRTC configuration. Works with zero TURN setup.
// Keeps an optional hook for plugging in a TURN relay server later if needed.
function buildRtcConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];

  // Optional future TURN server support (never required)
  const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined;
  const turnUser = import.meta.env.VITE_TURN_USERNAME as string | undefined;
  const turnCred = import.meta.env.VITE_TURN_CREDENTIAL as string | undefined;
  if (turnUrl && turnUrl.trim()) {
    iceServers.push({
      urls: turnUrl
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean),
      username: turnUser || undefined,
      credential: turnCred || undefined,
    });
  }

  return {
    iceServers,
    iceCandidatePoolSize: 10,
  };
}

const RTC_CONFIG: RTCConfiguration = buildRtcConfig();
const CONNECT_TIMEOUT_MS = 20000;
const RING_TIMEOUT_MS = 45000;

type CallPhase =
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'ended';

interface ActiveCallState {
  callId: string | null;
  chatId: string;
  mode: CallMode;
  direction: 'outgoing' | 'incoming';
  peer: UserProfile;
  callDoc?: CallDoc;
}

interface CallModalProps {
  me: UserProfile;
  callState: ActiveCallState;
  onClose: () => void;
  onRetry?: () => void;
  soundEnabled?: boolean;
}

function formatMediaError(err: unknown, mode: CallMode): string {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Your browser does not support camera or microphone access. Make sure you are on HTTPS.';
  }
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return mode === 'video'
      ? 'Camera or microphone permission was denied. Allow access in your browser settings and try again.'
      : 'Microphone permission was denied. Allow microphone access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return mode === 'video'
      ? 'No camera or microphone was detected on this device.'
      : 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your camera or microphone is already in use by another application.';
  }
  return err instanceof Error ? err.message : 'Unable to start the call. Please check your device permissions.';
}

export const CallModal: React.FC<CallModalProps> = ({
  me,
  callState,
  onClose,
  onRetry,
  soundEnabled = true,
}) => {
  const [phase, setPhase] = useState<CallPhase>(
    callState.direction === 'incoming' ? 'ringing' : 'calling'
  );
  const [error, setError] = useState('');
  const [networkNotice, setNetworkNotice] = useState('');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(callState.mode === 'audio');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [ringerMuted, setRingerMuted] = useState(false);
  const [ringerBlocked, setRingerBlocked] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const callIdRef = useRef<string | null>(callState.callId);
  const elapsedRef = useRef(0);
  const unsubsRef = useRef<Array<() => void>>([]);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const connectTimerRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const disconnectTimerRef = useRef<number | null>(null);
  const ringControllerRef = useRef<RingController | null>(null);
  const closedRef = useRef(false);
  const hasConnectedRef = useRef(false);

  elapsedRef.current = elapsedSec;

  const clearTimers = () => {
    if (connectTimerRef.current) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (ringTimerRef.current) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (disconnectTimerRef.current) {
      window.clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
  };

  const cleanupMedia = () => {
    clearTimers();
    ringControllerRef.current?.stop();
    ringControllerRef.current = null;
    unsubsRef.current.forEach((fn) => fn());
    unsubsRef.current = [];
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
  };

  const failCall = async (reason: string) => {
    if (closedRef.current) return;
    clearTimers();
    const id = callIdRef.current;
    cleanupMedia();
    setPhase('failed');
    setError(reason);
    setNetworkNotice('');
    if (id) {
      try {
        await updateDoc(doc(db, 'calls', id), {
          status: hasConnectedRef.current ? 'ended' : 'missed',
          durationSec: Math.min(86400, elapsedRef.current),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Call may already be closed
      }
    }
  };

  const flushPendingCandidates = async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  };

  const handleIceCandidate = (pc: RTCPeerConnection, candidateInit: RTCIceCandidateInit) => {
    if (pc.remoteDescription) {
      pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
    } else {
      pendingIceRef.current.push(candidateInit);
    }
  };

  const wireConnectionState = (pc: RTCPeerConnection) => {
    const startConnectTimeout = () => {
      if (connectTimerRef.current || hasConnectedRef.current) return;
      connectTimerRef.current = window.setTimeout(() => {
        if (!hasConnectedRef.current && !closedRef.current) {
          failCall(
            'Direct peer-to-peer connection timed out. This can happen when both devices are behind strict mobile networks or firewalls without a TURN relay server.'
          );
        }
      }, CONNECT_TIMEOUT_MS);
    };

    const handleState = () => {
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;

      if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
        hasConnectedRef.current = true;
        clearTimers();
        setNetworkNotice('');
        setError('');
        setPhase('connected');
        return;
      }

      if (iceState === 'checking' || connState === 'connecting') {
        setPhase('connecting');
        setNetworkNotice('');
        startConnectTimeout();
        return;
      }

      if (iceState === 'disconnected' || connState === 'disconnected') {
        if (hasConnectedRef.current) {
          setNetworkNotice('Connection unstable — trying to reconnect...');
          if (!disconnectTimerRef.current) {
            disconnectTimerRef.current = window.setTimeout(() => {
              if (!closedRef.current && pcRef.current?.iceConnectionState === 'disconnected') {
                failCall('Call lost connection because the direct network path dropped.');
              }
            }, 8000);
          }
        }
        return;
      }

      if (iceState === 'failed' || connState === 'failed') {
        failCall(
          'Could not establish a direct peer-to-peer connection. One or both networks may be blocking direct WebRTC traffic (strict NAT/firewall).'
        );
      }
    };

    pc.oniceconnectionstatechange = handleState;
    pc.onconnectionstatechange = handleState;
  };

  const attachLocalAndRemote = (pc: RTCPeerConnection, localStream: MediaStream) => {
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    if (localVideoRef.current && callState.mode === 'video') {
      localVideoRef.current.srcObject = localStream;
    }
    const remoteStream = new MediaStream();
    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
      if (remoteVideoRef.current && callState.mode === 'video') {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
        remoteAudioRef.current.play().catch(() => {});
      }
    };
  };

  const endCall = async (finalStatus: 'ended' | 'declined' | 'missed' = 'ended') => {
    if (closedRef.current) {
      onClose();
      return;
    }
    closedRef.current = true;
    const id = callIdRef.current;
    cleanupMedia();
    setPhase('ended');
    if (id && phase !== 'failed') {
      try {
        await updateDoc(doc(db, 'calls', id), {
          status: finalStatus,
          durationSec: Math.min(86400, elapsedRef.current),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Call may already be in terminal state
      }
    }
    onClose();
  };

  // Start outgoing call
  useEffect(() => {
    if (callState.direction !== 'outgoing') return;
    let cancelled = false;

    const startOutgoing = async () => {
      try {
        setPhase('calling');
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera and microphone API unavailable in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callState.mode === 'video',
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;

        const pc = new RTCPeerConnection(RTC_CONFIG);
        pcRef.current = pc;
        attachLocalAndRemote(pc, stream);
        wireConnectionState(pc);

        const newCallId = makeSafeId('call');
        callIdRef.current = newCallId;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            addDoc(collection(db, 'calls', newCallId, 'callerCandidates'), {
              senderId: me.uid,
              candidate: event.candidate.candidate.slice(0, 4000),
              sdpMid: (event.candidate.sdpMid || '').slice(0, 64),
              sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        };

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: callState.mode === 'video',
        });
        await pc.setLocalDescription(offer);

        await setDoc(doc(db, 'calls', newCallId), {
          id: newCallId,
          chatId: callState.chatId,
          callerId: me.uid,
          callerName: me.displayName.slice(0, 60),
          callerPhotoURL: safeAvatarUrl(me.photoURL),
          calleeId: callState.peer.uid,
          calleeName: callState.peer.displayName.slice(0, 60),
          calleePhotoURL: safeAvatarUrl(callState.peer.photoURL),
          participantIds: [me.uid, callState.peer.uid].sort(),
          mode: callState.mode,
          status: 'ringing',
          offerSdp: (offer.sdp || '').slice(0, 25000),
          offerType: offer.type || 'offer',
          answerSdp: '',
          answerType: '',
          durationSec: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        setPhase('ringing');
        sendBackgroundPushNotification({
          kind: 'call',
          chatId: callState.chatId,
          callId: newCallId,
          title: me.displayName,
          body: `Incoming ${callState.mode === 'video' ? 'video' : 'voice'} call`,
          recipientUids: [callState.peer.uid],
        });

        // Auto-cancel unanswered outgoing call after 45 seconds
        ringTimerRef.current = window.setTimeout(() => {
          if (!pcRef.current?.remoteDescription && !closedRef.current) {
            failCall(`${callState.peer.displayName} did not answer.`);
          }
        }, RING_TIMEOUT_MS);

        const unsubCall = onSnapshot(doc(db, 'calls', newCallId), async (snap) => {
          if (!snap.exists() || closedRef.current) return;
          const data = snap.data() as CallDoc;
          if (data.status === 'declined') {
            failCall(`${callState.peer.displayName} declined the call.`);
            return;
          }
          if (data.status === 'ended' || data.status === 'missed') {
            closedRef.current = true;
            cleanupMedia();
            setPhase('ended');
            onClose();
            return;
          }
          if (data.answerSdp && !pc.remoteDescription) {
            if (ringTimerRef.current) {
              window.clearTimeout(ringTimerRef.current);
              ringTimerRef.current = null;
            }
            // Honestly show Connecting until ICE actually reaches connected!
            setPhase('connecting');
            try {
              await pc.setRemoteDescription(
                new RTCSessionDescription({
                  type: (data.answerType || 'answer') as RTCSdpType,
                  sdp: data.answerSdp,
                })
              );
              await flushPendingCandidates(pc);
            } catch {
              failCall('Failed to complete WebRTC handshake.');
            }
          }
        });

        const unsubCandidates = onSnapshot(
          collection(db, 'calls', newCallId, 'calleeCandidates'),
          (snap) => {
            snap.docChanges().forEach((change) => {
              if (change.type === 'added') {
                const c = change.doc.data();
                handleIceCandidate(pc, {
                  candidate: c.candidate,
                  sdpMid: c.sdpMid || null,
                  sdpMLineIndex: c.sdpMLineIndex ?? 0,
                });
              }
            });
          }
        );

        unsubsRef.current.push(unsubCall, unsubCandidates);
      } catch (err) {
        if (cancelled) return;
        failCall(formatMediaError(err, callState.mode));
      }
    };

    startOutgoing();
    return () => {
      cancelled = true;
      cleanupMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Watch incoming call cancellation while ringing
  useEffect(() => {
    if (callState.direction !== 'incoming' || !callState.callId) return;
    const unsub = onSnapshot(doc(db, 'calls', callState.callId), (snap) => {
      if (!snap.exists() || closedRef.current) return;
      const data = snap.data() as CallDoc;
      if (data.status === 'ended' || data.status === 'declined' || data.status === 'missed') {
        closedRef.current = true;
        cleanupMedia();
        onClose();
      }
    });
    unsubsRef.current.push(unsub);
    return () => {
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const answerIncoming = async () => {
    if (!callState.callId || !callState.callDoc) return;
    setPhase('connecting');
    setError('');
    setNetworkNotice('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera and microphone API unavailable in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callState.mode === 'video',
      });
      localStreamRef.current = stream;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;
      attachLocalAndRemote(pc, stream);
      wireConnectionState(pc);

      const id = callState.callId;
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          addDoc(collection(db, 'calls', id, 'calleeCandidates'), {
            senderId: me.uid,
            candidate: event.candidate.candidate.slice(0, 4000),
            sdpMid: (event.candidate.sdpMid || '').slice(0, 64),
            sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }
      };

      await pc.setRemoteDescription(
        new RTCSessionDescription({
          type: (callState.callDoc.offerType || 'offer') as RTCSdpType,
          sdp: callState.callDoc.offerSdp,
        })
      );

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await updateDoc(doc(db, 'calls', id), {
        status: 'active',
        answerSdp: (answer.sdp || '').slice(0, 25000),
        answerType: answer.type || 'answer',
        updatedAt: serverTimestamp(),
      });

      const unsubCandidates = onSnapshot(
        collection(db, 'calls', id, 'callerCandidates'),
        (snap) => {
          snap.docChanges().forEach((change) => {
            if (change.type === 'added') {
              const c = change.doc.data();
              handleIceCandidate(pc, {
                candidate: c.candidate,
                sdpMid: c.sdpMid || null,
                sdpMLineIndex: c.sdpMLineIndex ?? 0,
              });
            }
          });
        }
      );
      unsubsRef.current.push(unsubCandidates);

      // Start connect timeout; phase flips to 'connected' ONLY when ICE actually connects!
      if (!connectTimerRef.current) {
        connectTimerRef.current = window.setTimeout(() => {
          if (!hasConnectedRef.current && !closedRef.current) {
            failCall(
              'Direct peer-to-peer connection timed out. This can happen when both devices are behind strict mobile networks or firewalls without a TURN relay server.'
            );
          }
        }, CONNECT_TIMEOUT_MS);
      }
    } catch (err) {
      failCall(formatMediaError(err, callState.mode));
    }
  };

  useEffect(() => {
    if (phase !== 'connected') return;
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  // Loud incoming ringtone + vibration, OR outgoing ringback tone while waiting
  useEffect(() => {
    ringControllerRef.current?.stop();
    ringControllerRef.current = null;
    setRingerBlocked(false);

    if (!soundEnabled || ringerMuted) return;

    if (callState.direction === 'incoming' && phase === 'ringing') {
      const ctrl = startIncomingRingtone((blocked) => {
        setRingerBlocked(blocked);
      }, getSavedRingtoneId());
      ringControllerRef.current = ctrl;
      return () => {
        ctrl.stop();
        if (ringControllerRef.current === ctrl) {
          ringControllerRef.current = null;
        }
      };
    }

    if (callState.direction === 'outgoing' && (phase === 'calling' || phase === 'ringing')) {
      const ctrl = startOutgoingRingback();
      ringControllerRef.current = ctrl;
      return () => {
        ctrl.stop();
        if (ringControllerRef.current === ctrl) {
          ringControllerRef.current = null;
        }
      };
    }
  }, [callState.direction, phase, soundEnabled, ringerMuted]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    setCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const statusLabel =
    phase === 'calling'
      ? 'Calling...'
      : phase === 'ringing'
        ? callState.direction === 'incoming'
          ? `Incoming ${callState.mode} call`
          : 'Ringing...'
        : phase === 'connecting'
          ? 'Connecting...'
          : phase === 'connected'
            ? `Connected · ${formatDuration(elapsedSec)}`
            : phase === 'failed'
              ? 'Call Failed'
              : 'Call ended';

  return (
    <div
      onClick={() => {
        if (ringerBlocked) {
          unlockAudioEngine();
          ringControllerRef.current?.retryUnmute();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060f11]/92 backdrop-blur-sm p-4"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />
      <div className="relative flex h-full max-h-[640px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#0b181b] border border-white/10 text-white animate-sheet-up">
        {callState.mode === 'video' ? (
          <div className="relative flex-1 bg-[#060f11]">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
            {phase !== 'connected' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#060f11]/85 px-6 text-center">
                <Avatar name={callState.peer.displayName} src={callState.peer.photoURL} size="xl" />
                <h2 className="mt-4 text-xl font-semibold">{callState.peer.displayName}</h2>
                <p
                  className={`mt-1.5 inline-flex items-center gap-1.5 text-sm font-mono-tabular ${
                    phase === 'failed' ? 'text-red-400 font-semibold' : 'text-[#aebac1]'
                  }`}
                >
                  {phase === 'failed' && <AlertTriangle className="h-4 w-4" />}
                  {statusLabel}
                </p>
                {callState.direction === 'incoming' && phase === 'ringing' && ringerBlocked && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      unlockAudioEngine();
                      ringControllerRef.current?.retryUnmute();
                    }}
                    className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#f59e0b] px-4 py-2 text-xs font-bold text-[#0f172a] animate-pulse cursor-pointer"
                  >
                    <Volume2 className="h-4 w-4" />
                    Tap to turn on ringtone sound
                  </button>
                )}
                {phase === 'connecting' && (
                  <p className="mt-2 text-[11px] text-white/60">
                    Establishing direct peer-to-peer connection via STUN...
                  </p>
                )}
                {error && <p className="mt-3 max-w-sm text-xs text-red-300 leading-relaxed">{error}</p>}
              </div>
            )}
            {phase === 'connected' && (
              <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-xs font-mono-tabular text-white backdrop-blur-sm">
                <Wifi className="h-3.5 w-3.5 text-[#10c998]" />
                {statusLabel}
              </div>
            )}
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute bottom-4 right-4 h-36 w-24 rounded-xl bg-[#12262b] object-cover border border-white/15 ${
                cameraOff || phase === 'failed' ? 'opacity-25' : ''
              }`}
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center bg-[#0b181b] px-6 text-center">
            <Avatar name={callState.peer.displayName} src={callState.peer.photoURL} size="xl" />
            <h2 className="mt-5 text-2xl font-semibold tracking-tight">
              {callState.peer.displayName}
            </h2>
            <p
              className={`mt-1.5 inline-flex items-center gap-1.5 text-sm font-mono-tabular ${
                phase === 'failed'
                  ? 'text-red-400 font-semibold'
                  : phase === 'connected'
                    ? 'text-[#10c998]'
                    : 'text-[#aebac1]'
              }`}
            >
              {phase === 'failed' && <AlertTriangle className="h-4 w-4" />}
              {phase === 'connected' && <Wifi className="h-4 w-4" />}
              {statusLabel}
            </p>
            {callState.direction === 'incoming' && phase === 'ringing' && ringerBlocked && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  unlockAudioEngine();
                  ringControllerRef.current?.retryUnmute();
                }}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#f59e0b] px-4 py-2 text-xs font-bold text-[#0f172a] animate-pulse cursor-pointer"
              >
                <Volume2 className="h-4 w-4" />
                Tap to turn on ringtone sound
              </button>
            )}
            {phase === 'connecting' && (
              <p className="mt-2 text-[11px] text-white/60">
                Establishing direct peer-to-peer connection via STUN...
              </p>
            )}
            {error && (
              <p className="mt-4 max-w-sm rounded-xl bg-red-500/15 border border-red-500/30 px-4 py-2.5 text-xs text-red-200 leading-relaxed">
                {error}
              </p>
            )}
          </div>
        )}

        {networkNotice && phase === 'connected' && (
          <div className="bg-[#f59e0b]/20 px-4 py-1.5 text-center text-xs text-[#fcd34d]">
            {networkNotice}
          </div>
        )}

        {/* Controls */}
        <div className="flex items-center justify-center gap-5 bg-[#12262b] px-6 py-5 border-t border-white/8">
          {phase === 'failed' ? (
            <>
              {onRetry && (
                <button
                  type="button"
                  onClick={() => {
                    closedRef.current = true;
                    cleanupMedia();
                    onRetry();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-5 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                  Retry call
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  closedRef.current = true;
                  cleanupMedia();
                  onClose();
                }}
                className="rounded-xl bg-white/15 hover:bg-white/25 px-6 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                Close
              </button>
            </>
          ) : callState.direction === 'incoming' && phase === 'ringing' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  unlockAudioEngine();
                  setRingerMuted((m) => !m);
                }}
                aria-label={ringerMuted ? 'Unmute ringtone' : 'Silence ringtone'}
                title={ringerMuted ? 'Unmute ringtone' : 'Silence ringtone'}
                className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  ringerMuted ? 'bg-white text-[#0b181b]' : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                {ringerMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  unlockAudioEngine();
                  endCall('declined');
                }}
                aria-label="Decline call"
                className="flex h-14 w-14 items-center justify-center rounded-full bg-red-600 hover:bg-red-500 text-white transition-colors cursor-pointer"
              >
                <PhoneOff className="h-6 w-6" />
              </button>
              <button
                type="button"
                onClick={() => {
                  unlockAudioEngine();
                  answerIncoming();
                }}
                aria-label="Accept call"
                className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1d6feb] hover:bg-[#1558c4] text-white animate-pulse transition-colors cursor-pointer"
              >
                <Phone className="h-6 w-6" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  muted ? 'bg-white text-[#0b181b]' : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
              {callState.mode === 'video' && (
                <button
                  type="button"
                  onClick={toggleCamera}
                  aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors cursor-pointer ${
                    cameraOff ? 'bg-white text-[#0b181b]' : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => endCall('ended')}
                aria-label="End call"
                className="flex h-14 w-14 items-center justify-center rounded-full bg-red-600 hover:bg-red-500 text-white transition-colors cursor-pointer"
              >
                <PhoneOff className="h-6 w-6" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

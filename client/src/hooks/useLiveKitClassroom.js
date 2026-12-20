import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, Room, RoomEvent } from 'livekit-client';
import {
  fetchInstructorSessionMetadata,
  fetchStudentSessionMetadata,
  requestInstructorLiveToken,
  requestStudentLiveToken,
  endInstructorLiveSession,
  startSessionRecording,
  stopSessionRecording,
} from '../services/liveSessionService';
import { getJoinBlockedMessage } from '../utils/liveSessionUtils';
import {
  buildClassroomSnapshot,
  classifyDisconnectReason,
  classifyLiveKitConnectError,
  classifyMediaDeviceError,
  isWebRTCSupported,
} from '../utils/liveClassroomUtils';

// Deduplicates simultaneous token requests triggered by React StrictMode double-mounts in development.
const inFlightTokenPromises = new Map();

function getDeduplicatedToken(cacheKey, fetcher) {
  const existing = inFlightTokenPromises.get(cacheKey);
  if (existing) {
    return existing;
  }
  const promise = Promise.resolve()
    .then(fetcher)
    .finally(() => {
      if (inFlightTokenPromises.get(cacheKey) === promise) {
        inFlightTokenPromises.delete(cacheKey);
      }
    });
  inFlightTokenPromises.set(cacheKey, promise);
  return promise;
}

/**
 * Manages the full Stage 4 LiveKit classroom lifecycle cleanly in memory.
 */
export function useLiveKitClassroom({ sessionId, role = 'STUDENT' }) {
  const isInstructor = role === 'INSTRUCTOR';

  const [status, setStatus] = useState('loading'); // loading | requesting_token | connecting | connected | reconnecting | disconnected | ended | error
  const [statusMessage, setStatusMessage] = useState('');
  const [retryable, setRetryable] = useState(true);

  const [session, setSession] = useState(null);
  const [permissions, setPermissions] = useState({
    roomAdmin: false,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canScreenShare: false,
  });

  const [roomInstance, setRoomInstance] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [screenSharingParticipant, setScreenSharingParticipant] = useState(null);

  const [isMicEnabled, setIsMicEnabled] = useState(false);
  const [isCameraEnabled, setIsCameraEnabled] = useState(false);
  const [isScreenShareEnabled, setIsScreenShareEnabled] = useState(false);
  const [mediaTogglePending, setMediaTogglePending] = useState({ mic: false, camera: false, screen: false });
  const [mediaWarning, setMediaWarning] = useState('');
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [endingLecture, setEndingLecture] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState('NOT_AVAILABLE');
  const [recordingError, setRecordingError] = useState('');
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const roomRef = useRef(null);
  const intentionalLeaveRef = useRef(false);
  const activeSpeakersRef = useRef(new Set());
  const mountedRef = useRef(true);

  const syncFromRoom = useCallback((room) => {
    if (!room || !mountedRef.current) return;
    const snap = buildClassroomSnapshot(room, activeSpeakersRef.current);
    setParticipants(snap.participants);
    setScreenSharingParticipant(snap.screenSharingParticipant);

    const local = snap.participants.find((p) => p.isLocal);
    setIsMicEnabled(Boolean(local?.isMicrophoneEnabled));
    setIsCameraEnabled(Boolean(local?.isCameraEnabled));
    setIsScreenShareEnabled(Boolean(local?.isScreenShareEnabled));

    if (typeof room.canPlaybackAudio === 'boolean') {
      setAudioPlaybackBlocked(!room.canPlaybackAudio);
    }
  }, []);

  const teardownRoom = useCallback((roomToClose) => {
    const target = roomToClose || roomRef.current;
    if (!target) return;
    try {
      if (typeof target.removeAllListeners === 'function') {
        target.removeAllListeners();
      }
      if (typeof target.disconnect === 'function') {
        target.disconnect(true);
      }
    } catch {
      // Ignore cleanup failures during unmount
    }
    if (roomRef.current === target) {
      roomRef.current = null;
    }
    if (mountedRef.current) {
      setRoomInstance(null);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    intentionalLeaveRef.current = false;

    const numericId = Number(sessionId);
    if (!sessionId || !Number.isInteger(numericId) || numericId <= 0) {
      setStatus('error');
      setStatusMessage('Invalid live session identifier.');
      setRetryable(false);
      return () => {
        mountedRef.current = false;
      };
    }

    const compat = isWebRTCSupported();
    if (!compat.supported) {
      setStatus('error');
      setStatusMessage(compat.reason);
      setRetryable(false);
      return () => {
        mountedRef.current = false;
      };
    }

    let cancelled = false;

    const connectToClassroom = async () => {
      try {
        setStatus('loading');
        setStatusMessage('');
        setMediaWarning('');

        const meta = isInstructor
          ? await fetchInstructorSessionMetadata(numericId)
          : await fetchStudentSessionMetadata(numericId);

        if (cancelled) return;

        if (!meta?.session) {
          setStatus('error');
          setStatusMessage('Live session details could not be retrieved.');
          setRetryable(false);
          return;
        }

        setSession(meta.session);
        setRecordingStatus(meta.session.recording_status || 'NOT_AVAILABLE');
        setRecordingError(meta.session.recording_error || '');

        if (meta.session.status === 'COMPLETED') {
          setStatus('ended');
          setStatusMessage('This live lecture has already ended.');
          setRetryable(false);
          return;
        }

        if (meta.session.status === 'CANCELLED') {
          setStatus('error');
          setStatusMessage('This live lecture has been cancelled.');
          setRetryable(false);
          return;
        }

        if (meta.session.status !== 'LIVE') {
          setStatus('error');
          setStatusMessage('This live lecture has not started yet.');
          setRetryable(true);
          return;
        }

        if (!isInstructor && !meta.canJoin) {
          setStatus('error');
          setStatusMessage(getJoinBlockedMessage(meta));
          setRetryable(meta.joinReason === 'JOIN_WINDOW_NOT_OPEN' || meta.joinReason === 'TOO_EARLY');
          return;
        }

        setStatus('requesting_token');
        const tokenKey = `${role}:${numericId}:${retryNonce}`;
        const credentials = await getDeduplicatedToken(tokenKey, () =>
          isInstructor
            ? requestInstructorLiveToken(meta.session.batch_id, numericId)
            : requestStudentLiveToken(numericId)
        );

        if (cancelled) return;

        if (!credentials?.token || !credentials?.url) {
          setStatus('error');
          setStatusMessage('Received incomplete classroom connection credentials from the server.');
          setRetryable(true);
          return;
        }

        if (credentials.session) {
          setSession((prev) => ({ ...(prev || {}), ...credentials.session }));
          if (credentials.session.recording_status) {
            setRecordingStatus(credentials.session.recording_status);
          }
        }

        // Permissions derived exclusively from authoritative backend token response
        setPermissions({
          roomAdmin: Boolean(credentials.permissions?.roomAdmin),
          canPublish: credentials.permissions?.canPublish !== false,
          canSubscribe: credentials.permissions?.canSubscribe !== false,
          canPublishData: credentials.permissions?.canPublishData !== false,
          canScreenShare: Boolean(credentials.permissions?.canScreenShare),
        });

        setStatus('connecting');

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          publishDefaults: {
            simulcast: true,
          },
        });

        roomRef.current = room;

        const handleSync = () => syncFromRoom(room);

        const handleActiveSpeakers = (speakers = []) => {
          activeSpeakersRef.current = new Set(speakers.map((s) => s.identity));
          syncFromRoom(room);
        };

        const handleConnectionStateChanged = (nextState) => {
          if (cancelled || !mountedRef.current) return;
          if (nextState === ConnectionState.Reconnecting) {
            setStatus('reconnecting');
            setStatusMessage('Connection unstable. Attempting to reconnect...');
          } else if (nextState === ConnectionState.Connected) {
            setStatus('connected');
            setStatusMessage('');
            syncFromRoom(room);
          }
        };

        const handleDisconnected = (reason) => {
          if (cancelled || !mountedRef.current) return;
          if (intentionalLeaveRef.current) return;
          const classified = classifyDisconnectReason(reason);
          setStatus(classified.state);
          setStatusMessage(classified.message);
          setRetryable(classified.retryable);
          setParticipants([]);
          setScreenSharingParticipant(null);
        };

        const handleAudioPlaybackStatusChanged = () => {
          if (cancelled || !mountedRef.current) return;
          setAudioPlaybackBlocked(!room.canPlaybackAudio);
        };

        const handleMediaDevicesError = (err) => {
          if (cancelled || !mountedRef.current) return;
          const classified = classifyMediaDeviceError(err, 'camera');
          setMediaWarning(classified.message);
        };

        room.on(RoomEvent.ParticipantConnected, handleSync);
        room.on(RoomEvent.ParticipantDisconnected, handleSync);
        room.on(RoomEvent.TrackSubscribed, handleSync);
        room.on(RoomEvent.TrackUnsubscribed, handleSync);
        room.on(RoomEvent.TrackMuted, handleSync);
        room.on(RoomEvent.TrackUnmuted, handleSync);
        room.on(RoomEvent.LocalTrackPublished, handleSync);
        room.on(RoomEvent.LocalTrackUnpublished, handleSync);
        room.on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
        room.on(RoomEvent.ConnectionStateChanged, handleConnectionStateChanged);
        room.on(RoomEvent.Disconnected, handleDisconnected);
        room.on(RoomEvent.AudioPlaybackStatusChanged, handleAudioPlaybackStatusChanged);
        room.on(RoomEvent.MediaDevicesError, handleMediaDevicesError);

        await room.connect(credentials.url, credentials.token);

        if (cancelled) {
          teardownRoom(room);
          return;
        }

        setRoomInstance(room);
        setStatus('connected');
        setStatusMessage('');
        syncFromRoom(room);
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        teardownRoom(roomRef.current);
        const classified = classifyLiveKitConnectError(err);
        setStatus('error');
        setStatusMessage(classified.message);
        setRetryable(classified.retryable);
      }
    };

    connectToClassroom();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      intentionalLeaveRef.current = true;
      teardownRoom(roomRef.current);
    };
  }, [sessionId, role, isInstructor, retryNonce, syncFromRoom, teardownRoom]);

  const toggleMicrophone = useCallback(async () => {
    const room = roomRef.current;
    if (!room?.localParticipant || mediaTogglePending.mic) return;
    setMediaWarning('');
    setMediaTogglePending((prev) => ({ ...prev, mic: true }));
    try {
      const next = !isMicEnabled;
      await room.localParticipant.setMicrophoneEnabled(next);
      syncFromRoom(room);
    } catch (err) {
      const classified = classifyMediaDeviceError(err, 'microphone');
      setMediaWarning(classified.message);
    } finally {
      if (mountedRef.current) {
        setMediaTogglePending((prev) => ({ ...prev, mic: false }));
      }
    }
  }, [isMicEnabled, mediaTogglePending.mic, syncFromRoom]);

  const toggleCamera = useCallback(async () => {
    const room = roomRef.current;
    if (!room?.localParticipant || mediaTogglePending.camera) return;
    setMediaWarning('');
    setMediaTogglePending((prev) => ({ ...prev, camera: true }));
    try {
      const next = !isCameraEnabled;
      await room.localParticipant.setCameraEnabled(next);
      syncFromRoom(room);
    } catch (err) {
      const classified = classifyMediaDeviceError(err, 'camera');
      setMediaWarning(classified.message);
    } finally {
      if (mountedRef.current) {
        setMediaTogglePending((prev) => ({ ...prev, camera: false }));
      }
    }
  }, [isCameraEnabled, mediaTogglePending.camera, syncFromRoom]);

  const toggleScreenShare = useCallback(async () => {
    const room = roomRef.current;
    if (!room?.localParticipant || mediaTogglePending.screen) return;

    // Respect backend-issued permissions (do not rely on UI hidden button alone)
    if (!permissions.canScreenShare) {
      setMediaWarning('Screen sharing is restricted to instructors.');
      return;
    }

    setMediaWarning('');
    setMediaTogglePending((prev) => ({ ...prev, screen: true }));
    try {
      const next = !isScreenShareEnabled;
      await room.localParticipant.setScreenShareEnabled(next);
      syncFromRoom(room);
    } catch (err) {
      const classified = classifyMediaDeviceError(err, 'screen');
      setMediaWarning(classified.message);
    } finally {
      if (mountedRef.current) {
        setMediaTogglePending((prev) => ({ ...prev, screen: false }));
      }
    }
  }, [isScreenShareEnabled, mediaTogglePending.screen, permissions.canScreenShare, syncFromRoom]);

  const enableAudioPlayback = useCallback(async () => {
    const room = roomRef.current;
    if (!room || typeof room.startAudio !== 'function') return;
    try {
      await room.startAudio();
      if (mountedRef.current) {
        setAudioPlaybackBlocked(false);
      }
    } catch {
      setMediaWarning('Please click anywhere or allow audio playback in your browser to hear participants.');
    }
  }, []);

  const leaveClassroom = useCallback(() => {
    intentionalLeaveRef.current = true;
    teardownRoom(roomRef.current);
  }, [teardownRoom]);

  const endLecture = useCallback(async () => {
    if (!isInstructor || !session) {
      throw new Error('Only an authorized instructor can end this live lecture.');
    }
    setEndingLecture(true);
    try {
      await endInstructorLiveSession(session.batch_id, session.id);
      intentionalLeaveRef.current = true;
      teardownRoom(roomRef.current);
      if (mountedRef.current) {
        setStatus('ended');
        setStatusMessage('Lecture ended for all participants.');
      }
    } finally {
      if (mountedRef.current) {
        setEndingLecture(false);
      }
    }
  }, [isInstructor, session, teardownRoom]);

  const startRecording = useCallback(async () => {
    if (!isInstructor || !session || recordingBusy) return;
    setRecordingBusy(true);
    setRecordingError('');
    try {
      const res = await startSessionRecording(session.batch_id, session.id);
      const nextStatus = res?.recording?.status || 'PROCESSING';
      setRecordingStatus(nextStatus);
      setSession((prev) => (prev ? { ...prev, recording_status: nextStatus } : prev));
    } catch (err) {
      const msg = err.message || 'Unable to start lecture recording.';
      setRecordingError(msg);
      setMediaWarning(msg);
    } finally {
      if (mountedRef.current) setRecordingBusy(false);
    }
  }, [isInstructor, session, recordingBusy]);

  const stopRecording = useCallback(async () => {
    if (!isInstructor || !session || recordingBusy) return;
    setRecordingBusy(true);
    setRecordingError('');
    try {
      await stopSessionRecording(session.batch_id, session.id);
      setMediaWarning('Recording stop requested. Upload to Google Drive will run automatically once finalized.');
    } catch (err) {
      const msg = err.message || 'Unable to stop lecture recording.';
      setRecordingError(msg);
      setMediaWarning(msg);
    } finally {
      if (mountedRef.current) setRecordingBusy(false);
    }
  }, [isInstructor, session, recordingBusy]);

  const retryConnection = useCallback(() => {
    intentionalLeaveRef.current = false;
    teardownRoom(roomRef.current);
    setRetryNonce((n) => n + 1);
  }, [teardownRoom]);

  return {
    status,
    statusMessage,
    retryable,
    session,
    permissions,
    room: roomInstance,
    participants,
    screenSharingParticipant,
    isMicEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
    mediaTogglePending,
    mediaWarning,
    clearMediaWarning: () => setMediaWarning(''),
    audioPlaybackBlocked,
    endingLecture,
    recordingStatus,
    recordingError,
    recordingBusy,
    toggleMicrophone,
    toggleCamera,
    toggleScreenShare,
    enableAudioPlayback,
    startRecording,
    stopRecording,
    leaveClassroom,
    endLecture,
    retryConnection,
  };
}

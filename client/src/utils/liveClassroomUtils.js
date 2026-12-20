import { ConnectionState, DisconnectReason, Track } from 'livekit-client';

/**
 * Verifies whether the current browser context supports WebRTC live classrooms.
 */
export function isWebRTCSupported() {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'Live classroom requires a browser environment.' };
  }
  if (!window.RTCPeerConnection) {
    return {
      supported: false,
      reason: 'Your browser does not support WebRTC. Please use a modern Chrome, Firefox, Edge, or Safari browser.',
    };
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    const isSecure = window.isSecureContext;
    return {
      supported: false,
      reason: isSecure === false
        ? 'Camera and microphone access requires a secure HTTPS connection (or localhost).'
        : 'Media devices API is unavailable in this browser.',
    };
  }
  return { supported: true, reason: null };
}

/**
 * Classifies camera, microphone, or screen-share permission/device errors.
 */
export function classifyMediaDeviceError(error, kind = 'camera') {
  const name = String(error?.name || '');
  const msg = String(error?.message || '').toLowerCase();
  const label = kind === 'microphone' ? 'Microphone' : kind === 'screen' ? 'Screen sharing' : 'Camera';

  if (kind === 'screen' && (name === 'AbortError' || name === 'NotAllowedError' || msg.includes('cancelled') || msg.includes('denied'))) {
    return {
      cancelled: true,
      message: 'Screen sharing was cancelled or permission was not granted.',
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('permission')) {
    return {
      cancelled: false,
      message: `${label} permission denied. Please allow ${label.toLowerCase()} access in your browser settings and try again.`,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || msg.includes('not found') || msg.includes('no device')) {
    return {
      cancelled: false,
      message: `No ${label.toLowerCase()} device was detected on your system.`,
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || msg.includes('in use')) {
    return {
      cancelled: false,
      message: `${label} is currently in use by another application.`,
    };
  }

  return {
    cancelled: false,
    message: error?.message || `Unable to access ${label.toLowerCase()}.`,
  };
}

/**
 * Classifies backend token/metadata or LiveKit room connection errors into clear UX messages.
 */
export function classifyLiveKitConnectError(error) {
  const status = error?.status;
  const code = error?.code;
  const msg = String(error?.message || '');
  const lower = msg.toLowerCase();

  if (status === 401 || lower.includes('invalid token') || lower.includes('expired') || lower.includes('jwt')) {
    return {
      code: 'INVALID_OR_EXPIRED_TOKEN',
      message: msg || 'Your classroom session token is invalid or has expired. Please rejoin the lecture.',
      retryable: true,
    };
  }

  if (status === 403) {
    return {
      code: code || 'UNAUTHORIZED',
      message: msg || 'You are not authorized to enter this live classroom.',
      retryable: false,
    };
  }

  if (status === 404) {
    return {
      code: code || 'SESSION_NOT_FOUND',
      message: msg || 'Live session was not found.',
      retryable: false,
    };
  }

  if (status === 409) {
    return {
      code: code || 'SESSION_INELIGIBLE',
      message: msg || 'This live session is no longer eligible to join.',
      retryable: false,
    };
  }

  if (
    status === 502 ||
    status === 503 ||
    lower.includes('websocket') ||
    lower.includes('could not connect') ||
    lower.includes('server unavailable') ||
    lower.includes('timeout') ||
    lower.includes('econnrefused') ||
    lower.includes('network')
  ) {
    return {
      code: 'LIVEKIT_UNAVAILABLE',
      message: 'Live media server is currently unavailable or unreachable. Please verify the LiveKit service is running and try again.',
      retryable: true,
    };
  }

  return {
    code: code || 'CONNECTION_FAILED',
    message: msg || 'Failed to connect to the live classroom.',
    retryable: true,
  };
}

/**
 * Maps LiveKit DisconnectReason to UI state and user-facing message.
 */
export function classifyDisconnectReason(reason) {
  if (reason === DisconnectReason.ROOM_DELETED) {
    return {
      state: 'ended',
      message: 'This live lecture has been ended by the instructor.',
      retryable: false,
    };
  }
  if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
    return {
      state: 'disconnected',
      message: 'You were removed from the classroom.',
      retryable: false,
    };
  }
  if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
    return {
      state: 'disconnected',
      message: 'You joined this classroom from another tab or device.',
      retryable: true,
    };
  }
  if (reason === DisconnectReason.SERVER_SHUTDOWN) {
    return {
      state: 'disconnected',
      message: 'The live media server shut down or restarted.',
      retryable: true,
    };
  }
  return {
    state: 'disconnected',
    message: 'You have been disconnected from the live classroom.',
    retryable: true,
  };
}

/**
 * Extracts participant role safely from LiveKit participant metadata JSON.
 */
export function parseParticipantRole(participant) {
  if (!participant?.metadata) return 'PARTICIPANT';
  try {
    const parsed = JSON.parse(participant.metadata);
    return parsed?.role || 'PARTICIPANT';
  } catch {
    return 'PARTICIPANT';
  }
}

/**
 * Formats seconds as MM:SS or HH:MM:SS for the classroom elapsed timer.
 */
export function formatElapsedSeconds(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (v) => String(v).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Extracts camera, microphone, and screen share publication state for one LiveKit participant.
 */
export function serializeParticipant(participant, { isLocal = false, activeSpeakerIds = new Set() } = {}) {
  const cameraPub = participant.getTrackPublication?.(Track.Source.Camera) || null;
  const micPub = participant.getTrackPublication?.(Track.Source.Microphone) || null;
  const screenPub = participant.getTrackPublication?.(Track.Source.ScreenShare) || null;
  const screenAudioPub = participant.getTrackPublication?.(Track.Source.ScreenShareAudio) || null;

  const cameraTrack = cameraPub?.track && !cameraPub.isMuted ? cameraPub.track : null;
  const audioTrack = !isLocal && micPub?.track && !micPub.isMuted ? micPub.track : null;
  const screenTrack = screenPub?.track && !screenPub.isMuted ? screenPub.track : null;
  const screenAudioTrack = !isLocal && screenAudioPub?.track && !screenAudioPub.isMuted ? screenAudioPub.track : null;

  return {
    identity: participant.identity || (isLocal ? 'local' : 'remote'),
    sid: participant.sid || participant.identity || (isLocal ? 'local' : 'remote'),
    name: participant.name || participant.identity || 'Participant',
    role: parseParticipantRole(participant),
    isLocal,
    isSpeaking: Boolean(participant.isSpeaking) || activeSpeakerIds.has(participant.identity),
    isCameraEnabled: Boolean(cameraPub?.track) && !cameraPub?.isMuted,
    isMicrophoneEnabled: Boolean(micPub?.track) && !micPub?.isMuted,
    isScreenShareEnabled: Boolean(screenPub?.track) && !screenPub?.isMuted,
    cameraTrack,
    audioTrack,
    screenTrack,
    screenAudioTrack,
  };
}

/**
 * Collects ordered participant snapshots from a LiveKit Room (local participant + sorted remotes).
 */
export function buildClassroomSnapshot(room, activeSpeakerIds = new Set()) {
  if (!room || !room.localParticipant) {
    return {
      participants: [],
      remoteParticipantsCount: 0,
      screenSharingParticipant: null,
      connectionState: ConnectionState.Disconnected,
    };
  }

  const localSnap = serializeParticipant(room.localParticipant, {
    isLocal: true,
    activeSpeakerIds,
  });

  const remoteList = [];
  if (room.remoteParticipants && typeof room.remoteParticipants.forEach === 'function') {
    room.remoteParticipants.forEach((p) => {
      remoteList.push(serializeParticipant(p, { isLocal: false, activeSpeakerIds }));
    });
  }

  // Sort instructors/admins before students, then alphabetically by name
  remoteList.sort((a, b) => {
    const aMod = a.role === 'INSTRUCTOR' || a.role === 'ADMIN' ? 0 : 1;
    const bMod = b.role === 'INSTRUCTOR' || b.role === 'ADMIN' ? 0 : 1;
    if (aMod !== bMod) return aMod - bMod;
    return a.name.localeCompare(b.name);
  });

  const all = [localSnap, ...remoteList];
  const screenSharingParticipant = all.find((p) => p.isScreenShareEnabled && p.screenTrack) || null;

  return {
    participants: all,
    remoteParticipantsCount: remoteList.length,
    screenSharingParticipant,
    connectionState: room.state || ConnectionState.Connected,
  };
}

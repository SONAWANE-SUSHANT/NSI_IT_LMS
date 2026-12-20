import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import * as livekitClient from 'livekit-client';
import LiveClassroomHandoffPage from '../pages/shared/LiveClassroomHandoffPage';
import * as liveSessionService from '../services/liveSessionService';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../context/StudentPortalContext', () => ({
  useStudentPortal: () => ({
    currentStudent: null,
    isViewingAsAdmin: false,
    baseRoute: '/student',
  }),
}));

vi.mock('../context/InstructorPortalContext', () => ({
  useInstructorPortal: () => ({
    currentInstructor: null,
    isViewingAsAdmin: false,
    baseRoute: '/instructor',
  }),
}));

// Controlled mock LiveKit Room & enums
const roomHolder = { latestRoom: null, connectBehavior: null };

function makeTrack(kind = 'video') {
  return {
    kind,
    attach: vi.fn(),
    detach: vi.fn(),
  };
}

function createMockParticipant({
  identity,
  name,
  role = 'STUDENT',
  micOn = false,
  cameraOn = false,
  screenOn = false,
}) {
  const publications = new Map();

  if (micOn) {
    publications.set(livekitClient.Track.Source.Microphone, {
      track: makeTrack('audio'),
      isMuted: false,
    });
  }
  if (cameraOn) {
    publications.set(livekitClient.Track.Source.Camera, {
      track: makeTrack('video'),
      isMuted: false,
    });
  }
  if (screenOn) {
    publications.set(livekitClient.Track.Source.ScreenShare, {
      track: makeTrack('video'),
      isMuted: false,
    });
  }

  const p = {
    identity,
    sid: `sid_${identity}`,
    name,
    metadata: JSON.stringify({ role }),
    isSpeaking: false,
    getTrackPublication: (source) => publications.get(source) || null,
    _setPub: (source, pub) => {
      if (pub) publications.set(source, pub);
      else publications.delete(source);
    },
  };

  return p;
}

class MockRoom {
  constructor() {
    this.handlers = new Map();
    this.state = livekitClient.ConnectionState.Disconnected;
    this.canPlaybackAudio = true;
    this.remoteParticipants = new Map();

    const localPubs = new Map();
    this.localParticipant = {
      identity: 'user_local',
      sid: 'sid_local',
      name: 'Local User',
      metadata: JSON.stringify({ role: 'STUDENT' }),
      isSpeaking: false,
      getTrackPublication: (source) => localPubs.get(source) || null,
      setMicrophoneEnabled: vi.fn(async (enabled) => {
        if (enabled) {
          localPubs.set(livekitClient.Track.Source.Microphone, {
            track: makeTrack('audio'),
            isMuted: false,
          });
          this.emit(livekitClient.RoomEvent.LocalTrackPublished);
        } else {
          localPubs.delete(livekitClient.Track.Source.Microphone);
          this.emit(livekitClient.RoomEvent.LocalTrackUnpublished);
        }
      }),
      setCameraEnabled: vi.fn(async (enabled) => {
        if (enabled) {
          localPubs.set(livekitClient.Track.Source.Camera, {
            track: makeTrack('video'),
            isMuted: false,
          });
          this.emit(livekitClient.RoomEvent.LocalTrackPublished);
        } else {
          localPubs.delete(livekitClient.Track.Source.Camera);
          this.emit(livekitClient.RoomEvent.LocalTrackUnpublished);
        }
      }),
      setScreenShareEnabled: vi.fn(async (enabled) => {
        if (enabled) {
          localPubs.set(livekitClient.Track.Source.ScreenShare, {
            track: makeTrack('video'),
            isMuted: false,
          });
          this.emit(livekitClient.RoomEvent.LocalTrackPublished);
        } else {
          localPubs.delete(livekitClient.Track.Source.ScreenShare);
          this.emit(livekitClient.RoomEvent.LocalTrackUnpublished);
        }
      }),
    };

    this.connect = vi.fn(async (_url, token) => {
      if (roomHolder.connectBehavior) {
        await roomHolder.connectBehavior(this);
      }
      // Decode identity metadata hint from test token marker if needed
      if (token === 'token-instructor') {
        this.localParticipant.identity = 'user_5';
        this.localParticipant.name = 'Prof. Asha Verma';
        this.localParticipant.metadata = JSON.stringify({ role: 'INSTRUCTOR' });
      } else {
        this.localParticipant.identity = 'user_9';
        this.localParticipant.name = 'Student Rohan';
        this.localParticipant.metadata = JSON.stringify({ role: 'STUDENT' });
      }
      this.state = livekitClient.ConnectionState.Connected;
    });

    this.disconnect = vi.fn(() => {
      this.state = livekitClient.ConnectionState.Disconnected;
    });

    this.startAudio = vi.fn(async () => {
      this.canPlaybackAudio = true;
    });

    this.removeAllListeners = vi.fn(() => {
      this.handlers.clear();
    });

    roomHolder.latestRoom = this;
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return this;
  }

  emit(event, ...args) {
    const set = this.handlers.get(event);
    if (set) {
      set.forEach((fn) => fn(...args));
    }
  }
}

vi.mock('livekit-client', async () => {
  const actual = await vi.importActual('livekit-client');
  return {
    ...actual,
    Room: vi.fn(function () {
      return new MockRoom();
    }),
  };
});

const ACTIVE_SESSION = {
  id: 42,
  batch_id: 10,
  title: 'Distributed Systems Live Workshop',
  status: 'LIVE',
  session_type: 'LIVE',
  batch_name: 'Morning Alpha Cohort',
  batch_code: 'FS-ALPHA-01',
  course_name: 'Full Stack Web',
  module_name: 'Live Architecture',
  live_started_at: new Date().toISOString(),
};

function renderClassroom(role, route = `/${role.toLowerCase()}/live-sessions/42/classroom`) {
  const pattern =
    role === 'INSTRUCTOR'
      ? '/instructor/live-sessions/:sessionId/classroom'
      : '/student/live-sessions/:sessionId/classroom';

  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path={pattern} element={<LiveClassroomHandoffPage role={role} />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Stage 4 LiveKit Video Classroom', () => {
  const origRtc = window.RTCPeerConnection;
  const origMedia = navigator.mediaDevices;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    roomHolder.latestRoom = null;
    roomHolder.connectBehavior = null;

    window.RTCPeerConnection = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    });
  });

  afterEach(() => {
    window.RTCPeerConnection = origRtc;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMedia,
    });
  });

  it('connects an instructor via instructor token endpoint, enables screen share & End Lecture, and keeps tokens out of web storage', async () => {
    vi.spyOn(liveSessionService, 'fetchInstructorSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
      canEnd: true,
    });
    const instTokenSpy = vi
      .spyOn(liveSessionService, 'requestInstructorLiveToken')
      .mockResolvedValue({
        token: 'token-instructor',
        url: 'wss://live.nsi.local',
        roomName: 'nsi-b10-s42',
        permissions: {
          roomAdmin: true,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
          canScreenShare: true,
        },
        session: ACTIVE_SESSION,
      });
    const stuTokenSpy = vi.spyOn(liveSessionService, 'requestStudentLiveToken');

    renderClassroom('INSTRUCTOR');

    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    expect(instTokenSpy).toHaveBeenCalledWith(10, 42);
    expect(stuTokenSpy).not.toHaveBeenCalled();
    expect(roomHolder.latestRoom.connect).toHaveBeenCalledWith('wss://live.nsi.local', 'token-instructor');

    // UI checks: Title, batch, instructor controls
    expect(screen.getByText('Distributed Systems Live Workshop')).toBeInTheDocument();
    expect(screen.getByText('FS-ALPHA-01')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share Screen/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /End Lecture/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Leave Classroom/i })).toBeInTheDocument();

    // No LiveKit secrets or tokens in browser storage
    expect(Object.keys(localStorage)).toHaveLength(0);
    expect(Object.keys(sessionStorage)).toHaveLength(0);
  });

  it('connects a student via student token endpoint and hides Share Screen & End Lecture controls', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
      joinReason: null,
    });
    const stuTokenSpy = vi
      .spyOn(liveSessionService, 'requestStudentLiveToken')
      .mockResolvedValue({
        token: 'token-student',
        url: 'wss://live.nsi.local',
        roomName: 'nsi-b10-s42',
        permissions: {
          roomAdmin: false,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
          canScreenShare: false,
        },
        session: ACTIVE_SESSION,
      });
    const instTokenSpy = vi.spyOn(liveSessionService, 'requestInstructorLiveToken');

    renderClassroom('STUDENT');

    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    expect(stuTokenSpy).toHaveBeenCalledWith(42);
    expect(instTokenSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Share Screen/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /End Lecture/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Leave Classroom/i })).toBeInTheDocument();
  });

  it('handles microphone, camera, screen share toggles and media permission denial cleanly', async () => {
    vi.spyOn(liveSessionService, 'fetchInstructorSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
    });
    vi.spyOn(liveSessionService, 'requestInstructorLiveToken').mockResolvedValue({
      token: 'token-instructor',
      url: 'wss://live.nsi.local',
      permissions: { roomAdmin: true, canScreenShare: true },
      session: ACTIVE_SESSION,
    });

    renderClassroom('INSTRUCTOR');

    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    const room = roomHolder.latestRoom;

    // Toggle Mic On
    fireEvent.click(screen.getByRole('button', { name: /Unmute Microphone/i }));
    await waitFor(() => {
      expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true);
      expect(screen.getByRole('button', { name: /Mute Microphone/i })).toBeInTheDocument();
    });

    // Toggle Camera On
    fireEvent.click(screen.getByRole('button', { name: /Turn On Camera/i }));
    await waitFor(() => {
      expect(room.localParticipant.setCameraEnabled).toHaveBeenCalledWith(true);
      expect(screen.getByRole('button', { name: /Turn Off Camera/i })).toBeInTheDocument();
    });

    // Screen Share On -> shows prominent stage tile
    fireEvent.click(screen.getByRole('button', { name: /Share Screen/i }));
    await waitFor(() => {
      expect(room.localParticipant.setScreenShareEnabled).toHaveBeenCalledWith(true);
      expect(screen.getByText(/is presenting/i)).toBeInTheDocument();
    });

    // Simulate permission denied when disabling/enabling camera
    room.localParticipant.setCameraEnabled.mockRejectedValueOnce(
      Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
    );
    fireEvent.click(screen.getByRole('button', { name: /Turn Off Camera/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Camera permission denied/i);
    });
  });

  it('updates participants dynamically on ParticipantConnected / ParticipantDisconnected and supports autoplay unlock', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
    });
    vi.spyOn(liveSessionService, 'requestStudentLiveToken').mockResolvedValue({
      token: 'token-student',
      url: 'wss://live.nsi.local',
      permissions: { roomAdmin: false, canScreenShare: false },
      session: ACTIVE_SESSION,
    });

    roomHolder.connectBehavior = async (room) => {
      room.canPlaybackAudio = false;
    };

    renderClassroom('STUDENT');

    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    // Autoplay blocked fallback
    const enableAudioBtn = screen.getByRole('button', { name: /Enable Classroom Audio/i });
    fireEvent.click(enableAudioBtn);
    await waitFor(() => {
      expect(roomHolder.latestRoom.startAudio).toHaveBeenCalled();
    });

    // Remote instructor joins
    const remoteInst = createMockParticipant({
      identity: 'user_5',
      name: 'Prof. Asha Verma',
      role: 'INSTRUCTOR',
      micOn: true,
      cameraOn: true,
    });
    act(() => {
      roomHolder.latestRoom.remoteParticipants.set('user_5', remoteInst);
      roomHolder.latestRoom.emit(livekitClient.RoomEvent.ParticipantConnected, remoteInst);
    });

    await waitFor(() => {
      expect(screen.getByTestId('participant-tile-user_5-camera')).toBeInTheDocument();
      expect(screen.getByText('Prof. Asha Verma')).toBeInTheDocument();
    });

    // Open participants panel and verify both users listed
    fireEvent.click(screen.getByRole('button', { name: /Toggle Participants/i }));
    expect(screen.getByText(/Participants \(2\)/i)).toBeInTheDocument();

    // Remote disconnects
    act(() => {
      roomHolder.latestRoom.remoteParticipants.delete('user_5');
      roomHolder.latestRoom.emit(livekitClient.RoomEvent.ParticipantDisconnected, remoteInst);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('participant-tile-user_5-camera')).not.toBeInTheDocument();
      expect(screen.getByText(/Participants \(1\)/i)).toBeInTheDocument();
    });
  });

  it('keeps Leave Classroom separate from End Lecture and calls endInstructorLiveSession only on End Lecture', async () => {
    vi.spyOn(liveSessionService, 'fetchInstructorSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
      canEnd: true,
    });
    vi.spyOn(liveSessionService, 'requestInstructorLiveToken').mockResolvedValue({
      token: 'token-instructor',
      url: 'wss://live.nsi.local',
      permissions: { roomAdmin: true, canScreenShare: true },
      session: ACTIVE_SESSION,
    });
    const endSpy = vi.spyOn(liveSessionService, 'endInstructorLiveSession').mockResolvedValue({
      session: { ...ACTIVE_SESSION, status: 'COMPLETED' },
    });

    // 1. Leave Classroom without ending session
    const view1 = renderClassroom('INSTRUCTOR');
    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Leave Classroom/i }));
    expect(roomHolder.latestRoom.disconnect).toHaveBeenCalledWith(true);
    expect(endSpy).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/instructor/live-lectures');
    view1.unmount();

    // 2. End Lecture confirms & ends backend session
    vi.clearAllMocks();
    renderClassroom('INSTRUCTOR');
    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^End Lecture$/i }));
    expect(screen.getByText(/End Live Lecture for All\?/i)).toBeInTheDocument();
    const confirmBtns = screen.getAllByRole('button', { name: /^End Lecture$/i });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);

    await waitFor(() => {
      expect(endSpy).toHaveBeenCalledWith(10, 42);
      expect(roomHolder.latestRoom.disconnect).toHaveBeenCalledWith(true);
      expect(mockNavigate).toHaveBeenCalledWith('/instructor/live-lectures');
    });
  });

  it('handles reconnection, room deletion (ended), unmount cleanup, token errors, connection errors, and unsupported WebRTC', async () => {
    // 1. Token request failure (403 unauthorized)
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      session: ACTIVE_SESSION,
      canJoin: true,
    });
    vi.spyOn(liveSessionService, 'requestStudentLiveToken').mockRejectedValueOnce(
      Object.assign(new Error('You are not enrolled in this batch.'), { status: 403 })
    );

    const viewErr = renderClassroom('STUDENT');
    await waitFor(() => {
      expect(screen.getByText(/Unable to Join Classroom/i)).toBeInTheDocument();
      expect(screen.getByText(/not enrolled in this batch/i)).toBeInTheDocument();
    });
    viewErr.unmount();

    // 2. Room connect failure -> shows LiveKit unavailable & retry button
    vi.spyOn(liveSessionService, 'requestStudentLiveToken').mockResolvedValue({
      token: 'token-student',
      url: 'wss://live.nsi.local',
      permissions: { roomAdmin: false, canScreenShare: false },
      session: ACTIVE_SESSION,
    });
    roomHolder.connectBehavior = async () => {
      throw new Error('WebSocket connection failed');
    };

    const viewConnFail = renderClassroom('STUDENT');
    await waitFor(() => {
      expect(screen.getByText(/Live media server is currently unavailable/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry Connection/i })).toBeInTheDocument();
    });
    viewConnFail.unmount();

    // 3. Reconnecting -> Connected -> ROOM_DELETED -> Ended + Unmount cleanup
    roomHolder.connectBehavior = null;
    const viewLive = renderClassroom('STUDENT');
    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });

    const activeRoom = roomHolder.latestRoom;

    act(() => {
      activeRoom.emit(livekitClient.RoomEvent.ConnectionStateChanged, livekitClient.ConnectionState.Reconnecting);
    });
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Attempting to reconnect|Reconnecting/i);
    });

    act(() => {
      activeRoom.emit(livekitClient.RoomEvent.ConnectionStateChanged, livekitClient.ConnectionState.Connected);
    });
    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    // Room unmount cleanup
    viewLive.unmount();
    expect(activeRoom.removeAllListeners).toHaveBeenCalled();
    expect(activeRoom.disconnect).toHaveBeenCalledWith(true);

    // ROOM_DELETED transition to Lecture Ended
    const viewEnded = renderClassroom('STUDENT');
    await waitFor(() => {
      expect(screen.getByTestId('livekit-classroom-shell')).toBeInTheDocument();
    });
    act(() => {
      roomHolder.latestRoom.emit(
        livekitClient.RoomEvent.Disconnected,
        livekitClient.DisconnectReason.ROOM_DELETED
      );
    });
    await waitFor(() => {
      expect(screen.getByText(/Lecture Ended/i)).toBeInTheDocument();
      expect(screen.getByText(/ended by the instructor/i)).toBeInTheDocument();
    });
    viewEnded.unmount();

    // 4. Unsupported WebRTC browser context
    window.RTCPeerConnection = undefined;
    renderClassroom('STUDENT');
    await waitFor(() => {
      expect(screen.getByText(/does not support WebRTC/i)).toBeInTheDocument();
    });
  });
});

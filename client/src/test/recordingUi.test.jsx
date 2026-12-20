import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LiveClassroomHandoffPage from '../pages/shared/LiveClassroomHandoffPage';
import StudentLiveSessionCard from '../components/student/StudentLiveSessionCard';
import InstructorLiveSessionCard from '../components/instructor/InstructorLiveSessionCard';
import VideoPlayerModal from '../components/shared/VideoPlayerModal';
import CourseLearningPlayerView from '../components/student/CourseLearningPlayerView';
import * as liveSessionService from '../services/liveSessionService';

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

vi.mock('livekit-client', async () => {
  const actual = await vi.importActual('livekit-client');
  return {
    ...actual,
    Room: vi.fn(function () {
      return {
        state: actual.ConnectionState.Connected,
        canPlaybackAudio: true,
        remoteParticipants: new Map(),
        localParticipant: {
          identity: 'user_5',
          name: 'Prof. Asha Verma',
          metadata: JSON.stringify({ role: 'INSTRUCTOR' }),
          getTrackPublication: () => null,
        },
        on: vi.fn(),
        removeAllListeners: vi.fn(),
        connect: vi.fn(async () => {}),
        disconnect: vi.fn(),
      };
    }),
  };
});

describe('Stage 5 LiveKit Egress Recording & Playback UI', () => {
  const origRtc = window.RTCPeerConnection;
  const origMedia = navigator.mediaDevices;

  beforeEach(() => {
    vi.clearAllMocks();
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

  it('displays live REC badge and instructor Stop Recording control inside the classroom', async () => {
    const activeSession = {
      id: 77,
      batch_id: 10,
      title: 'Recording Test Lecture',
      status: 'LIVE',
      recording_status: 'PROCESSING',
      batch_code: 'FS-01',
      live_started_at: new Date().toISOString(),
    };

    vi.spyOn(liveSessionService, 'fetchInstructorSessionMetadata').mockResolvedValue({
      session: activeSession,
      canJoin: true,
      canEnd: true,
    });
    vi.spyOn(liveSessionService, 'requestInstructorLiveToken').mockResolvedValue({
      token: 'inst-tok',
      url: 'wss://live.nsi.local',
      permissions: { roomAdmin: true, canScreenShare: true },
      session: activeSession,
    });
    const stopRecSpy = vi
      .spyOn(liveSessionService, 'stopSessionRecording')
      .mockResolvedValue({ stopRequested: true });

    render(
      <MemoryRouter initialEntries={['/instructor/live-sessions/77/classroom']}>
        <Routes>
          <Route
            path="/instructor/live-sessions/:sessionId/classroom"
            element={<LiveClassroomHandoffPage role="INSTRUCTOR" />}
          />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('classroom-recording-badge')).toHaveTextContent('REC');
    });

    const stopBtn = screen.getByRole('button', { name: /Stop Recording/i });
    fireEvent.click(stopBtn);
    await waitFor(() => {
      expect(stopRecSpy).toHaveBeenCalledWith(10, 77);
    });
  });

  it('renders Watch Recording, Processing, and Failed states properly on student and instructor cards', () => {
    const onWatch = vi.fn();
    const onRetry = vi.fn();

    const availableSession = {
      id: 101,
      batch_id: 10,
      title: 'Completed Class With Drive Recording',
      status: 'COMPLETED',
      recording_status: 'AVAILABLE',
      recording_url: '/api/recordings/sessions/101/stream.mp4',
      batch_code: 'FS-01',
      scheduled_at: '2025-01-10T10:00:00.000Z',
    };

    const processingSession = {
      ...availableSession,
      id: 102,
      title: 'Processing Class Recording',
      recording_status: 'PROCESSING',
      recording_url: null,
    };

    const failedSession = {
      ...availableSession,
      id: 103,
      title: 'Failed Class Recording',
      recording_status: 'FAILED',
      recording_url: null,
      canRetryRecording: true,
    };

    const { rerender } = render(
      <MemoryRouter>
        <StudentLiveSessionCard
          session={availableSession}
          onJoin={vi.fn()}
          onViewDetails={vi.fn()}
          onWatchRecording={onWatch}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Watch Recording/i }));
    expect(onWatch).toHaveBeenCalledWith(availableSession);

    rerender(
      <MemoryRouter>
        <StudentLiveSessionCard
          session={processingSession}
          onJoin={vi.fn()}
          onViewDetails={vi.fn()}
          onWatchRecording={onWatch}
        />
      </MemoryRouter>
    );
    expect(screen.getAllByText(/Recording processing/i).length).toBeGreaterThanOrEqual(2);

    rerender(
      <MemoryRouter>
        <InstructorLiveSessionCard
          session={failedSession}
          onViewDetails={vi.fn()}
          onEdit={vi.fn()}
          onCancel={vi.fn()}
          onStart={vi.fn()}
          onOpenClassroom={vi.fn()}
          onEnd={vi.fn()}
          onRetryRecording={onRetry}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Retry Upload/i }));
    expect(onRetry).toHaveBeenCalledWith(failedSession);
  });

  it('resolves protected /api/recordings stream URLs inside VideoPlayerModal and CourseLearningPlayerView', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/recordings/sessions/88/playback')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              playbackUrl: '/api/recordings/sessions/88/stream.mp4?st=signed-stream-token',
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: {} }),
      };
    });

    render(
      <VideoPlayerModal
        isOpen={true}
        onClose={vi.fn()}
        lecture={{
          id: 88,
          title: 'Drive Stream Recording',
          recording_url: '/api/recordings/sessions/88/stream.mp4',
          recording_status: 'AVAILABLE',
        }}
        courseName="Full Stack Web"
      />
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/recordings/sessions/88/playback'),
        expect.any(Object)
      );
    });
    const videoEl = document.querySelector('video');
    expect(videoEl).toBeTruthy();
    expect(videoEl.getAttribute('src')).toContain('/api/recordings/sessions/88/stream.mp4?st=signed-stream-token');

    // CourseLearningPlayerView plays COMPLETED LIVE lecture with Drive recording instead of live waiting card
    render(
      <MemoryRouter>
        <CourseLearningPlayerView
          batch={{ id: 10, name: 'FS Alpha', batch_code: 'FS-01' }}
          courseContent={{
            course: { id: 1, name: 'Full Stack Web' },
            modules: [
              {
                id: 5,
                name: 'Module 1',
                lectures: [
                  {
                    id: 88,
                    title: 'Completed Live With Recording',
                    session_type: 'LIVE',
                    status: 'COMPLETED',
                    recording_status: 'AVAILABLE',
                    recording_url: '/api/recordings/sessions/88/stream.mp4',
                    notes: [],
                  },
                ],
              },
            ],
            instructors: [],
          }}
          onBack={vi.fn()}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      const videos = document.querySelectorAll('video');
      expect(videos.length).toBeGreaterThanOrEqual(2);
    });
  });
});

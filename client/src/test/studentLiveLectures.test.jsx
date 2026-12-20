import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import StudentLiveLecturesPage from '../pages/student/StudentLiveLecturesPage';
import LiveSessionDetailsPage from '../pages/shared/LiveSessionDetailsPage';
import LiveClassroomHandoffPage from '../pages/shared/LiveClassroomHandoffPage';
import StudentUpcomingSessionCard from '../components/student/StudentUpcomingSessionCard';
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

const MOCK_STUDENT_SESSIONS = [
  {
    id: 11,
    batch_id: 10,
    title: 'Live Node.js Streams Workshop',
    status: 'LIVE',
    session_type: 'LIVE',
    scheduled_at: '2099-06-14T10:00:00.000Z',
    duration_minutes: 60,
    batch_name: 'Morning Alpha Cohort',
    batch_code: 'FS-ALPHA-01',
    course_name: 'Full Stack Web',
    module_name: 'Node Architecture',
    instructor: { first_name: 'Asha', last_name: 'Verma' },
    canJoin: true,
    joinReason: 'ALLOWED',
  },
  {
    id: 12,
    batch_id: 10,
    title: 'Upcoming React State Class',
    status: 'SCHEDULED',
    session_type: 'LIVE',
    scheduled_at: '2099-06-20T10:00:00.000Z',
    duration_minutes: 60,
    batch_name: 'Morning Alpha Cohort',
    batch_code: 'FS-ALPHA-01',
    course_name: 'Full Stack Web',
    module_name: 'State Patterns',
    instructor: { first_name: 'Asha', last_name: 'Verma' },
    canJoin: false,
    joinReason: 'SESSION_NOT_LIVE',
  },
  {
    id: 13,
    batch_id: 10,
    title: 'Past Database Indexing Lecture',
    status: 'COMPLETED',
    session_type: 'LIVE',
    scheduled_at: '2025-02-01T10:00:00.000Z',
    duration_minutes: 60,
    batch_name: 'Morning Alpha Cohort',
    batch_code: 'FS-ALPHA-01',
    course_name: 'Full Stack Web',
    module_name: 'SQL Optimization',
    instructor: { first_name: 'Asha', last_name: 'Verma' },
    canJoin: false,
    joinReason: 'SESSION_ENDED',
  },
];

describe('StudentLiveLecturesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders batch-authorized live classes and navigates to classroom handoff on Join Lecture without calling /live/token', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentLiveSessions').mockResolvedValue(MOCK_STUDENT_SESSIONS);
    const metaSpy = vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      canJoin: true,
      joinReason: 'ALLOWED',
      session: MOCK_STUDENT_SESSIONS[0],
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(
      <MemoryRouter>
        <StudentLiveLecturesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Live Node.js Streams Workshop')).toBeInTheDocument();
    });

    const joinBtn = screen.getByRole('button', { name: /Join Lecture/i });
    fireEvent.click(joinBtn);

    await waitFor(() => {
      expect(metaSpy).toHaveBeenCalledWith(11);
      expect(mockNavigate).toHaveBeenCalledWith('/student/live-sessions/11/classroom');
    });

    // No token endpoint called, no LiveKit secret/token written to localStorage
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem('livekit_token')).toBeNull();
  });

  it('disables Join Lecture on unstarted and completed classes and shows backend error when join is rejected', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentLiveSessions').mockResolvedValue([MOCK_STUDENT_SESSIONS[0], MOCK_STUDENT_SESSIONS[1], MOCK_STUDENT_SESSIONS[2]]);
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockRejectedValue(
      Object.assign(new Error('You are not authorized to access this live session.'), { status: 403 })
    );

    render(
      <MemoryRouter>
        <StudentLiveLecturesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Live Node.js Streams Workshop')).toBeInTheDocument();
    });

    // Trigger Join Lecture and verify 403 error handling
    fireEvent.click(screen.getByRole('button', { name: /Join Lecture/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/not authorized/i);
    });

    // Check Upcoming tab -> Join button must NOT be clickable, blocked message shown
    fireEvent.click(screen.getByRole('button', { name: /Upcoming Live Classes/i }));
    expect(screen.getByText('Upcoming React State Class')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Join Lecture/i })).not.toBeInTheDocument();
    expect(screen.getByText(/waiting for instructor to start/i)).toBeInTheDocument();

    // Check Previous Classes tab -> completed message shown
    fireEvent.click(screen.getByRole('button', { name: /Previous Classes/i }));
    expect(screen.getByText('Past Database Indexing Lecture')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Join Lecture/i })).not.toBeInTheDocument();
  });

  it('renders empty state gracefully when student has no live sessions', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentLiveSessions').mockResolvedValue([]);

    render(
      <MemoryRouter>
        <StudentLiveLecturesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/No live classes in this view/i)).toBeInTheDocument();
    });
  });
});

describe('LiveSessionDetailsPage & LiveClassroomHandoffPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders non-secret session metadata in LiveSessionDetailsPage without exposing secrets or tokens', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      canJoin: false,
      joinReason: 'TOO_EARLY',
      joinWindowOpensAt: '2099-06-20T09:45:00.000Z',
      session: {
        id: 12,
        batch_id: 10,
        title: 'Upcoming React State Class',
        description: 'Hooks and Context',
        status: 'SCHEDULED',
        scheduled_at: '2099-06-20T10:00:00.000Z',
        duration_minutes: 60,
        course_name: 'Full Stack Web',
        course_code: 'FS101',
        module_name: 'State Patterns',
        batch_name: 'Morning Alpha Cohort',
        batch_code: 'FS-ALPHA-01',
        instructor: { first_name: 'Asha', last_name: 'Verma' },
      },
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/student/live-sessions/12']}>
        <Routes>
          <Route path="/student/live-sessions/:sessionId" element={<LiveSessionDetailsPage role="STUDENT" />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Upcoming React State Class')).toBeInTheDocument();
    });

    expect(screen.getByText(/Full Stack Web/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/LIVEKIT_API_SECRET|apiSecret|eyJ/i);
  });

  it('blocks Stage 4 classroom entry cleanly when student eligibility is rejected without requesting a LiveKit token', async () => {
    vi.spyOn(liveSessionService, 'fetchStudentSessionMetadata').mockResolvedValue({
      canJoin: false,
      joinReason: 'SESSION_NOT_LIVE',
      session: { ...MOCK_STUDENT_SESSIONS[1], status: 'SCHEDULED' },
    });
    const tokenSpy = vi.spyOn(liveSessionService, 'requestStudentLiveToken');

    const prevRtc = window.RTCPeerConnection;
    const prevMedia = navigator.mediaDevices;
    window.RTCPeerConnection = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn() },
    });

    try {
      render(
        <MemoryRouter initialEntries={['/student/live-sessions/12/classroom']}>
          <Routes>
            <Route path="/student/live-sessions/:sessionId/classroom" element={<LiveClassroomHandoffPage role="STUDENT" />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Unable to Join Classroom/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/This live lecture has not started yet/i)).toBeInTheDocument();
      expect(tokenSpy).not.toHaveBeenCalled();
    } finally {
      window.RTCPeerConnection = prevRtc;
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: prevMedia });
    }
  });
});

describe('Existing Recorded Lecture Functionality Preservation', () => {
  it('still renders Watch Recording button and opens VideoPlayerModal for RECORDED sessions', () => {
    render(
      <MemoryRouter>
        <StudentUpcomingSessionCard
          session={{
            id: 501,
            session_type: 'RECORDED',
            title: 'Recorded Git Workflows',
            batch_code: 'FS-ALPHA-01',
            scheduled_at: '2025-01-15T10:00:00.000Z',
            duration_minutes: 45,
            recording_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          }}
        />
      </MemoryRouter>
    );

    const watchBtn = screen.getByRole('button', { name: /Watch Recording/i });
    expect(watchBtn).toBeInTheDocument();
    fireEvent.click(watchBtn);
    expect(screen.getAllByText(/Recorded Git Workflows/).length).toBeGreaterThanOrEqual(2);
  });
});

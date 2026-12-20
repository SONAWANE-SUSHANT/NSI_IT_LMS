import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ScheduleLiveLectureModal from '../components/instructor/ScheduleLiveLectureModal';
import InstructorLiveLecturesPage from '../pages/instructor/InstructorLiveLecturesPage';
import * as instructorService from '../services/instructorService';
import * as liveSessionService from '../services/liveSessionService';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../context/InstructorPortalContext', () => ({
  useInstructorPortal: () => ({
    currentInstructor: null,
    isViewingAsAdmin: false,
    baseRoute: '/instructor',
  }),
}));

const MOCK_BATCHES = [
  {
    id: 10,
    name: 'Morning Alpha Cohort',
    batch_code: 'FS-ALPHA-01',
    course: { id: 1, name: 'Full Stack Web', code: 'FS101' },
  },
  {
    id: 20,
    name: 'Evening Beta Cohort',
    batch_code: 'PY-BETA-02',
    course: { id: 2, name: 'Python Data Science', code: 'PY201' },
  },
];

describe('ScheduleLiveLectureModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(instructorService, 'fetchBatchCourseContent').mockImplementation(async (batchId) => {
      if (String(batchId) === '10') {
        return {
          modules: [
            { id: 101, name: 'HTML & CSS Basics' },
            { id: 102, name: 'React Hooks Deep Dive' },
          ],
        };
      }
      if (String(batchId) === '20') {
        return {
          modules: [
            { id: 201, name: 'Pandas DataFrames' },
            { id: 202, name: 'NumPy Vectorization' },
          ],
        };
      }
      return { modules: [] };
    });
  });

  it('loads assigned batches and filters course modules dynamically when batch changes', async () => {
    render(
      <ScheduleLiveLectureModal
        isOpen={true}
        batches={MOCK_BATCHES}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    const batchSelect = screen.getByLabelText(/Assigned Batch/i);
    expect(batchSelect.options).toHaveLength(2);
    expect(batchSelect.options[0].textContent).toContain('Morning Alpha Cohort');
    expect(batchSelect.options[1].textContent).toContain('Evening Beta Cohort');

    await waitFor(() => {
      expect(screen.getByText('React Hooks Deep Dive')).toBeInTheDocument();
    });

    fireEvent.change(batchSelect, { target: { value: '20' } });

    await waitFor(() => {
      expect(instructorService.fetchBatchCourseContent).toHaveBeenCalledWith('20');
      expect(screen.getByText('Pandas DataFrames')).toBeInTheDocument();
      expect(screen.queryByText('React Hooks Deep Dive')).not.toBeInTheDocument();
    });
  });

  it('validates required fields and past date/time before calling createBatchSession', async () => {
    const createSpy = vi.spyOn(instructorService, 'createBatchSession').mockResolvedValue({ id: 99 });

    render(
      <ScheduleLiveLectureModal
        isOpen={true}
        batches={MOCK_BATCHES}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('HTML & CSS Basics')).toBeInTheDocument();
    });

    // Clear title & set past date -> native required bypassed using form submit event directly
    fireEvent.change(screen.getByLabelText(/Lecture Title/i), { target: { value: '   ' } });
    fireEvent.submit(screen.getByRole('button', { name: /Schedule Live Lecture/i }).closest('form'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Lecture title is required/i);
    });
    expect(createSpy).not.toHaveBeenCalled();

    // Past date check
    fireEvent.change(screen.getByLabelText(/Lecture Title/i), { target: { value: 'Valid Title' } });
    fireEvent.change(screen.getByLabelText(/Scheduled Date/i), { target: { value: '2020-01-01' } });
    fireEvent.change(screen.getByLabelText(/Start Time/i), { target: { value: '10:00' } });
    fireEvent.submit(screen.getByRole('button', { name: /Schedule Live Lecture/i }).closest('form'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/cannot be in the past/i);
    });
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('submits valid live lecture payload with batch_id and LIVE session_type', async () => {
    const createSpy = vi.spyOn(instructorService, 'createBatchSession').mockResolvedValue({ id: 55 });
    const onSuccess = vi.fn();

    render(
      <ScheduleLiveLectureModal
        isOpen={true}
        batches={MOCK_BATCHES}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('React Hooks Deep Dive')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Course Module/i), { target: { value: '102' } });
    fireEvent.change(screen.getByLabelText(/Lecture Title/i), { target: { value: 'JWT & LiveKit Security' } });
    fireEvent.change(screen.getByLabelText(/Scheduled Date/i), { target: { value: '2099-06-15' } });
    fireEvent.change(screen.getByLabelText(/Start Time/i), { target: { value: '14:30' } });
    fireEvent.change(screen.getByLabelText(/Duration/i), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText(/Description & Topics/i), { target: { value: 'Token lifecycle overview' } });
    fireEvent.change(screen.getByLabelText(/Pre-class Instructions/i), { target: { value: 'Test mic beforehand' } });

    fireEvent.submit(screen.getByRole('button', { name: /Schedule Live Lecture/i }).closest('form'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        '10',
        expect.objectContaining({
          module_id: 102,
          title: 'JWT & LiveKit Security',
          session_type: 'LIVE',
          duration_minutes: 90,
          description: 'Token lifecycle overview\n\nInstructions:\nTest mic beforehand',
        })
      );
    });
    expect(onSuccess).toHaveBeenCalled();
  });
});

describe('InstructorLiveLecturesPage', () => {
  const MOCK_SESSIONS = [
    {
      id: 1,
      batch_id: 10,
      module_id: 101,
      title: 'Scheduled Kickoff Class',
      status: 'SCHEDULED',
      session_type: 'LIVE',
      scheduled_at: '2099-06-15T10:00:00.000Z',
      duration_minutes: 60,
      batch_name: 'Morning Alpha Cohort',
      batch_code: 'FS-ALPHA-01',
      course: { id: 1, name: 'Full Stack Web', code: 'FS101' },
      module_name: 'HTML & CSS Basics',
    },
    {
      id: 2,
      batch_id: 10,
      module_id: 102,
      title: 'Active Live Workshop',
      status: 'LIVE',
      session_type: 'LIVE',
      scheduled_at: '2099-06-14T10:00:00.000Z',
      duration_minutes: 90,
      batch_name: 'Morning Alpha Cohort',
      batch_code: 'FS-ALPHA-01',
      course: { id: 1, name: 'Full Stack Web', code: 'FS101' },
      module_name: 'React Hooks Deep Dive',
    },
    {
      id: 3,
      batch_id: 20,
      module_id: 201,
      title: 'Completed Intro Session',
      status: 'COMPLETED',
      session_type: 'LIVE',
      scheduled_at: '2025-01-10T10:00:00.000Z',
      duration_minutes: 60,
      batch_name: 'Evening Beta Cohort',
      batch_code: 'PY-BETA-02',
      course: { id: 2, name: 'Python Data Science', code: 'PY201' },
      module_name: 'Pandas DataFrames',
    },
    {
      id: 4,
      batch_id: 20,
      module_id: 202,
      title: 'Cancelled Holiday Class',
      status: 'CANCELLED',
      session_type: 'LIVE',
      scheduled_at: '2099-07-01T10:00:00.000Z',
      duration_minutes: 60,
      batch_name: 'Evening Beta Cohort',
      batch_code: 'PY-BETA-02',
      course: { id: 2, name: 'Python Data Science', code: 'PY201' },
      module_name: 'NumPy Vectorization',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(instructorService, 'fetchMyBatches').mockResolvedValue(MOCK_BATCHES);
    vi.spyOn(liveSessionService, 'fetchInstructorLiveSessions').mockResolvedValue(MOCK_SESSIONS);
  });

  it('renders sessions by status tab and enforces action button visibility rules', async () => {
    render(
      <MemoryRouter>
        <InstructorLiveLecturesPage />
      </MemoryRouter>
    );

    // Default tab: Upcoming Live Lectures
    await waitFor(() => {
      expect(screen.getByText('Scheduled Kickoff Class')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /^Start Lecture$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Edit$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Cancel$/i })).toBeInTheDocument();
    expect(screen.queryByText('Active Live Workshop')).not.toBeInTheDocument();

    // Switch to Live Now tab
    fireEvent.click(screen.getByRole('button', { name: /Live Now/i }));
    expect(screen.getByText('Active Live Workshop')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open Classroom/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^End Lecture$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Start Lecture$/i })).not.toBeInTheDocument();

    // Switch to Cancelled Lectures tab -> no Start button
    fireEvent.click(screen.getByRole('button', { name: /Cancelled Lectures/i }));
    expect(screen.getByText('Cancelled Holiday Class')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Start Lecture$/i })).not.toBeInTheDocument();
  });

  it('confirms Start Lecture, invokes start API, and navigates to classroom handoff', async () => {
    const startSpy = vi
      .spyOn(liveSessionService, 'startInstructorLiveSession')
      .mockResolvedValue({ session: { id: 1, status: 'LIVE' } });

    render(
      <MemoryRouter>
        <InstructorLiveLecturesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Scheduled Kickoff Class')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Start Lecture$/i }));

    // ConfirmDialog should ask for confirmation, then click confirm button
    expect(screen.getByText(/Start Live Lecture\?/i)).toBeInTheDocument();
    const startButtons = screen.getAllByRole('button', { name: /^Start Lecture$/i });
    fireEvent.click(startButtons[startButtons.length - 1]);

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalledWith(10, 1);
      expect(mockNavigate).toHaveBeenCalledWith('/instructor/live-sessions/1/classroom');
    });
  });

  it('displays API error state when fetching live sessions fails', async () => {
    vi.spyOn(liveSessionService, 'fetchInstructorLiveSessions').mockRejectedValue(
      new Error('Failed to reach LMS server')
    );

    render(
      <MemoryRouter>
        <InstructorLiveLecturesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Failed to reach LMS server/i)).toBeInTheDocument();
    });
  });
});

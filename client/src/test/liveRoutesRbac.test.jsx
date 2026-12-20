import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { AuthContext } from '../context/AuthContextCore';
import * as liveSessionService from '../services/liveSessionService';
import * as instructorService from '../services/instructorService';

function renderWithRole(initialEntry, authValue) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthContext.Provider value={authValue}>
        <App />
      </AuthContext.Provider>
    </MemoryRouter>
  );
}

describe('Live Lectures Route Protection & Unknown Session Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(liveSessionService, 'fetchInstructorLiveSessions').mockResolvedValue([]);
    vi.spyOn(liveSessionService, 'fetchStudentLiveSessions').mockResolvedValue([]);
    vi.spyOn(instructorService, 'fetchMyBatches').mockResolvedValue([]);
  });

  it('redirects unauthenticated users to /login when accessing live lecture routes', async () => {
    renderWithRole('/student/live-lectures', {
      token: null,
      user: null,
      isAuthenticated: false,
      isLoading: false,
      allowedPortals: [],
      hasPortalAccess: () => false,
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Login/i })).toBeInTheDocument();
    });
  });

  it('blocks a STUDENT from accessing /instructor/live-lectures via ProtectedRoute', async () => {
    renderWithRole('/instructor/live-lectures', {
      token: 'student-jwt',
      user: { id: 9, username: 'stu1', role: 'STUDENT' },
      isAuthenticated: true,
      isLoading: false,
      allowedPortals: ['student'],
      hasPortalAccess: (portal) => portal === 'student',
    });

    await waitFor(() => {
      expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument();
    });
  });

  it('blocks an INSTRUCTOR from accessing /student/live-lectures via ProtectedRoute', async () => {
    renderWithRole('/student/live-lectures', {
      token: 'inst-jwt',
      user: { id: 3, username: 'inst1', role: 'INSTRUCTOR' },
      isAuthenticated: true,
      isLoading: false,
      allowedPortals: ['instructor'],
      hasPortalAccess: (portal) => portal === 'instructor',
    });

    await waitFor(() => {
      expect(screen.getByText(/Access Restricted/i)).toBeInTheDocument();
    });
  });

  it('handles unknown or invalid live session IDs gracefully on details route', async () => {
    renderWithRole('/student/live-sessions/invalid-id', {
      token: 'student-jwt',
      user: { id: 9, username: 'stu1', role: 'STUDENT' },
      isAuthenticated: true,
      isLoading: false,
      allowedPortals: ['student'],
      hasPortalAccess: (portal) => portal === 'student',
    });

    await waitFor(() => {
      expect(screen.getByText(/Live Session Unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/Invalid live session identifier/i)).toBeInTheDocument();
    });
  });
});

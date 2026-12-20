import { API_BASE_URL } from '../config/apiConfig';
import {
  getAuthToken,
  getViewingInstructorId,
  getViewingStudentId,
} from '../utils/token';

function buildHeaders(portal = 'instructor') {
  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  if (portal === 'instructor') {
    const viewingInstructorId = getViewingInstructorId();
    if (viewingInstructorId) {
      headers['x-instructor-id'] = String(viewingInstructorId);
    }
  } else if (portal === 'student') {
    const viewingStudentId = getViewingStudentId();
    if (viewingStudentId) {
      headers['x-student-id'] = String(viewingStudentId);
    }
  }

  return headers;
}

async function apiRequest(path, { method = 'GET', body, portal = 'instructor', fallbackMessage = 'Request failed' } = {}) {
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: buildHeaders(portal),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      const err = new Error(
        payload?.message ||
          (response.status === 401
            ? 'Your session has expired. Please sign in again.'
            : response.status === 403
            ? 'You are not authorized to access this live session.'
            : response.status === 404
            ? 'Live session not found.'
            : fallbackMessage)
      );
      err.status = response.status;
      err.code = payload?.code;
      throw err;
    }

    return payload.data;
  } catch (error) {
    if (error.name === 'TypeError' && error.message.toLowerCase().includes('fetch')) {
      const netErr = new Error('Unable to connect to the LMS server. Please check your connection and try again.');
      netErr.status = 0;
      netErr.code = 'NETWORK_ERROR';
      throw netErr;
    }
    throw error;
  }
}

export function fetchInstructorLiveSessions({ status, batchId } = {}) {
  const params = new URLSearchParams();
  if (status && status !== 'ALL') params.set('status', status);
  if (batchId && batchId !== 'ALL') params.set('batch_id', String(batchId));
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiRequest(`/instructor/live-sessions${qs}`, {
    portal: 'instructor',
    fallbackMessage: 'Failed to load live sessions',
  });
}

export function fetchStudentLiveSessions({ status } = {}) {
  const params = new URLSearchParams();
  if (status && status !== 'ALL') params.set('status', status);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiRequest(`/student/live-sessions${qs}`, {
    portal: 'student',
    fallbackMessage: 'Failed to load live classes',
  });
}

export function fetchInstructorSessionMetadata(sessionId, batchId = null) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live`
    : `/lectures/${sessionId}/live`;
  return apiRequest(path, {
    portal: 'instructor',
    fallbackMessage: 'Failed to load live session details',
  });
}

export function fetchStudentSessionMetadata(sessionId) {
  return apiRequest(`/student/sessions/${sessionId}/live`, {
    portal: 'student',
    fallbackMessage: 'Failed to verify live session status',
  });
}

export function startInstructorLiveSession(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/start`
    : `/lectures/${sessionId}/live/start`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to start live session',
  });
}

export function endInstructorLiveSession(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/end`
    : `/lectures/${sessionId}/live/end`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to end live session',
  });
}

export function updateLiveLecture(sessionId, data) {
  return apiRequest(`/lectures/${sessionId}`, {
    method: 'PUT',
    body: data,
    portal: 'instructor',
    fallbackMessage: 'Failed to update live session',
  });
}

export function cancelLiveLecture(sessionId) {
  return apiRequest(`/lectures/${sessionId}`, {
    method: 'DELETE',
    portal: 'instructor',
    fallbackMessage: 'Failed to cancel live session',
  });
}

export function requestInstructorLiveToken(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/token`
    : `/lectures/${sessionId}/live/token`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to obtain instructor classroom credentials',
  });
}

export function requestStudentLiveToken(sessionId) {
  return apiRequest(`/student/sessions/${sessionId}/live/token`, {
    method: 'POST',
    portal: 'student',
    fallbackMessage: 'Failed to obtain student classroom credentials',
  });
}


export function startSessionRecording(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/recording/start`
    : `/lectures/${sessionId}/live/recording/start`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to start lecture recording',
  });
}

export function stopSessionRecording(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/recording/stop`
    : `/lectures/${sessionId}/live/recording/stop`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to stop lecture recording',
  });
}

export function retrySessionRecordingUpload(batchId, sessionId) {
  const path = batchId
    ? `/instructor/batches/${batchId}/sessions/${sessionId}/live/recording/retry`
    : `/lectures/${sessionId}/live/recording/retry`;
  return apiRequest(path, {
    method: 'POST',
    portal: 'instructor',
    fallbackMessage: 'Failed to retry recording upload',
  });
}

export function fetchRecordingPlayback(sessionId) {
  return apiRequest(`/recordings/sessions/${sessionId}/playback`, {
    portal: 'shared',
    fallbackMessage: 'Recording is not available for playback',
  });
}

export function formatPlaybackUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  if (rawUrl.startsWith('/api/')) {
    const apiOrigin = API_BASE_URL.replace(/\/api\/?$/, '');
    return `${apiOrigin}${rawUrl}`;
  }
  return rawUrl;
}

export async function resolveAuthorizedVideoUrl(recordingUrl, sessionId) {
  if (!recordingUrl) return '';
  if (
    sessionId &&
    /\/api\/recordings\/sessions\/\d+\/stream\.mp4/i.test(recordingUrl) &&
    !/[?&]st=/i.test(recordingUrl)
  ) {
    const data = await fetchRecordingPlayback(sessionId);
    return formatPlaybackUrl(data?.playbackUrl || recordingUrl);
  }
  return formatPlaybackUrl(recordingUrl);
}

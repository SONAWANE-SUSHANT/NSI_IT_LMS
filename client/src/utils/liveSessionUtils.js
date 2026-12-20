/**
 * Shared formatting and status display utilities for Stage 3 Live Lecture UI
 */

export const SESSION_STATUS_META = {
  LIVE: {
    label: 'Live Now',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500 animate-pulse',
  },
  SCHEDULED: {
    label: 'Scheduled',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dotClass: 'bg-indigo-500',
  },
  PUBLISHED: {
    label: 'Upcoming',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dotClass: 'bg-indigo-500',
  },
  COMPLETED: {
    label: 'Completed',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  CANCELLED: {
    label: 'Cancelled',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-300',
    dotClass: 'bg-slate-400',
  },
  DRAFT: {
    label: 'Draft',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    dotClass: 'bg-amber-500',
  },
};

export function getStatusMeta(status) {
  return (
    SESSION_STATUS_META[status] || {
      label: status || 'Unknown',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      dotClass: 'bg-slate-400',
    }
  );
}

export function formatSessionDate(dt) {
  if (!dt) return 'Not scheduled';
  return new Date(dt).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatSessionTime(dt) {
  if (!dt) return '—';
  return new Date(dt).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function toLocalDateAndTimeInputs(dt) {
  if (!dt) return { date: '', time: '' };
  const d = new Date(dt);
  if (isNaN(d.getTime())) return { date: '', time: '' };
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

export function getInstructorDisplayName(instructor) {
  if (!instructor) return 'Assigned Faculty';
  const full = `${instructor.first_name || ''} ${instructor.last_name || ''}`.trim();
  return full ? `Prof. ${full}` : 'Assigned Faculty';
}

export function getJoinBlockedMessage(sessionOrMeta) {
  if (!sessionOrMeta) return 'Session is currently unavailable.';
  if (sessionOrMeta.joinMessage) return sessionOrMeta.joinMessage;
  const status = sessionOrMeta.status;
  if (status === 'CANCELLED') return 'This live lecture has been cancelled.';
  if (status === 'COMPLETED') return 'This live lecture has already ended.';
  if (status !== 'LIVE') return 'Waiting for instructor to start the lecture.';
  return 'Joining is currently unavailable.';
}

export const RECORDING_STATUS_META = {
  AVAILABLE: {
    label: 'Recording Available',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  PROCESSING: {
    label: 'Recording Processing',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    dotClass: 'bg-amber-500 animate-pulse',
  },
  FAILED: {
    label: 'Recording Failed',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
  },
  NOT_AVAILABLE: {
    label: 'No Recording',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    dotClass: 'bg-slate-400',
  },
};

export function getRecordingStatusMeta(status) {
  return RECORDING_STATUS_META[status] || RECORDING_STATUS_META.NOT_AVAILABLE;
}

export function isProtectedRecordingProxyUrl(url = '') {
  return typeof url === 'string' && /\/api\/recordings\/sessions\/\d+\/stream\.mp4/i.test(url) && !/[?&]st=/i.test(url);
}

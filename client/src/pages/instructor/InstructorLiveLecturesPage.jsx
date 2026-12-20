import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Video,
  Plus,
  RefreshCw,
  Search,
  AlertCircle,
  CheckCircle2,
  Filter,
} from 'lucide-react';
import { useInstructorPortal } from '../../context/InstructorPortalContext';
import { fetchMyBatches } from '../../services/instructorService';
import {
  fetchInstructorLiveSessions,
  startInstructorLiveSession,
  endInstructorLiveSession,
  cancelLiveLecture,
  retrySessionRecordingUpload,
} from '../../services/liveSessionService';
import ScheduleLiveLectureModal from '../../components/instructor/ScheduleLiveLectureModal';
import InstructorLiveSessionCard from '../../components/instructor/InstructorLiveSessionCard';
import VideoPlayerModal from '../../components/shared/VideoPlayerModal';
import ConfirmDialog from '../../components/admin/ConfirmDialog';
import LoadingState from '../../components/admin/LoadingState';
import EmptyState from '../../components/admin/EmptyState';
import ErrorState from '../../components/admin/ErrorState';

const TABS = [
  { key: 'UPCOMING', label: 'Upcoming Live Lectures' },
  { key: 'LIVE', label: 'Live Now' },
  { key: 'COMPLETED', label: 'Completed Lectures' },
  { key: 'CANCELLED', label: 'Cancelled Lectures' },
  { key: 'ALL', label: 'All' },
];

export default function InstructorLiveLecturesPage() {
  const navigate = useNavigate();
  const { isViewingAsAdmin, baseRoute } = useInstructorPortal();
  const basePath = isViewingAsAdmin ? baseRoute || '/instructor' : '/instructor';

  const [batches, setBatches] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [activeTab, setActiveTab] = useState('UPCOMING');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal & Confirm state
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState(null);
  const [playingSession, setPlayingSession] = useState(null);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [confirmState, setConfirmState] = useState({
    isOpen: false,
    type: null, // 'start' | 'end' | 'cancel'
    session: null,
  });

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const [batchesData, sessionsData] = await Promise.all([
        fetchMyBatches(),
        fetchInstructorLiveSessions(),
      ]);
      setBatches(Array.isArray(batchesData) ? batchesData : []);
      setSessions(Array.isArray(sessionsData) ? sessionsData : []);
    } catch (err) {
      setError(err.message || 'Failed to load live lectures');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const counts = useMemo(() => {
    return {
      UPCOMING: sessions.filter((s) => ['SCHEDULED', 'PUBLISHED', 'DRAFT'].includes(s.status)).length,
      LIVE: sessions.filter((s) => s.status === 'LIVE').length,
      COMPLETED: sessions.filter((s) => s.status === 'COMPLETED').length,
      CANCELLED: sessions.filter((s) => s.status === 'CANCELLED').length,
      ALL: sessions.length,
    };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (activeTab === 'UPCOMING' && !['SCHEDULED', 'PUBLISHED', 'DRAFT'].includes(s.status)) {
        return false;
      }
      if (activeTab === 'LIVE' && s.status !== 'LIVE') return false;
      if (activeTab === 'COMPLETED' && s.status !== 'COMPLETED') return false;
      if (activeTab === 'CANCELLED' && s.status !== 'CANCELLED') return false;

      if (batchFilter !== 'ALL' && String(s.batch_id) !== String(batchFilter)) {
        return false;
      }

      if (term) {
        const hay = [
          s.title,
          s.course?.name,
          s.course?.code,
          s.module_name,
          s.batch_name,
          s.batch_code,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }

      return true;
    });
  }, [sessions, activeTab, batchFilter, searchQuery]);

  const showSuccess = (msg) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  const handleRetryRecordingUpload = async (session) => {
    if (!session || actionLoadingId) return;
    setActionError('');
    setActionLoadingId(session.id);
    try {
      await retrySessionRecordingUpload(session.batch_id, session.id);
      await loadData();
      showSuccess(`Recording for "${session.title}" uploaded to Google Drive.`);
    } catch (err) {
      setActionError(err.message || 'Failed to retry recording upload.');
      await loadData();
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleConfirmAction = async () => {
    const { type, session } = confirmState;
    if (!session || actionLoadingId) return;

    setActionError('');
    setActionLoadingId(session.id);

    try {
      if (type === 'start') {
        await startInstructorLiveSession(session.batch_id, session.id);
        setConfirmState({ isOpen: false, type: null, session: null });
        await loadData();
        navigate(`${basePath}/live-sessions/${session.id}/classroom`);
        return;
      }

      if (type === 'end') {
        const res = await endInstructorLiveSession(session.batch_id, session.id);
        setConfirmState({ isOpen: false, type: null, session: null });
        await loadData();
        if (res?.roomCleanup?.warning) {
          showSuccess(`Lecture ended. Note: ${res.roomCleanup.warning}`);
        } else {
          showSuccess(`"${session.title}" has been ended.`);
        }
        return;
      }

      if (type === 'cancel') {
        await cancelLiveLecture(session.id);
        setConfirmState({ isOpen: false, type: null, session: null });
        await loadData();
        showSuccess(`"${session.title}" has been cancelled.`);
      }
    } catch (err) {
      setConfirmState({ isOpen: false, type: null, session: null });
      setActionError(err.message || 'Action could not be completed');
      if (err.status === 409) {
        await loadData();
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  const confirmDialogConfig = useMemo(() => {
    const { type, session } = confirmState;
    if (!session) return {};
    if (type === 'start') {
      return {
        title: 'Start Live Lecture?',
        message: `Are you ready to start "${session.title}" for batch ${session.batch_name || session.batch_code}? Enrolled students will be able to join once started.`,
        confirmLabel: 'Start Lecture',
        variant: 'primary',
      };
    }
    if (type === 'end') {
      return {
        title: 'End Live Lecture for All?',
        message: `Ending "${session.title}" will mark the session as completed and close the live classroom room for all participants.`,
        confirmLabel: 'End Lecture',
        variant: 'danger',
      };
    }
    return {
      title: 'Cancel Scheduled Lecture?',
      message: `Are you sure you want to cancel "${session.title}"? Cancelled lectures cannot be started.`,
      confirmLabel: 'Cancel Lecture',
      variant: 'warning',
    };
  }, [confirmState]);

  const recordingsReadyCount = useMemo(
    () =>
      sessions.filter(
        (s) => s.status === 'COMPLETED' && s.recording_status === 'AVAILABLE' && Boolean(s.recording_url)
      ).length,
    [sessions]
  );

  return (
    <div className="space-y-6">
      {/* Studio Showcase Header */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#0d1d24] via-[#173f3a] to-[#227c6b] text-white p-6 sm:p-7 rounded-3xl border border-emerald-400/20 shadow-lg">
        <div className="pointer-events-none absolute -top-16 -right-12 w-56 h-56 rounded-full bg-emerald-400/20 blur-3xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-white bg-white/15 backdrop-blur-md border border-white/20 shadow-md shrink-0">
              <Video className="w-6 h-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-400/20 text-emerald-100 border border-emerald-300/30">
                LiveKit Classroom Control
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-1">
                Live Lecture Management
              </h1>
              <p className="text-xs text-emerald-50/80 mt-0.5">
                Schedule batch sessions, run live classes with automatic Egress recording, and manage replays.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className={`w-2 h-2 rounded-full ${counts.LIVE > 0 ? 'bg-emerald-300 animate-pulse' : 'bg-slate-400'}`} />
              <span className="font-bold text-white">{counts.LIVE}</span>
              <span className="text-emerald-50/80">Live</span>
            </div>

            <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className="font-bold text-white">{counts.UPCOMING}</span>
              <span className="text-emerald-50/80">Upcoming</span>
            </div>

            <div className="hidden xl:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className="font-bold text-emerald-200">{recordingsReadyCount}</span>
              <span className="text-emerald-50/80">Recordings</span>
            </div>

            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              title="Refresh Live Lectures"
              className="p-2.5 rounded-xl text-white bg-white/15 hover:bg-white/25 border border-white/20 backdrop-blur-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingSession(null);
                setScheduleModalOpen(true);
              }}
              disabled={batches.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-[#101b34] bg-white hover:bg-emerald-50 shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              <span>Schedule Live Lecture</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback banners */}
      {successMsg && (
        <div
          role="status"
          className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2 text-xs font-semibold text-emerald-800"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-2 text-xs font-semibold text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="text-rose-500 hover:text-rose-800 font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs + Filters */}
      <div className="bg-white rounded-2xl border border-[#e4e7f0] p-4 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#f6f7fb] border border-[#e4e7f0]">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-[#3c4cb8] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {counts[tab.key]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search by title, course, or batch..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#e4e7f0] bg-[#f8f9fd] focus:bg-white text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              aria-label="Filter by batch"
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#e4e7f0] bg-[#f8f9fd] focus:bg-white text-xs font-semibold text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
            >
              <option value="ALL">All Assigned Batches</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.batch_code})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <LoadingState rows={4} />
      ) : error ? (
        <ErrorState title="Failed to load live lectures" message={error} onRetry={loadData} />
      ) : filteredSessions.length === 0 ? (
        <EmptyState
          title="No live lectures found"
          description={
            batches.length === 0
              ? 'You are not assigned to any batches yet.'
              : 'Schedule a new live lecture or switch status tabs to see other sessions.'
          }
          icon={<Video className="w-7 h-7 text-slate-400" />}
          actionLabel={batches.length > 0 ? 'Schedule Live Lecture' : undefined}
          onAction={
            batches.length > 0
              ? () => {
                  setEditingSession(null);
                  setScheduleModalOpen(true);
                }
              : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filteredSessions.map((session) => (
            <InstructorLiveSessionCard
              key={session.id}
              session={session}
              isActionLoading={actionLoadingId === session.id}
              onViewDetails={(s) => navigate(`${basePath}/live-sessions/${s.id}`)}
              onEdit={(s) => {
                setEditingSession(s);
                setScheduleModalOpen(true);
              }}
              onCancel={(s) => setConfirmState({ isOpen: true, type: 'cancel', session: s })}
              onStart={(s) => setConfirmState({ isOpen: true, type: 'start', session: s })}
              onOpenClassroom={(s) => navigate(`${basePath}/live-sessions/${s.id}/classroom`)}
              onEnd={(s) => setConfirmState({ isOpen: true, type: 'end', session: s })}
              onWatchRecording={(s) => setPlayingSession(s)}
              onRetryRecording={handleRetryRecordingUpload}
            />
          ))}
        </div>
      )}

      <VideoPlayerModal
        isOpen={Boolean(playingSession)}
        onClose={() => setPlayingSession(null)}
        lecture={playingSession}
        moduleName={playingSession?.module_name}
        courseName={playingSession?.course?.name}
      />

      {/* Schedule / Edit Modal */}
      <ScheduleLiveLectureModal
        isOpen={scheduleModalOpen}
        batches={batches}
        initialBatchId={batchFilter !== 'ALL' ? batchFilter : ''}
        editingSession={editingSession}
        onClose={() => {
          setScheduleModalOpen(false);
          setEditingSession(null);
        }}
        onSuccess={(mode) => {
          loadData();
          showSuccess(
            mode === 'updated'
              ? 'Live lecture updated successfully.'
              : 'Live lecture scheduled successfully.'
          );
        }}
      />

      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmState.isOpen}
        title={confirmDialogConfig.title}
        message={confirmDialogConfig.message}
        confirmLabel={confirmDialogConfig.confirmLabel}
        variant={confirmDialogConfig.variant}
        isLoading={Boolean(actionLoadingId)}
        onConfirm={handleConfirmAction}
        onCancel={() => {
          if (!actionLoadingId) {
            setConfirmState({ isOpen: false, type: null, session: null });
          }
        }}
      />
    </div>
  );
}

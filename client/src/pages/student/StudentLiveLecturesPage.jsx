import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Video,
  RefreshCw,
  Search,
  AlertCircle,
} from 'lucide-react';
import { useStudentPortal } from '../../context/StudentPortalContext';
import {
  fetchStudentLiveSessions,
  fetchStudentSessionMetadata,
} from '../../services/liveSessionService';
import { getJoinBlockedMessage } from '../../utils/liveSessionUtils';
import StudentLiveSessionCard from '../../components/student/StudentLiveSessionCard';
import VideoPlayerModal from '../../components/shared/VideoPlayerModal';
import LoadingState from '../../components/admin/LoadingState';
import EmptyState from '../../components/admin/EmptyState';
import ErrorState from '../../components/admin/ErrorState';

const TABS = [
  { key: 'LIVE', label: 'Live Now' },
  { key: 'UPCOMING', label: 'Upcoming Live Classes' },
  { key: 'PREVIOUS', label: 'Previous Classes' },
  { key: 'ALL', label: 'All' },
];

export default function StudentLiveLecturesPage() {
  const navigate = useNavigate();
  const { isViewingAsAdmin, baseRoute } = useStudentPortal();
  const basePath = isViewingAsAdmin ? baseRoute || '/student' : '/student';

  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joiningId, setJoiningId] = useState(null);

  const [activeTab, setActiveTab] = useState('LIVE');
  const [searchQuery, setSearchQuery] = useState('');
  const [playingSession, setPlayingSession] = useState(null);

  const loadSessions = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const data = await fetchStudentLiveSessions();
      const list = Array.isArray(data) ? data : [];
      setSessions(list);

      // Default to Upcoming tab if no live class is currently active
      if (!list.some((s) => s.status === 'LIVE')) {
        setActiveTab((prev) => (prev === 'LIVE' ? 'UPCOMING' : prev));
      }
    } catch (err) {
      setError(err.message || 'Failed to load live classes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const counts = useMemo(() => {
    return {
      LIVE: sessions.filter((s) => s.status === 'LIVE').length,
      UPCOMING: sessions.filter((s) => ['SCHEDULED', 'PUBLISHED'].includes(s.status)).length,
      PREVIOUS: sessions.filter((s) => ['COMPLETED', 'CANCELLED'].includes(s.status)).length,
      ALL: sessions.length,
    };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (activeTab === 'LIVE' && s.status !== 'LIVE') return false;
      if (activeTab === 'UPCOMING' && !['SCHEDULED', 'PUBLISHED'].includes(s.status)) {
        return false;
      }
      if (activeTab === 'PREVIOUS' && !['COMPLETED', 'CANCELLED'].includes(s.status)) {
        return false;
      }

      if (term) {
        const hay = [
          s.title,
          s.course_name,
          s.course?.name,
          s.module_name,
          s.batch_name,
          s.batch_code,
          s.instructor?.first_name,
          s.instructor?.last_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(term)) return false;
      }

      return true;
    });
  }, [sessions, activeTab, searchQuery]);

  const handleJoinClick = async (session) => {
    if (!session?.id || joiningId) return;
    setJoinError('');

    try {
      setJoiningId(session.id);
      const metadata = await fetchStudentSessionMetadata(session.id);

      if (!metadata?.canJoin) {
        setJoinError(getJoinBlockedMessage(metadata));
        await loadSessions();
        return;
      }

      navigate(`${basePath}/live-sessions/${session.id}/classroom`);
    } catch (err) {
      setJoinError(err.message || 'Unable to verify session access. Please try again.');
    } finally {
      setJoiningId(null);
    }
  };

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
      <div className="relative overflow-hidden bg-gradient-to-br from-[#101b34] via-[#232d6e] to-[#3c4cb8] text-white p-6 sm:p-7 rounded-3xl border border-indigo-400/20 shadow-lg">
        <div className="pointer-events-none absolute -top-16 -right-12 w-56 h-56 rounded-full bg-indigo-400/20 blur-3xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-white bg-white/15 backdrop-blur-md border border-white/20 shadow-md shrink-0">
              <Video className="w-6 h-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/30">
                Enrolled Cohort Sessions
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-1">
                Live Classes
              </h1>
              <p className="text-xs text-indigo-100/80 mt-0.5">
                Join active classrooms, review upcoming schedules, and replay recorded sessions.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className={`w-2 h-2 rounded-full ${counts.LIVE > 0 ? 'bg-rose-400 animate-pulse' : 'bg-slate-400'}`} />
              <span className="font-bold text-white">{counts.LIVE}</span>
              <span className="text-indigo-100/80">Live</span>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className="font-bold text-white">{counts.UPCOMING}</span>
              <span className="text-indigo-100/80">Upcoming</span>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs">
              <span className="font-bold text-emerald-300">{recordingsReadyCount}</span>
              <span className="text-indigo-100/80">Recordings</span>
            </div>

            <button
              type="button"
              onClick={loadSessions}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-white/15 hover:bg-white/25 border border-white/20 backdrop-blur-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {joinError && (
        <div
          role="alert"
          className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-2 text-xs font-semibold text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{joinError}</span>
          </div>
          <button
            type="button"
            onClick={() => setJoinError('')}
            className="text-rose-500 hover:text-rose-800 font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="bg-white rounded-2xl border border-[#e4e7f0] p-4 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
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

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search live classes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#e4e7f0] bg-[#f8f9fd] focus:bg-white text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#3c4cb8]"
            />
          </div>
        </div>
      </div>

      {/* Sessions Grid */}
      {loading ? (
        <LoadingState rows={4} />
      ) : error ? (
        <ErrorState title="Unable to load live classes" message={error} onRetry={loadSessions} />
      ) : filteredSessions.length === 0 ? (
        <EmptyState
          title="No live classes in this view"
          description="Only live classes scheduled for your actively enrolled batches appear here."
          icon={<Video className="w-7 h-7 text-slate-400" />}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filteredSessions.map((session) => (
            <StudentLiveSessionCard
              key={session.id}
              session={session}
              isJoining={joiningId === session.id}
              onJoin={handleJoinClick}
              onViewDetails={(s) => navigate(`${basePath}/live-sessions/${s.id}`)}
              onWatchRecording={(s) => setPlayingSession(s)}
            />
          ))}
        </div>
      )}

      <VideoPlayerModal
        isOpen={Boolean(playingSession)}
        onClose={() => setPlayingSession(null)}
        lecture={playingSession}
        moduleName={playingSession?.module_name}
        courseName={playingSession?.course_name || playingSession?.course?.name}
      />
    </div>
  );
}

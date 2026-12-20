import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Video,
  Calendar,
  Clock,
  BookOpen,
  Layers,
  Users,
  User,
  Play,
  Square,
  XCircle,
  AlertCircle,
  Lock,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { useInstructorPortal } from '../../context/InstructorPortalContext';
import { useStudentPortal } from '../../context/StudentPortalContext';
import {
  fetchInstructorSessionMetadata,
  fetchStudentSessionMetadata,
  startInstructorLiveSession,
  endInstructorLiveSession,
  cancelLiveLecture,
  retrySessionRecordingUpload,
} from '../../services/liveSessionService';
import {
  formatSessionDate,
  formatSessionTime,
  getInstructorDisplayName,
  getJoinBlockedMessage,
  getRecordingStatusMeta,
  getStatusMeta,
} from '../../utils/liveSessionUtils';
import ConfirmDialog from '../../components/admin/ConfirmDialog';
import VideoPlayerModal from '../../components/shared/VideoPlayerModal';
import LoadingState from '../../components/admin/LoadingState';
import ErrorState from '../../components/admin/ErrorState';

export default function LiveSessionDetailsPage({ role = 'STUDENT' }) {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const instructorPortal = useInstructorPortal();
  const studentPortal = useStudentPortal();

  const isInstructor = role === 'INSTRUCTOR';
  const basePath = isInstructor
    ? instructorPortal.isViewingAsAdmin
      ? instructorPortal.baseRoute || '/instructor'
      : '/instructor'
    : studentPortal.isViewingAsAdmin
    ? studentPortal.baseRoute || '/student'
    : '/student';

  const listRoute = `${basePath}/live-lectures`;

  const [metadata, setMetadata] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [confirmType, setConfirmType] = useState(null);
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);

  const loadMetadata = useCallback(async () => {
    if (!sessionId || !Number.isInteger(Number(sessionId)) || Number(sessionId) <= 0) {
      setError('Invalid live session identifier.');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError('');
      const data = isInstructor
        ? await fetchInstructorSessionMetadata(sessionId)
        : await fetchStudentSessionMetadata(sessionId);
      setMetadata(data);
    } catch (err) {
      setError(err.message || 'Failed to load live session details.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, isInstructor]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const handleStudentJoin = async () => {
    setActionError('');
    try {
      setActionLoading(true);
      const fresh = await fetchStudentSessionMetadata(sessionId);
      setMetadata(fresh);
      if (!fresh?.canJoin) {
        setActionError(getJoinBlockedMessage(fresh));
        return;
      }
      navigate(`${basePath}/live-sessions/${sessionId}/classroom`);
    } catch (err) {
      setActionError(err.message || 'Unable to join live session.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmInstructorAction = async () => {
    const sess = metadata?.session;
    if (!sess || actionLoading) return;
    setActionError('');

    try {
      setActionLoading(true);
      if (confirmType === 'start') {
        await startInstructorLiveSession(sess.batch_id, sess.id);
        setConfirmType(null);
        navigate(`${basePath}/live-sessions/${sess.id}/classroom`);
        return;
      }
      if (confirmType === 'end') {
        await endInstructorLiveSession(sess.batch_id, sess.id);
        setConfirmType(null);
        await loadMetadata();
        return;
      }
      if (confirmType === 'cancel') {
        await cancelLiveLecture(sess.id);
        setConfirmType(null);
        await loadMetadata();
      }
    } catch (err) {
      setConfirmType(null);
      setActionError(err.message || 'Operation failed.');
      await loadMetadata();
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingState rows={4} />
      </div>
    );
  }

  if (error || !metadata?.session) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => navigate(listRoute)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Live Lectures</span>
        </button>
        <ErrorState
          title="Live Session Unavailable"
          message={error || 'The requested live session could not be loaded.'}
          onRetry={loadMetadata}
        />
      </div>
    );
  }

  const { session } = metadata;
  const statusMeta = getStatusMeta(session.status);
  const recMeta = getRecordingStatusMeta(session.recording_status);
  const hasPlayableRecording =
    session.status === 'COMPLETED' &&
    session.recording_status === 'AVAILABLE' &&
    Boolean(session.recording_url);

  const handleRetryUpload = async () => {
    setActionError('');
    try {
      setActionLoading(true);
      await retrySessionRecordingUpload(session.batch_id, session.id);
      await loadMetadata();
    } catch (err) {
      setActionError(err.message || 'Failed to retry Google Drive upload.');
      await loadMetadata();
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(listRoute)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Live Lectures</span>
        </button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2 text-xs font-semibold text-rose-700"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="bg-white rounded-3xl border border-[#e4e7f0] overflow-hidden shadow-sm">
        {/* Studio Hero Header */}
        <div className="relative overflow-hidden bg-gradient-to-br from-[#101b34] via-[#232d6e] to-[#3c4cb8] text-white p-6 sm:p-8">
          <div className="pointer-events-none absolute -top-16 -right-12 w-56 h-56 rounded-full bg-indigo-400/20 blur-3xl" />
          <div className="relative flex flex-col sm:flex-row sm:items-start justify-between gap-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${statusMeta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                  <span>{statusMeta.label}</span>
                </span>
                <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-lg bg-white/15 text-indigo-100 border border-white/20">
                  {session.batch_code || session.batch_name}
                </span>
              </div>

              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                {session.title}
              </h1>
            </div>

            {/* Primary Action */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isInstructor ? (
                <>
                  {metadata.canStart && (
                    <button
                      type="button"
                      onClick={() => setConfirmType('start')}
                      disabled={actionLoading}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-[#101b34] bg-white hover:bg-indigo-50 shadow-md cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>Start Lecture</span>
                    </button>
                  )}

                  {session.status === 'LIVE' && (
                    <>
                      <button
                        type="button"
                        onClick={() => navigate(`${basePath}/live-sessions/${session.id}/classroom`)}
                        disabled={actionLoading}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-500 hover:bg-emerald-600 shadow-md cursor-pointer disabled:opacity-50"
                      >
                        <Video className="w-4 h-4" />
                        <span>Open Classroom</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      {metadata.canEnd && (
                        <button
                          type="button"
                          onClick={() => setConfirmType('end')}
                          disabled={actionLoading}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 shadow-md cursor-pointer disabled:opacity-50"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>End Lecture</span>
                        </button>
                      )}
                    </>
                  )}

                  {['DRAFT', 'SCHEDULED', 'PUBLISHED'].includes(session.status) && (
                    <button
                      type="button"
                      onClick={() => setConfirmType('cancel')}
                      disabled={actionLoading}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-rose-100 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-300/30 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancel</span>
                    </button>
                  )}
                </>
              ) : metadata.canJoin ? (
                <button
                  type="button"
                  onClick={handleStudentJoin}
                  disabled={actionLoading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-700 hover:to-rose-600 shadow-md cursor-pointer disabled:opacity-50"
                >
                  <Video className="w-4 h-4" />
                  <span>{actionLoading ? 'Verifying...' : 'Join Lecture'}</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-indigo-100 bg-white/10 border border-white/15 backdrop-blur-xs">
                  <Lock className="w-4 h-4 text-indigo-200" />
                  <span>{getJoinBlockedMessage(metadata)}</span>
                </div>
              )}

              {hasPlayableRecording && (
                <button
                  type="button"
                  onClick={() => setIsPlayerOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-[#101b34] bg-white hover:bg-indigo-50 shadow-md cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                  <span>Watch Recording</span>
                </button>
              )}

              {isInstructor &&
                session.status === 'COMPLETED' &&
                session.recording_status === 'FAILED' &&
                session.canRetryRecording && (
                  <button
                    type="button"
                    onClick={handleRetryUpload}
                    disabled={actionLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-amber-100 bg-amber-500/25 hover:bg-amber-500/35 border border-amber-300/35 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>{actionLoading ? 'Retrying...' : 'Retry Upload'}</span>
                  </button>
                )}
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-6">

        {/* Details Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5 text-[#3c4cb8]" />
              Course
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {session.course_code ? `[${session.course_code}] ` : ''}
              {session.course_name || 'Course'}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              Module
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {session.module_name || 'Module'}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              Batch
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {session.batch_name || 'Batch'}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-slate-500" />
              Instructor
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {getInstructorDisplayName(session.instructor)}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-indigo-600" />
              Scheduled Date
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {formatSessionDate(session.scheduled_at)}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              Time & Duration
            </span>
            <p className="text-xs sm:text-sm font-bold text-slate-900">
              {formatSessionTime(session.scheduled_at)} ({session.duration_minutes || 60} mins)
            </p>
          </div>
        </div>

        {/* Description / Instructions */}
        <div className="space-y-2 pt-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Session Agenda & Instructions
          </h2>
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-xs sm:text-sm text-slate-700 whitespace-pre-line leading-relaxed">
            {session.description || 'No additional description or pre-class instructions provided.'}
          </div>
        </div>

        {/* Recording Status Section */}
        {session.recording_status && session.recording_status !== 'NOT_AVAILABLE' && (
          <div className="space-y-2 pt-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Class Recording Status
            </h2>
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${recMeta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${recMeta.dotClass}`} />
                  <span>{recMeta.label}</span>
                </span>
                {session.recording_status === 'PROCESSING' && (
                  <p className="text-xs text-slate-600">
                    Recording is finalizing and uploading to Google Drive.
                  </p>
                )}
                {session.recording_status === 'FAILED' && (
                  <p className="text-xs text-rose-700">
                    {isInstructor && session.recording_error
                      ? session.recording_error
                      : 'Recording upload failed or is currently unavailable.'}
                  </p>
                )}
              </div>

              {hasPlayableRecording && (
                <button
                  type="button"
                  onClick={() => setIsPlayerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#2e3a8c] cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                  <span>Watch Recording</span>
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      <VideoPlayerModal
        isOpen={isPlayerOpen}
        onClose={() => setIsPlayerOpen(false)}
        lecture={session}
        moduleName={session.module_name}
        courseName={session.course_name}
      />

      <ConfirmDialog
        isOpen={Boolean(confirmType)}
        title={
          confirmType === 'start'
            ? 'Start Live Lecture?'
            : confirmType === 'end'
            ? 'End Live Lecture?'
            : 'Cancel Live Lecture?'
        }
        message={
          confirmType === 'start'
            ? `Start "${session.title}" now and prepare the classroom?`
            : confirmType === 'end'
            ? `End "${session.title}" for all participants?`
            : `Cancel "${session.title}"?`
        }
        confirmLabel={
          confirmType === 'start'
            ? 'Start Lecture'
            : confirmType === 'end'
            ? 'End Lecture'
            : 'Cancel Lecture'
        }
        variant={confirmType === 'start' ? 'primary' : confirmType === 'end' ? 'danger' : 'warning'}
        isLoading={actionLoading}
        onConfirm={handleConfirmInstructorAction}
        onCancel={() => {
          if (!actionLoading) setConfirmType(null);
        }}
      />
    </div>
  );
}

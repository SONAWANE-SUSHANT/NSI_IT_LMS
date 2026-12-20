import {
  Video,
  Calendar,
  Clock,
  BookOpen,
  Layers,
  Users,
  Eye,
  Edit3,
  XCircle,
  Play,
  Square,
  ExternalLink,
  RefreshCw,
  Film,
} from 'lucide-react';
import {
  formatSessionDate,
  formatSessionTime,
  getRecordingStatusMeta,
  getStatusMeta,
} from '../../utils/liveSessionUtils';

export default function InstructorLiveSessionCard({
  session,
  isActionLoading = false,
  onViewDetails,
  onEdit,
  onCancel,
  onStart,
  onOpenClassroom,
  onEnd,
  onWatchRecording,
  onRetryRecording,
}) {
  const statusMeta = getStatusMeta(session.status);
  const recMeta = getRecordingStatusMeta(session.recording_status);
  const hasPlayableRecording =
    session.status === 'COMPLETED' &&
    session.recording_status === 'AVAILABLE' &&
    Boolean(session.recording_url);
  const courseName = session.course?.name || session.module?.course?.name || 'Course';
  const courseCode = session.course?.code || session.module?.course?.code || '';
  const moduleName = session.module_name || session.module?.name || 'Module';
  const batchName = session.batch_name || session.batch?.name || 'Batch';
  const batchCode = session.batch_code || session.batch?.batch_code || '';

  const isScheduledOrPublished = ['SCHEDULED', 'PUBLISHED'].includes(session.status);
  const isLive = session.status === 'LIVE';
  const canEdit = ['DRAFT', 'SCHEDULED', 'PUBLISHED'].includes(session.status);
  const canCancel = ['DRAFT', 'SCHEDULED', 'PUBLISHED'].includes(session.status);

  const topAccentClass = isLive
    ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-500'
    : session.status === 'COMPLETED'
    ? 'bg-gradient-to-r from-[#3c4cb8] to-emerald-500'
    : session.status === 'CANCELLED'
    ? 'bg-slate-300'
    : 'bg-gradient-to-r from-[#227c6b] to-[#3c4cb8]';

  return (
    <div
      className={`group rounded-2xl border overflow-hidden transition-all duration-200 flex flex-col justify-between ${
        isLive
          ? 'bg-gradient-to-br from-white via-white to-emerald-50/40 border-emerald-200 shadow-md ring-1 ring-emerald-500/15 hover:shadow-lg'
          : 'bg-white border-[#e4e7f0] shadow-xs hover:shadow-md hover:border-[#c7cef5]'
      }`}
    >
      <div className={`h-1.5 w-full ${topAccentClass}`} />

      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-3.5">
          {/* Top badges */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${statusMeta.badgeClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                <span>{statusMeta.label}</span>
              </span>

              <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-md bg-[#eef0fb] text-[#2e3a8c] border border-[#c7cef5]">
                {batchCode || batchName}
              </span>

              {session.recording_status &&
                session.recording_status !== 'NOT_AVAILABLE' && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${recMeta.badgeClass}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${recMeta.dotClass}`} />
                    <span>{recMeta.label}</span>
                  </span>
                )}
            </div>

            <span className="text-[11px] font-mono font-semibold text-slate-400">
              #{session.id}
            </span>
          </div>

          {/* Title & description */}
          <div>
            <h3 className="text-base font-bold text-slate-900 leading-snug break-words group-hover:text-[#2e3a8c] transition-colors">
              {session.title}
            </h3>
            {session.description && (
              <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                {session.description}
              </p>
            )}
          </div>

          {/* Schedule Pill Strip */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-[#f6f7fb] border border-[#e4e7f0]/80 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
              <Calendar className="w-3.5 h-3.5 text-[#3c4cb8] shrink-0" />
              <span>{formatSessionDate(session.scheduled_at)}</span>
            </span>
            <span className="text-slate-300">&bull;</span>
            <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                {formatSessionTime(session.scheduled_at)} &bull; {session.duration_minutes || 60} mins
              </span>
            </span>
          </div>

          {/* Metadata grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-600">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-[#eef0fb] text-[#3c4cb8] flex items-center justify-center shrink-0">
                <BookOpen className="w-3.5 h-3.5" />
              </span>
              <span className="truncate font-semibold text-slate-800">
                {courseCode ? `[${courseCode}] ` : ''}
                {courseName}
              </span>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                <Layers className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">{moduleName}</span>
            </div>

            <div className="flex items-center gap-2 min-w-0 sm:col-span-2">
              <span className="w-6 h-6 rounded-lg bg-[#e1f2ed] text-[#227c6b] flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" />
              </span>
              <span className="truncate font-medium text-slate-700">Batch: {batchName}</span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onViewDetails(session)}
              disabled={isActionLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>View Details</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => onEdit(session)}
                disabled={isActionLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}

            {canCancel && (
              <button
                type="button"
                onClick={() => onCancel(session)}
                disabled={isActionLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {isScheduledOrPublished && (
              <button
                type="button"
                onClick={() => onStart(session)}
                disabled={isActionLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#2e3a8c] shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isActionLoading ? 'Starting...' : 'Start Lecture'}</span>
              </button>
            )}

            {isLive && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenClassroom(session)}
                  disabled={isActionLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Open Classroom</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onEnd(session)}
                  disabled={isActionLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{isActionLoading ? 'Ending...' : 'End Lecture'}</span>
                </button>
              </>
            )}

            {hasPlayableRecording && onWatchRecording && (
              <button
                type="button"
                onClick={() => onWatchRecording(session)}
                disabled={isActionLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#2e3a8c] shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Watch Recording</span>
              </button>
            )}

            {session.status === 'COMPLETED' &&
              session.recording_status === 'FAILED' &&
              session.canRetryRecording &&
              onRetryRecording && (
                <button
                  type="button"
                  onClick={() => onRetryRecording(session)}
                  disabled={isActionLoading}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{isActionLoading ? 'Retrying...' : 'Retry Upload'}</span>
                </button>
              )}
          </div>
        </div>
      </div>
    </div>
  );
}

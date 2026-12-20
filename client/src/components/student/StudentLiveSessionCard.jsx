import {
  Video,
  Calendar,
  Clock,
  BookOpen,
  Layers,
  User,
  Users,
  Eye,
  ArrowRight,
  Lock,
  Film,
} from 'lucide-react';
import {
  formatSessionDate,
  formatSessionTime,
  getInstructorDisplayName,
  getJoinBlockedMessage,
  getRecordingStatusMeta,
  getStatusMeta,
} from '../../utils/liveSessionUtils';

export default function StudentLiveSessionCard({
  session,
  isJoining = false,
  onJoin,
  onViewDetails,
  onWatchRecording,
}) {
  const statusMeta = getStatusMeta(session.status);
  const recMeta = getRecordingStatusMeta(session.recording_status);
  const hasPlayableRecording =
    session.status === 'COMPLETED' &&
    session.recording_status === 'AVAILABLE' &&
    Boolean(session.recording_url);
  const courseName = session.course_name || session.course?.name || 'Course';
  const courseCode = session.course_code || session.course?.code || '';
  const moduleName = session.module_name || session.module?.name || 'Module';
  const batchName = session.batch_name || session.batch?.name || 'Batch';
  const batchCode = session.batch_code || session.batch?.batch_code || '';

  const isLive = session.status === 'LIVE';
  const isJoinable = Boolean(session.canJoin);
  const blockedHint = !isJoinable ? getJoinBlockedMessage(session) : null;

  const topAccentClass = isLive
    ? 'bg-gradient-to-r from-rose-500 via-amber-500 to-rose-500'
    : session.status === 'COMPLETED'
    ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
    : session.status === 'CANCELLED'
    ? 'bg-slate-300'
    : 'bg-gradient-to-r from-[#3c4cb8] to-[#5566d6]';

  return (
    <div
      className={`group rounded-2xl border overflow-hidden transition-all duration-200 flex flex-col justify-between ${
        isLive
          ? 'bg-gradient-to-br from-white via-white to-rose-50/40 border-rose-200/90 shadow-md ring-1 ring-rose-500/10 hover:shadow-lg'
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

            <span className="text-[11px] font-semibold text-slate-400">
              Live Class
            </span>
          </div>

          {/* Title & Description */}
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
                {formatSessionTime(session.scheduled_at)} ({session.duration_minutes || 60} mins)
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

            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-amber-50 text-[#c98a2e] flex items-center justify-center shrink-0">
                <User className="w-3.5 h-3.5" />
              </span>
              <span className="truncate font-medium text-slate-700">
                {getInstructorDisplayName(session.instructor)}
              </span>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Batch: {batchName}</span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onViewDetails(session)}
            disabled={isJoining}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>View Details</span>
          </button>

          {isJoinable ? (
            <button
              type="button"
              onClick={() => onJoin(session)}
              disabled={isJoining}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-700 hover:to-rose-600 shadow-sm shadow-rose-900/20 transition-all cursor-pointer disabled:opacity-50 ml-auto"
            >
              <Video className="w-3.5 h-3.5" />
              <span>{isJoining ? 'Checking Access...' : 'Join Lecture'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : hasPlayableRecording && onWatchRecording ? (
            <button
              type="button"
              onClick={() => onWatchRecording(session)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#2e3a8c] shadow-xs transition-colors cursor-pointer ml-auto"
            >
              <Film className="w-3.5 h-3.5" />
              <span>Watch Recording</span>
            </button>
          ) : session.status === 'COMPLETED' && session.recording_status === 'PROCESSING' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 ml-auto">
              Recording processing…
            </span>
          ) : session.status === 'COMPLETED' && session.recording_status === 'FAILED' ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 ml-auto">
              Recording unavailable
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 ml-auto">
              <Lock className="w-3 h-3 text-slate-400 shrink-0" />
              <span>{blockedHint}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

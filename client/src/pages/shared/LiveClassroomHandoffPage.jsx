import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { RoomContext } from '@livekit/components-react';
import '@livekit/components-styles';
import {
  ArrowLeft,
  Video,
  Clock,
  Users,
  BookOpen,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  WifiOff,
  Loader2,
  PinOff,
  Sparkles,
} from 'lucide-react';
import { useInstructorPortal } from '../../context/InstructorPortalContext';
import { useStudentPortal } from '../../context/StudentPortalContext';
import { useLiveKitClassroom } from '../../hooks/useLiveKitClassroom';
import { formatElapsedSeconds } from '../../utils/liveClassroomUtils';
import ClassroomAudioLayer from '../../components/live/ClassroomAudioLayer';
import ClassroomParticipantTile from '../../components/live/ClassroomParticipantTile';
import ClassroomParticipantsPanel from '../../components/live/ClassroomParticipantsPanel';
import ClassroomControlsBar from '../../components/live/ClassroomControlsBar';
import ConfirmDialog from '../../components/admin/ConfirmDialog';

function getGridClass(count) {
  if (count <= 1) return 'grid-cols-1 max-w-4xl mx-auto';
  if (count === 2) return 'grid-cols-1 md:grid-cols-2 max-w-5xl mx-auto';
  if (count <= 4) return 'grid-cols-1 sm:grid-cols-2 max-w-6xl mx-auto';
  return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
}

/**
 * Interactive Stage 4 LiveKit Video Classroom with studio stage, spotlight pinning, and fullscreen controls.
 */
export default function LiveClassroomHandoffPage({ role = 'STUDENT' }) {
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

  const backToList = `${basePath}/live-lectures`;
  const detailsRoute = `${basePath}/live-sessions/${sessionId}`;

  const classroom = useLiveKitClassroom({ sessionId, role });
  const shellRef = useRef(null);
  const [showParticipants, setShowParticipants] = useState(false);
  const [pinnedIdentity, setPinnedIdentity] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [endError, setEndError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Compute live elapsed timer from session.live_started_at while connected
  useEffect(() => {
    if (classroom.status !== 'connected' && classroom.status !== 'reconnecting') {
      return undefined;
    }

    const startMs = classroom.session?.live_started_at
      ? new Date(classroom.session.live_started_at).getTime()
      : Date.now();

    const updateTimer = () => {
      const diff = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      setElapsedSeconds(diff);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [classroom.status, classroom.session?.live_started_at]);

  // Track browser fullscreen state safely
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && shellRef.current?.requestFullscreen) {
        await shellRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted browsers
    }
  };

  const handleTogglePin = (identity) => {
    setPinnedIdentity((prev) => (prev === identity ? null : identity));
  };

  const handleLeaveClassroom = () => {
    classroom.leaveClassroom();
    navigate(backToList);
  };

  const handleConfirmEndLecture = async () => {
    setEndError('');
    try {
      await classroom.endLecture();
      setConfirmEndOpen(false);
      navigate(backToList);
    } catch (err) {
      setConfirmEndOpen(false);
      setEndError(err.message || 'Unable to end live lecture.');
    }
  };

  const cameraParticipants = classroom.participants;
  const effectivePinnedParticipant =
    !classroom.screenSharingParticipant && pinnedIdentity
      ? cameraParticipants.find((p) => p.identity === pinnedIdentity) || null
      : null;

  // Connecting / loading stages
  if (
    classroom.status === 'loading' ||
    classroom.status === 'requesting_token' ||
    classroom.status === 'connecting'
  ) {
    const stepIndex =
      classroom.status === 'loading'
        ? 0
        : classroom.status === 'requesting_token'
        ? 1
        : 2;

    const stepLabel =
      classroom.status === 'loading'
        ? 'Verifying live session access...'
        : classroom.status === 'requesting_token'
        ? 'Requesting secure classroom credentials...'
        : 'Connecting to LiveKit classroom...';

    const steps = ['Session Access', 'Room Security', 'Media Stage'];

    return (
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(backToList)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Live Lectures</span>
          </button>
        </div>

        <div className="relative overflow-hidden bg-[radial-gradient(ellipse_at_top,_rgba(60,76,184,0.34),_rgba(11,16,34,0.98)_65%,_#060913)] text-white rounded-3xl p-10 sm:p-16 border border-white/10 shadow-2xl flex flex-col items-center justify-center text-center space-y-6">
          <div className="relative">
            <div className="absolute inset-0 rounded-3xl bg-indigo-500/25 blur-xl animate-pulse" />
            <div className="relative w-16 h-16 rounded-2xl bg-[#3c4cb8]/35 border border-indigo-400/40 flex items-center justify-center shadow-lg">
              <Loader2 className="w-8 h-8 text-indigo-200 animate-spin" />
            </div>
          </div>

          <div className="space-y-2 max-w-lg">
            {classroom.session?.batch_code && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/35 text-indigo-200">
                <Sparkles className="w-3 h-3" />
                {classroom.session.batch_code}
              </span>
            )}
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              {classroom.session?.title || 'Entering Live Classroom'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 font-medium">{stepLabel}</p>
          </div>

          {/* Connection step pills */}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {steps.map((label, idx) => {
              const done = idx < stepIndex;
              const current = idx === stepIndex;
              return (
                <div
                  key={label}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                    done
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                      : current
                      ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                      : 'bg-white/[0.04] border-white/10 text-slate-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      done
                        ? 'bg-emerald-400'
                        : current
                        ? 'bg-indigo-300 animate-pulse'
                        : 'bg-slate-600'
                    }`}
                  />
                  <span>{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Ended / Disconnected / Error views
  if (
    classroom.status === 'ended' ||
    classroom.status === 'disconnected' ||
    classroom.status === 'error'
  ) {
    const isEnded = classroom.status === 'ended';
    const isDisconnected = classroom.status === 'disconnected';

    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate(backToList)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-2xs cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Live Lectures</span>
          </button>

          {sessionId && Number.isInteger(Number(sessionId)) && (
            <button
              type="button"
              onClick={() => navigate(detailsRoute)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#3c4cb8] bg-[#e7e9fb] hover:bg-indigo-100 border border-[#c7cef5] cursor-pointer transition-colors"
            >
              <span>View Session Details</span>
            </button>
          )}
        </div>

        <div
          className={`relative overflow-hidden text-white rounded-3xl p-8 sm:p-14 border border-white/10 shadow-2xl text-center space-y-5 ${
            isEnded
              ? 'bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.22),_#090f20_65%)]'
              : isDisconnected
              ? 'bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.2),_#090f20_65%)]'
              : 'bg-[radial-gradient(ellipse_at_top,_rgba(244,63,94,0.22),_#090f20_65%)]'
          }`}
        >
          <div
            className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border shadow-lg ${
              isEnded
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                : isDisconnected
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
            }`}
          >
            {isEnded ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : isDisconnected ? (
              <WifiOff className="w-8 h-8" />
            ) : (
              <AlertCircle className="w-8 h-8" />
            )}
          </div>

          <div className="space-y-2 max-w-md mx-auto">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              {isEnded
                ? 'Lecture Ended'
                : isDisconnected
                ? 'Disconnected from Classroom'
                : 'Unable to Join Classroom'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {classroom.statusMessage || 'Unable to connect to this live session.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {classroom.retryable && (
              <button
                type="button"
                onClick={classroom.retryConnection}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-[#3c4cb8] hover:bg-[#5566d6] shadow-md transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{isDisconnected ? 'Rejoin Classroom' : 'Retry Connection'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(backToList)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-slate-200 bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 transition-colors cursor-pointer"
            >
              <span>Return to Live Lectures</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Active Classroom UI ('connected' | 'reconnecting')
  const { session, participants, screenSharingParticipant } = classroom;
  const filmstripParticipants = effectivePinnedParticipant
    ? cameraParticipants.filter((p) => p.identity !== effectivePinnedParticipant.identity)
    : cameraParticipants;

  const content = (
    <div
      ref={shellRef}
      data-testid="livekit-classroom-shell"
      className={`bg-[radial-gradient(ellipse_at_top,_rgba(60,76,184,0.18),_#060913_45%)] text-white border border-white/[0.08] shadow-2xl flex flex-col overflow-hidden ${
        isFullscreen
          ? 'w-screen h-screen rounded-none'
          : 'rounded-2xl min-h-[78vh] lg:min-h-[calc(100vh-10.5rem)]'
      }`}
    >
      {/* Top Studio Header */}
      <header className="px-4 sm:px-6 py-3.5 bg-[#0b1022]/90 backdrop-blur-md border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5566d6] to-[#2e3a8c] text-white flex items-center justify-center shrink-0 shadow-md ring-1 ring-white/15">
            <Video className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/35">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                LIVE
              </span>
              {session?.batch_code && (
                <span className="text-[11px] font-mono font-semibold text-indigo-200 bg-indigo-500/20 px-2 py-0.5 rounded-md border border-indigo-400/30">
                  {session.batch_code}
                </span>
              )}
              {(session?.course_name || session?.module_name) && (
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-300 truncate max-w-xs">
                  <BookOpen className="w-3 h-3 text-indigo-300 shrink-0" />
                  <span className="truncate">
                    {session.course_name || 'Course'}
                    {session.module_name ? ` • ${session.module_name}` : ''}
                  </span>
                </span>
              )}
            </div>
            <h1 className="text-sm sm:text-base font-extrabold text-white truncate mt-0.5 tracking-tight">
              {session?.title || `Live Lecture #${sessionId}`}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5 text-xs text-slate-200 shrink-0">
          {effectivePinnedParticipant && (
            <button
              type="button"
              onClick={() => setPinnedIdentity(null)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-indigo-100 text-[11px] font-semibold cursor-pointer transition-colors"
            >
              <PinOff className="w-3 h-3" />
              <span>Unpin {effectivePinnedParticipant.name}</span>
            </button>
          )}

          {classroom.recordingStatus === 'PROCESSING' && (
            <span
              data-testid="classroom-recording-badge"
              title="This lecture is being recorded"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 font-bold text-[11px] shadow-xs"
            >
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span>REC</span>
            </span>
          )}

          <span
            title="Classroom elapsed time"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950/80 border border-white/[0.08] font-mono text-xs text-slate-100"
          >
            <Clock className="w-3.5 h-3.5 text-indigo-400" />
            <span>{formatElapsedSeconds(elapsedSeconds)}</span>
          </span>

          <button
            type="button"
            onClick={() => setShowParticipants((v) => !v)}
            title="Toggle participant roster"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950/80 hover:bg-slate-900 border border-white/[0.08] font-semibold cursor-pointer transition-colors"
          >
            <Users className="w-3.5 h-3.5 text-emerald-400" />
            <span>{participants.length}</span>
          </button>
        </div>
      </header>

      {/* Banners (Reconnecting / Audio Autoplay / Media Warning / End Error) */}
      <ClassroomAudioLayer
        participants={participants}
        audioPlaybackBlocked={classroom.audioPlaybackBlocked}
        onEnableAudio={classroom.enableAudioPlayback}
      />

      {(classroom.status === 'reconnecting' || classroom.mediaWarning || endError) && (
        <div className="px-4 sm:px-6 pt-3 space-y-2">
          {classroom.status === 'reconnecting' && (
            <div
              role="status"
              className="px-4 py-2 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs font-semibold text-amber-200 flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
              <span>{classroom.statusMessage || 'Reconnecting to live classroom...'}</span>
            </div>
          )}

          {(classroom.mediaWarning || endError) && (
            <div
              role="alert"
              className="px-4 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>{endError || classroom.mediaWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEndError('');
                  classroom.clearMediaWarning();
                }}
                className="text-rose-200 hover:text-white font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Stage + Optional Participants Sidebar */}
      <div className="flex-1 p-4 sm:p-5 flex flex-col lg:flex-row gap-4 min-h-0 overflow-y-auto">
        <div className="flex-1 min-w-0 flex flex-col gap-4">
          {screenSharingParticipant ? (
            <>
              <div className="flex-1 min-h-[300px]">
                <ClassroomParticipantTile
                  participant={screenSharingParticipant}
                  mode="screen"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {cameraParticipants.map((p) => (
                  <ClassroomParticipantTile
                    key={p.identity}
                    participant={p}
                    mode="camera"
                    compact
                    isPinned={pinnedIdentity === p.identity}
                    onTogglePin={handleTogglePin}
                  />
                ))}
              </div>
            </>
          ) : effectivePinnedParticipant ? (
            <>
              <div className="flex-1 min-h-[280px] max-w-5xl w-full mx-auto">
                <ClassroomParticipantTile
                  participant={effectivePinnedParticipant}
                  mode="camera"
                  isPinned
                  onTogglePin={handleTogglePin}
                />
              </div>
              {filmstripParticipants.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-w-5xl w-full mx-auto">
                  {filmstripParticipants.map((p) => (
                    <ClassroomParticipantTile
                      key={p.identity}
                      participant={p}
                      mode="camera"
                      compact
                      isPinned={false}
                      onTogglePin={handleTogglePin}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className={`grid gap-4 w-full my-auto ${getGridClass(cameraParticipants.length)}`}>
              {cameraParticipants.map((p) => (
                <ClassroomParticipantTile
                  key={p.identity}
                  participant={p}
                  mode="camera"
                  isPinned={false}
                  onTogglePin={handleTogglePin}
                />
              ))}
            </div>
          )}
        </div>

        {showParticipants && (
          <ClassroomParticipantsPanel
            participants={participants}
            pinnedIdentity={pinnedIdentity}
            onTogglePin={handleTogglePin}
            onClose={() => setShowParticipants(false)}
          />
        )}
      </div>

      {/* Bottom Controls Bar */}
      <ClassroomControlsBar
        status={classroom.status}
        isMicEnabled={classroom.isMicEnabled}
        isCameraEnabled={classroom.isCameraEnabled}
        isScreenShareEnabled={classroom.isScreenShareEnabled}
        mediaTogglePending={classroom.mediaTogglePending}
        canScreenShare={classroom.permissions.canScreenShare}
        isInstructor={isInstructor && classroom.permissions.roomAdmin}
        endingLecture={classroom.endingLecture}
        recordingStatus={classroom.recordingStatus}
        recordingBusy={classroom.recordingBusy}
        participantCount={participants.length}
        showParticipants={showParticipants}
        isFullscreen={isFullscreen}
        onToggleMicrophone={classroom.toggleMicrophone}
        onToggleCamera={classroom.toggleCamera}
        onToggleScreenShare={classroom.toggleScreenShare}
        onToggleParticipants={() => setShowParticipants((v) => !v)}
        onToggleFullscreen={handleToggleFullscreen}
        onStartRecording={classroom.startRecording}
        onStopRecording={classroom.stopRecording}
        onLeave={handleLeaveClassroom}
        onEndLectureClick={() => setConfirmEndOpen(true)}
      />

      {isInstructor && (
        <ConfirmDialog
          isOpen={confirmEndOpen}
          title="End Live Lecture for All?"
          message={`Ending "${session?.title || 'this lecture'}" will close the LiveKit room and disconnect all students.`}
          confirmLabel="End Lecture"
          variant="danger"
          isLoading={classroom.endingLecture}
          onConfirm={handleConfirmEndLecture}
          onCancel={() => !classroom.endingLecture && setConfirmEndOpen(false)}
        />
      )}
    </div>
  );

  if (classroom.room) {
    return (
      <RoomContext.Provider value={classroom.room}>
        {content}
      </RoomContext.Provider>
    );
  }

  return content;
}

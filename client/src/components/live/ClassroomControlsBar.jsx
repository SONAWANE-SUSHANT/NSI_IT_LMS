import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MonitorOff,
  Users,
  PhoneOff,
  Square,
  Wifi,
  RefreshCw,
  Circle,
  StopCircle,
  Maximize2,
  Minimize2,
} from 'lucide-react';

/**
 * Responsive floating-dock classroom bottom control bar with separate Leave and Instructor-only End Lecture actions.
 */
export default function ClassroomControlsBar({
  status,
  isMicEnabled,
  isCameraEnabled,
  isScreenShareEnabled,
  mediaTogglePending = {},
  canScreenShare = false,
  isInstructor = false,
  endingLecture = false,
  recordingStatus = 'NOT_AVAILABLE',
  recordingBusy = false,
  participantCount = 0,
  showParticipants = false,
  isFullscreen = false,
  onToggleMicrophone,
  onToggleCamera,
  onToggleScreenShare,
  onToggleParticipants,
  onToggleFullscreen = null,
  onStartRecording,
  onStopRecording,
  onLeave,
  onEndLectureClick,
}) {
  const isReconnecting = status === 'reconnecting';
  const controlsDisabled = endingLecture;

  return (
    <div className="px-4 sm:px-6 py-3.5 bg-[#0b1022]/95 backdrop-blur-md border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
      {/* Left: Connection & device status */}
      <div className="flex items-center gap-2.5 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold border ${
            isReconnecting
              ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
              : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
          }`}
        >
          {isReconnecting ? (
            <RefreshCw className="w-3 h-3 animate-spin" />
          ) : (
            <Wifi className="w-3 h-3" />
          )}
          <span>{isReconnecting ? 'Reconnecting' : 'Connected'}</span>
        </span>
        <span className="hidden xl:inline text-slate-400 font-medium text-[11px]">
          Mic: {isMicEnabled ? 'On' : 'Muted'} &bull; Cam: {isCameraEnabled ? 'On' : 'Off'}
        </span>
      </div>

      {/* Center: Studio media dock */}
      <div className="flex flex-wrap items-center justify-center gap-2 p-1.5 rounded-2xl bg-slate-950/80 border border-white/[0.08] shadow-inner">
        <button
          type="button"
          onClick={onToggleMicrophone}
          disabled={controlsDisabled || mediaTogglePending.mic}
          title={isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
          aria-label={isMicEnabled ? 'Mute Microphone' : 'Unmute Microphone'}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
            isMicEnabled
              ? 'bg-slate-800/90 hover:bg-slate-700 text-white border border-white/10 shadow-xs'
              : 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm shadow-rose-950/40'
          }`}
        >
          {isMicEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span>{isMicEnabled ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleCamera}
          disabled={controlsDisabled || mediaTogglePending.camera}
          title={isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
          aria-label={isCameraEnabled ? 'Turn Off Camera' : 'Turn On Camera'}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
            isCameraEnabled
              ? 'bg-slate-800/90 hover:bg-slate-700 text-white border border-white/10 shadow-xs'
              : 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm shadow-rose-950/40'
          }`}
        >
          {isCameraEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span>{isCameraEnabled ? 'Camera On' : 'Camera Off'}</span>
        </button>

        {canScreenShare && (
          <button
            type="button"
            onClick={onToggleScreenShare}
            disabled={controlsDisabled || mediaTogglePending.screen}
            title={isScreenShareEnabled ? 'Stop sharing screen' : 'Share your screen'}
            aria-label={isScreenShareEnabled ? 'Stop Screen Share' : 'Share Screen'}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
              isScreenShareEnabled
                ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-950/50'
                : 'bg-slate-800/90 hover:bg-slate-700 text-white border border-white/10'
            }`}
          >
            {isScreenShareEnabled ? (
              <MonitorOff className="w-4 h-4" />
            ) : (
              <MonitorUp className="w-4 h-4" />
            )}
            <span>{isScreenShareEnabled ? 'Stop Share' : 'Share Screen'}</span>
          </button>
        )}

        <div className="hidden sm:block w-px h-6 bg-white/10 mx-0.5" />

        <button
          type="button"
          onClick={onToggleParticipants}
          title="Toggle participant roster"
          aria-label="Toggle Participants"
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            showParticipants
              ? 'bg-[#3c4cb8] border-indigo-400/60 text-white shadow-sm'
              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-white/10'
          }`}
        >
          <Users className="w-4 h-4" />
          <span className="hidden sm:inline">Participants</span>
          <span className="px-1.5 py-0.2 rounded-full bg-slate-950/70 text-[10px] font-mono">
            {participantCount}
          </span>
        </button>

        {isInstructor &&
          (recordingStatus === 'PROCESSING' ? (
            <button
              type="button"
              onClick={onStopRecording}
              disabled={controlsDisabled || recordingBusy}
              title="Stop lecture recording"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 transition-colors cursor-pointer disabled:opacity-50"
            >
              <StopCircle className="w-4 h-4 text-rose-400 animate-pulse" />
              <span className="hidden md:inline">
                {recordingBusy ? 'Stopping...' : 'Stop Recording'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartRecording}
              disabled={controlsDisabled || recordingBusy}
              title="Start 720p lecture recording"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-white/10 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Circle className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
              <span className="hidden md:inline">
                {recordingBusy ? 'Starting...' : 'Record'}
              </span>
            </button>
          ))}

        {typeof onToggleFullscreen === 'function' && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen stage'}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white border border-white/10 transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Right: Leave vs Instructor-only End Lecture */}
      <div className="flex flex-wrap items-center gap-2 ml-auto sm:ml-0">
        <button
          type="button"
          onClick={onLeave}
          disabled={controlsDisabled}
          title="Leave the classroom without ending the session"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-800/90 hover:bg-slate-700 text-slate-100 border border-white/10 transition-colors cursor-pointer disabled:opacity-50"
        >
          <PhoneOff className="w-4 h-4 text-rose-400" />
          <span>Leave Classroom</span>
        </button>

        {isInstructor && (
          <button
            type="button"
            onClick={onEndLectureClick}
            disabled={controlsDisabled}
            title="End this live lecture for all participants"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors shadow-sm shadow-rose-950/50 cursor-pointer disabled:opacity-50"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>{endingLecture ? 'Ending...' : 'End Lecture'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

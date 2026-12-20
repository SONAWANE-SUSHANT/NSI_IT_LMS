import { useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  MonitorUp,
  VideoOff,
  ShieldCheck,
  Pin,
  PinOff,
} from 'lucide-react';

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Renders a participant video/camera tile or prominent screen-share stage tile.
 */
export default function ClassroomParticipantTile({
  participant,
  mode = 'camera', // 'camera' | 'screen'
  compact = false,
  isPinned = false,
  onTogglePin = null,
}) {
  const videoRef = useRef(null);
  const track = mode === 'screen' ? participant.screenTrack : participant.cameraTrack;
  const hasVideo = Boolean(track);
  const isModerator = participant.role === 'INSTRUCTOR' || participant.role === 'ADMIN';
  const isSpeaking = Boolean(participant.isSpeaking && mode === 'camera');

  useEffect(() => {
    const el = videoRef.current;
    if (!track || !el) return undefined;
    if (typeof track.attach === 'function') {
      track.attach(el);
    }
    return () => {
      if (typeof track.detach === 'function') {
        track.detach(el);
      }
    };
  }, [track]);

  return (
    <div
      data-testid={`participant-tile-${participant.identity}-${mode}`}
      className={`group relative rounded-2xl overflow-hidden bg-[#0b1020] border transition-all duration-200 shadow-lg ${
        isSpeaking
          ? 'border-emerald-400/90 ring-2 ring-emerald-400/35 shadow-emerald-950/50'
          : isPinned
          ? 'border-indigo-400/75 ring-2 ring-indigo-500/25'
          : isModerator
          ? 'border-indigo-400/30 hover:border-indigo-400/55'
          : 'border-white/[0.08] hover:border-white/20'
      } ${
        mode === 'screen'
          ? 'w-full h-full min-h-[300px] sm:min-h-[420px] bg-black'
          : compact
          ? 'aspect-video min-h-[122px]'
          : 'aspect-video min-h-[200px]'
      }`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={participant.isLocal || mode === 'screen'}
          className={`w-full h-full ${
            mode === 'screen'
              ? 'object-contain bg-black'
              : `object-cover ${participant.isLocal ? '-scale-x-100' : ''}`
          }`}
        />
      ) : (
        <div
          className={`relative w-full h-full flex flex-col items-center justify-center p-4 select-none overflow-hidden ${
            isModerator
              ? 'bg-[radial-gradient(circle_at_center,_rgba(60,76,184,0.28),_#0b1124_68%)]'
              : 'bg-[radial-gradient(circle_at_center,_rgba(51,65,85,0.38),_#090e1c_70%)]'
          }`}
        >
          {/* Subtle decorative studio ring */}
          <div
            className={`relative rounded-full p-1 ${
              isSpeaking
                ? 'ring-4 ring-emerald-400/40 bg-emerald-500/10'
                : isModerator
                ? 'ring-2 ring-indigo-400/30 bg-indigo-500/10'
                : 'ring-1 ring-white/10 bg-white/[0.03]'
            }`}
          >
            <div
              className={`${
                compact ? 'w-12 h-12 text-sm' : 'w-18 h-18 text-2xl'
              } rounded-full flex items-center justify-center font-extrabold tracking-wide shadow-xl ${
                isModerator
                  ? 'bg-gradient-to-br from-[#5566d6] to-[#2e3a8c] text-white'
                  : 'bg-gradient-to-br from-slate-700 to-slate-800 text-slate-100 border border-white/10'
              }`}
            >
              {getInitials(participant.name)}
            </div>
          </div>

          {!compact && (
            <div className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10px] text-slate-300 font-medium">
              <VideoOff className="w-3 h-3 text-slate-400" />
              <span>Camera off</span>
            </div>
          )}
        </div>
      )}

      {/* Top-left screen share indicator */}
      {mode === 'screen' && (
        <div className="absolute top-3 left-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950/85 backdrop-blur-md border border-indigo-400/40 text-xs font-bold text-indigo-100 shadow-lg">
          <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
          <MonitorUp className="w-3.5 h-3.5 text-indigo-300" />
          <span>{participant.name} is presenting</span>
        </div>
      )}

      {/* Top-right Pin / Speaking controls */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
        {isSpeaking && (
          <span
            title="Speaking"
            className="inline-flex items-end gap-0.5 px-2 py-1 rounded-lg bg-emerald-500/20 backdrop-blur-md border border-emerald-400/40 h-6"
          >
            <span className="w-0.5 h-2 bg-emerald-300 rounded-full animate-pulse" />
            <span className="w-0.5 h-3.5 bg-emerald-300 rounded-full animate-pulse" />
            <span className="w-0.5 h-2.5 bg-emerald-300 rounded-full animate-pulse" />
          </span>
        )}

        {mode === 'camera' && typeof onTogglePin === 'function' && (
          <button
            type="button"
            onClick={() => onTogglePin(participant.identity)}
            title={isPinned ? 'Unpin from stage' : 'Pin to main stage'}
            aria-label={isPinned ? `Unpin ${participant.name}` : `Pin ${participant.name}`}
            className={`p-1.5 rounded-lg backdrop-blur-md border transition-all cursor-pointer ${
              isPinned
                ? 'bg-[#3c4cb8] border-indigo-300/60 text-white opacity-100 shadow-md'
                : 'bg-slate-950/75 border-white/15 text-slate-200 hover:bg-slate-900 hover:text-white opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Bottom identity & mic overlay */}
      <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-slate-950/95 via-slate-950/55 to-transparent flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 px-2 py-1 rounded-lg bg-slate-950/65 backdrop-blur-md border border-white/[0.08]">
          <span className="text-xs font-semibold text-white truncate">
            {participant.name}
            {participant.isLocal ? ' (You)' : ''}
          </span>
          {isModerator && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[#3c4cb8]/90 text-indigo-100 shrink-0">
              <ShieldCheck className="w-2.5 h-2.5" />
              Instructor
            </span>
          )}
        </div>

        <span
          title={participant.isMicrophoneEnabled ? 'Microphone on' : 'Microphone muted'}
          aria-label={participant.isMicrophoneEnabled ? 'Microphone active' : 'Microphone muted'}
          className={`p-1.5 rounded-lg backdrop-blur-md border shrink-0 ${
            participant.isMicrophoneEnabled
              ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-300'
              : 'bg-rose-500/25 border-rose-400/35 text-rose-300'
          }`}
        >
          {participant.isMicrophoneEnabled ? (
            <Mic className="w-3.5 h-3.5" />
          ) : (
            <MicOff className="w-3.5 h-3.5" />
          )}
        </span>
      </div>
    </div>
  );
}

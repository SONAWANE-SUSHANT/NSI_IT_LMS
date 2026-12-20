import { useMemo, useState } from 'react';
import {
  X,
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  ShieldCheck,
  Users,
  Search,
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
 * Collapsible classroom participant roster panel with search and spotlight pinning.
 */
export default function ClassroomParticipantsPanel({
  participants = [],
  pinnedIdentity = null,
  onTogglePin = null,
  onClose,
}) {
  const [query, setQuery] = useState('');

  const { sortedParticipants, instructorCount, micOnCount } = useMemo(() => {
    const term = query.trim().toLowerCase();
    const instructors = participants.filter(
      (p) => p.role === 'INSTRUCTOR' || p.role === 'ADMIN'
    ).length;
    const mics = participants.filter((p) => p.isMicrophoneEnabled).length;

    const filtered = term
      ? participants.filter((p) =>
          String(p.name || '')
            .toLowerCase()
            .includes(term)
        )
      : participants;

    const sorted = [...filtered].sort((a, b) => {
      const aMod = a.role === 'INSTRUCTOR' || a.role === 'ADMIN' ? 1 : 0;
      const bMod = b.role === 'INSTRUCTOR' || b.role === 'ADMIN' ? 1 : 0;
      if (aMod !== bMod) return bMod - aMod;
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      if (a.isSpeaking !== b.isSpeaking) return a.isSpeaking ? -1 : 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    return {
      sortedParticipants: sorted,
      instructorCount: instructors,
      micOnCount: mics,
    };
  }, [participants, query]);

  return (
    <aside
      aria-label="Classroom Participants"
      className="w-full lg:w-80 shrink-0 bg-[#0d1326]/95 backdrop-blur-md border border-white/[0.08] rounded-2xl flex flex-col max-h-[460px] lg:max-h-none shadow-2xl overflow-hidden"
    >
      <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between bg-white/[0.02]">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
          <div className="w-7 h-7 rounded-lg bg-[#3c4cb8]/30 border border-indigo-400/30 flex items-center justify-center">
            <Users className="w-3.5 h-3.5 text-indigo-300" />
          </div>
          <span>Participants ({participants.length})</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close participants panel"
          className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Quick stats + Search */}
      <div className="px-3 pt-3 pb-2 space-y-2.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 text-[10px] font-semibold text-slate-400">
          <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06]">
            {instructorCount} Instructor{instructorCount === 1 ? '' : 's'}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
            {micOnCount} Mic Active
          </span>
        </div>

        {participants.length > 3 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find participant..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950/80 border border-white/10 text-xs text-slate-100 placeholder-slate-500 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/50"
            />
          </div>
        )}
      </div>

      <ul className="p-2.5 space-y-1.5 overflow-y-auto flex-1">
        {sortedParticipants.length === 0 ? (
          <li className="py-8 text-center text-xs text-slate-500">
            No matching participants
          </li>
        ) : (
          sortedParticipants.map((p) => {
            const isModerator = p.role === 'INSTRUCTOR' || p.role === 'ADMIN';
            const isPinned = pinnedIdentity === p.identity;
            return (
              <li
                key={p.identity}
                className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                  p.isSpeaking
                    ? 'bg-emerald-500/10 border-emerald-400/35'
                    : isPinned
                    ? 'bg-indigo-500/15 border-indigo-400/35'
                    : 'bg-slate-950/55 border-white/[0.06] hover:border-white/15'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 ${
                      isModerator
                        ? 'bg-[#3c4cb8] text-white ring-1 ring-indigo-300/40'
                        : 'bg-slate-800 text-slate-200 border border-white/10'
                    }`}
                  >
                    {getInitials(p.name)}
                  </div>

                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-100 truncate">
                      {p.name}
                      {p.isLocal ? ' (You)' : ''}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {isModerator ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-300">
                          <ShieldCheck className="w-3 h-3" />
                          Instructor
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400">Student</span>
                      )}
                      {p.isScreenShareEnabled && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-300">
                          <MonitorUp className="w-3 h-3" />
                          Presenting
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {typeof onTogglePin === 'function' && (
                    <button
                      type="button"
                      onClick={() => onTogglePin(p.identity)}
                      title={isPinned ? 'Unpin from stage' : 'Pin to stage'}
                      className={`p-1 rounded-lg transition-colors cursor-pointer ${
                        isPinned
                          ? 'bg-[#3c4cb8] text-white'
                          : 'text-slate-400 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                    </button>
                  )}

                  <span
                    title={p.isMicrophoneEnabled ? 'Mic unmuted' : 'Mic muted'}
                    className={`p-1 rounded-md ${
                      p.isMicrophoneEnabled
                        ? 'text-emerald-400 bg-emerald-500/10'
                        : 'text-rose-400 bg-rose-500/10'
                    }`}
                  >
                    {p.isMicrophoneEnabled ? (
                      <Mic className="w-3.5 h-3.5" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5" />
                    )}
                  </span>
                  <span
                    title={p.isCameraEnabled ? 'Camera on' : 'Camera off'}
                    className={`p-1 rounded-md ${
                      p.isCameraEnabled
                        ? 'text-emerald-400 bg-emerald-500/10'
                        : 'text-slate-500 bg-white/[0.03]'
                    }`}
                  >
                    {p.isCameraEnabled ? (
                      <Video className="w-3.5 h-3.5" />
                    ) : (
                      <VideoOff className="w-3.5 h-3.5" />
                    )}
                  </span>
                </div>
              </li>
            );
          })
        )}
      </ul>
    </aside>
  );
}

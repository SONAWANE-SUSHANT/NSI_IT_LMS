import { useEffect, useRef } from 'react';
import { Volume2 } from 'lucide-react';

function RemoteAudioTrack({ track }) {
  const audioRef = useRef(null);

  useEffect(() => {
    const el = audioRef.current;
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

  return <audio ref={audioRef} autoPlay playsInline />;
}

/**
 * Renders attached remote participant audio tracks and a browser-autoplay fallback banner.
 */
export default function ClassroomAudioLayer({
  participants = [],
  audioPlaybackBlocked = false,
  onEnableAudio,
}) {
  const remoteAudioTracks = [];

  participants.forEach((p) => {
    if (p.isLocal) return;
    if (p.audioTrack) {
      remoteAudioTracks.push({ key: `${p.identity}-mic`, track: p.audioTrack });
    }
    if (p.screenAudioTrack) {
      remoteAudioTracks.push({ key: `${p.identity}-screen-audio`, track: p.screenAudioTrack });
    }
  });

  return (
    <>
      <div className="sr-only" aria-hidden="true">
        {remoteAudioTracks.map((item) => (
          <RemoteAudioTrack key={item.key} track={item.track} />
        ))}
      </div>

      {audioPlaybackBlocked && (
        <div
          role="alert"
          className="mx-4 sm:mx-6 mt-3 px-4 py-2.5 bg-amber-500/15 border border-amber-400/40 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100"
        >
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Browser autoplay blocked classroom audio. Click to hear other participants.
            </span>
          </div>
          <button
            type="button"
            onClick={onEnableAudio}
            className="px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
          >
            Enable Classroom Audio
          </button>
        </div>
      )}
    </>
  );
}

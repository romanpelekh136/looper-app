import type {
  ChordShape,
  NormalizedTabBar,
  NormalizedTabEvent,
  TabNote,
} from '../../../types/tab';

export interface StringsViewProps {
  bar: NormalizedTabBar;
  activeEventIndex: number;
  playingBeatIndex?: number | null;
  tuning: string[];
  shapes: Record<string, ChordShape>;
  shapeAlternatives?: Record<string, number>;
}

function collectEventTechniqueBadges(ev: NormalizedTabEvent | undefined): string[] {
  if (!ev || ev.isRest) return [];
  const badges = new Set<string>();
  if (ev.tiedFromPrev) badges.add('tied');
  if (ev.tuplet) badges.add(`tuplet ${ev.tuplet}`);

  for (const n of ev.notes) {
    if (n.harmonic) badges.add('harmonic');
    if (n.bend) badges.add(`bend +${n.bend.semitones}st`);
    if (n.vibrato) badges.add('vibrato');
    if (n.slide) badges.add(`slide ${n.slide}`);
    if (n.letRing) badges.add('let ring');
    if (n.palmMute) badges.add('palm mute');
    if (n.accent) badges.add('accent >');
    if (n.hammer) badges.add('hammer-on');
    if (n.pull) badges.add('pull-off');
    if (n.dead) badges.add('muted x');
    if (n.ghost) badges.add('ghost');
  }
  return Array.from(badges);
}

function formatFretValue(note: TabNote): string {
  if (note.dead) return 'x';
  const base = note.harmonic ? `◇${note.f}` : `${note.f}`;
  return note.ghost ? `(${base})` : base;
}

export function StringsView({
  bar,
  activeEventIndex,
  playingBeatIndex = null,
  tuning,
}: StringsViewProps) {
  const ev = bar.events[activeEventIndex] ?? bar.events[0];
  const noteByString = new Map<number, TabNote>();
  if (ev && !ev.isRest) {
    for (const n of ev.notes) {
      noteByString.set(n.s, n);
    }
  }

  const beatsCount = Math.max(1, bar.timeSignature[0]);
  const beatIndices = Array.from({ length: beatsCount }, (_, idx) => idx);
  const activeBeatIndex =
    playingBeatIndex !== null ? playingBeatIndex : ev ? ev.beatIndex : -1;
  const stringCount = tuning.length;
  const stringNumbers = Array.from({ length: stringCount }, (_, idx) => idx + 1);
  const techniques = collectEventTechniqueBadges(ev);

  const fretSummary = ev && !ev.isRest && ev.notes.length > 0
    ? [...ev.notes]
        .sort((a, b) => a.s - b.s)
        .map((n) => `s${n.s}:${formatFretValue(n)}`)
        .join(' ')
    : ev?.isRest
      ? 'Rest'
      : '';

  const strokeLabel = ev?.isRest
    ? 'Rest'
    : ev?.stroke === 'down'
      ? '↓ Down'
      : ev?.stroke === 'up'
        ? '↑ Up'
        : 'Pick';

  return (
    <section className="tab-panel strings-view-panel" aria-label="Strings and beat view">
      <div className="strings-view-header">
        <div className="strings-chord-group">
          <span className="strings-chord-badge mono-num">
            Bar {bar.number}
            {bar.chord ? `: ${bar.chord}` : ''}
          </span>
          <span className="strings-stroke-badge">{strokeLabel}</span>
          <span className="strings-fret-summary mono-num" title={fretSummary || 'Rest'}>
            {fretSummary || 'Rest'}
          </span>
        </div>

        <div className="beat-pills" role="group" aria-label="Beats in bar">
          {beatIndices.map((bIdx) => (
            <span
              key={bIdx}
              className={`beat-pill mono-num ${bIdx === activeBeatIndex ? 'is-active' : ''}`}
            >
              {bIdx + 1}
            </span>
          ))}
        </div>
      </div>

      <div className="strings-rows">
        {stringNumbers.map((sNum) => {
          const openPitch = tuning[stringCount - sNum] ?? '';
          const note = noteByString.get(sNum);
          const isStruck = Boolean(note);
          const thicknessPx = 1 + (sNum - 1) * 0.35;

          return (
            <div
              key={sNum}
              className={`string-row ${isStruck ? 'is-struck' : 'is-idle'}`}
            >
              <span className="string-label mono-num">
                {sNum} ({openPitch})
              </span>
              <div className="string-track">
                <div
                  className="string-wire"
                  style={{ height: `${thicknessPx.toFixed(2)}px` }}
                />
                {note && (
                  <span
                    className={`string-fret-pill mono-num ${
                      note.tie ? 'is-tied' : ''
                    } ${note.harmonic ? 'is-harmonic' : ''}`}
                  >
                    {formatFretValue(note)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="strings-tech-row">
        {techniques.length > 0 ? (
          techniques.map((badge) => (
            <span key={badge} className="tech-pill">
              {badge}
            </span>
          ))
        ) : (
          <span className="tech-pill is-none">Standard pick</span>
        )}
      </div>
    </section>
  );
}

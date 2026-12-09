import {
  DOUBLE_INLAY_FRETS,
  SINGLE_INLAY_FRETS,
  formatOpenStringShort,
  resolveGhostShapeNotes,
} from '../../../lib/tab/fretboard';
import type {
  ChordShape,
  ChordShapeNote,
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
  maxFret?: number;
  capo?: number;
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
  shapes,
  shapeAlternatives,
  maxFret = 15,
  capo = 0,
}: StringsViewProps) {
  const ev = bar.events[activeEventIndex] ?? bar.events[0];
  const noteByString = new Map<number, TabNote>();
  if (ev && !ev.isRest) {
    for (const n of ev.notes) {
      noteByString.set(n.s, n);
    }
  }

  const ghostByString = new Map<number, ChordShapeNote>();
  for (const gn of resolveGhostShapeNotes(ev, shapes, shapeAlternatives)) {
    ghostByString.set(gn.s, gn);
  }

  const beatsCount = Math.max(1, bar.timeSignature[0]);
  const beatIndices = Array.from({ length: beatsCount }, (_, idx) => idx);
  const activeBeatIndex =
    playingBeatIndex !== null ? playingBeatIndex : ev ? ev.beatIndex : -1;
  const stringCount = Math.max(1, tuning.length);
  const stringNumbers = Array.from({ length: stringCount }, (_, idx) => idx + 1);
  const fretCount = Math.max(12, Math.min(24, maxFret));
  const fretNumbers = Array.from({ length: fretCount }, (_, idx) => idx + 1);
  const techniques = collectEventTechniqueBadges(ev);

  const gridTemplateColumns = `48px 30px repeat(${fretCount}, minmax(28px, 1fr))`;

  const fretSummary =
    ev && !ev.isRest && ev.notes.length > 0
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

  const strokeClass = ev?.isRest
    ? ''
    : ev?.stroke === 'down'
      ? 'is-down'
      : ev?.stroke === 'up'
        ? 'is-up'
        : '';

  const renderDot = (
    sNum: number,
    openPitch: string,
    note: TabNote | undefined,
    ghost: ChordShapeNote | undefined,
    fretNum: number,
  ) => {
    if (note && note.f === fretNum) {
      const fretLabel = formatFretValue(note);
      return (
        <span
          className={`fretboard-dot mono-num ${strokeClass} ${
            fretNum === 0 ? 'is-open' : ''
          } ${note.tie ? 'is-tied' : ''} ${note.harmonic ? 'is-harmonic' : ''} ${
            note.dead ? 'is-dead' : ''
          }`}
          title={`String ${sNum} (${openPitch}) | Fret ${fretLabel}`}
        >
          {fretLabel}
        </span>
      );
    }

    if (ghost && ghost.f === fretNum) {
      return (
        <span
          className="fretboard-ghost-dot mono-num"
          title={`Chord anchor: String ${sNum} (${openPitch}) | Fret ${ghost.f}`}
        >
          {ghost.f}
        </span>
      );
    }

    return null;
  };

  return (
    <section className="tab-panel strings-view-panel" aria-label="Guitar fretboard view">
      <div className="strings-view-header">
        <div className="strings-chord-group">
          <span className="strings-chord-badge mono-num">
            Bar {bar.number}
            {bar.chord ? `: ${bar.chord}` : ''}
          </span>
          <span className={`strings-stroke-badge ${strokeClass}`}>{strokeLabel}</span>
          <span className="strings-fret-summary mono-num" title={fretSummary || 'Rest'}>
            {fretSummary || 'Rest'}
          </span>
          {techniques.slice(0, 3).map((badge) => (
            <span key={badge} className="tech-pill">
              {badge}
            </span>
          ))}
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

      <div className="fretboard-scroll">
        <div className="fretboard-neck">
          <div className="fretboard-ruler" style={{ gridTemplateColumns }}>
            <span className="fretboard-ruler-corner mono-num">Str</span>
            <span className="fretboard-ruler-num is-nut mono-num">0</span>
            {fretNumbers.map((fret) => {
              const isMarker =
                SINGLE_INLAY_FRETS.has(fret) || DOUBLE_INLAY_FRETS.has(fret);
              const isCapo = capo > 0 && fret === capo;
              return (
                <span
                  key={fret}
                  className={`fretboard-ruler-num mono-num ${
                    isMarker ? 'is-marker' : ''
                  } ${isCapo ? 'is-capo' : ''}`}
                >
                  {fret}
                </span>
              );
            })}
          </div>

          <div className="fretboard-body">
            <div
              className="fretboard-inlays"
              style={{ gridTemplateColumns }}
              aria-hidden="true"
            >
              <span />
              <span />
              {fretNumbers.map((fret) => {
                const isSingle = SINGLE_INLAY_FRETS.has(fret);
                const isDouble = DOUBLE_INLAY_FRETS.has(fret);
                const isCapo = capo > 0 && fret === capo;
                return (
                  <span key={fret} className="fretboard-inlay-col">
                    {isSingle && <span className="fretboard-inlay-dot is-single" />}
                    {isDouble && (
                      <>
                        <span className="fretboard-inlay-dot is-double-top" />
                        <span className="fretboard-inlay-dot is-double-bottom" />
                      </>
                    )}
                    {isCapo && <span className="fretboard-capo-bar" />}
                  </span>
                );
              })}
            </div>

            {stringNumbers.map((sNum) => {
              const openPitch = tuning[stringCount - sNum] ?? '';
              const note = noteByString.get(sNum);
              const ghost = ghostByString.get(sNum);
              const isStruck = Boolean(note);
              const thicknessPx = 1 + (sNum - 1) * 0.36;

              return (
                <div
                  key={sNum}
                  className={`fretboard-row ${isStruck ? 'is-struck' : 'is-idle'}`}
                  style={{ gridTemplateColumns }}
                >
                  <span
                    className={`fretboard-str-label mono-num ${
                      isStruck ? 'is-struck' : ''
                    }`}
                    title={`String ${sNum} (${openPitch})`}
                  >
                    {formatOpenStringShort(sNum, tuning)}
                  </span>

                  <div className="fretboard-nut-cell">
                    <div
                      className="fretboard-string-wire"
                      style={{ height: `${thicknessPx.toFixed(2)}px` }}
                    />
                    {renderDot(sNum, openPitch, note, ghost, 0)}
                  </div>

                  {fretNumbers.map((fret) => (
                    <div key={fret} className="fretboard-cell">
                      <div
                        className="fretboard-string-wire"
                        style={{ height: `${thicknessPx.toFixed(2)}px` }}
                      />
                      {renderDot(sNum, openPitch, note, ghost, fret)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

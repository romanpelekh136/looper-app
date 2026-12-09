import type { TabProject } from '../../types/tab';

/**
 * Built-in 4-bar practice riff so new users can explore Tab Studio immediately
 * with zero external files.
 */
export const DEMO_TAB_PROJECT: TabProject = {
  schemaVersion: 1,
  id: 'demo-midnight-drive',
  title: 'Midnight Drive (Example Riff)',
  artist: 'Tab Studio Demo',
  track: {
    name: 'Rhythm & Lead Guitar',
    tone: 'crunch',
  },
  tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  capo: 0,
  tempo: 96,
  timeSignature: [4, 4],
  shapes: {
    Em: {
      name: '2-0-0-0',
      notes: [
        { s: 4, f: 2 },
        { s: 3, f: 0 },
        { s: 2, f: 0 },
        { s: 1, f: 0 },
      ],
    },
    G: {
      name: '0-0-3-3',
      notes: [
        { s: 4, f: 0 },
        { s: 3, f: 0 },
        { s: 2, f: 3 },
        { s: 1, f: 3 },
      ],
    },
    D: {
      name: '0-2-3-2',
      notes: [
        { s: 4, f: 0 },
        { s: 3, f: 2 },
        { s: 2, f: 3 },
        { s: 1, f: 2 },
      ],
    },
  },
  bars: [
    {
      number: 1,
      chord: 'Em',
      events: [
        { dur: 4, shape: 'Em', stroke: 'down', accent: true },
        { dur: 8, shape: 'Em', strings: [1, 2], stroke: 'up' },
        { dur: 8, shape: 'Em', strings: [3, 2], stroke: 'down' },
        { dur: 4, shape: 'Em', stroke: 'down', vibrato: true },
        { dur: 8, notes: [{ s: 2, f: 3 }, { s: 1, f: 0 }], stroke: 'up' },
        { dur: 8, notes: [{ s: 1, f: 2, hammer: true }], stroke: 'down' },
      ],
    },
    {
      number: 2,
      chord: 'G',
      events: [
        { dur: 4, dots: 1, shape: 'G', stroke: 'down', letRing: true },
        { dur: 8, shape: 'G', strings: [1, 2], stroke: 'up' },
        {
          dur: 4,
          notes: [{ s: 3, f: 2, bend: { semitones: 0.5, release: true } }],
          stroke: 'down',
        },
        { dur: 8, notes: [{ s: 3, f: 0 }], stroke: 'up' },
        { dur: 8, notes: [{ s: 4, f: 2 }], stroke: 'down' },
      ],
    },
    {
      number: 3,
      chord: 'D',
      events: [
        { dur: 4, shape: 'D', stroke: 'down', accent: true },
        { dur: 8, shape: 'D', strings: [1, 2], stroke: 'up' },
        { dur: 8, shape: 'D', strings: [3, 2], stroke: 'down' },
        { dur: 8, tuplet: 3, notes: [{ s: 1, f: 2 }], stroke: 'down' },
        { dur: 8, tuplet: 3, notes: [{ s: 1, f: 3 }], stroke: 'up' },
        { dur: 8, tuplet: 3, notes: [{ s: 1, f: 2 }], stroke: 'down' },
        { dur: 4, notes: [{ s: 2, f: 3, vibrato: true }], stroke: 'up' },
      ],
    },
    {
      number: 4,
      chord: 'Em',
      events: [
        { dur: 2, shape: 'Em', stroke: 'down', letRing: true, vibrato: true },
        { dur: 8, notes: [{ s: 4, f: 2, palmMute: true }], stroke: 'down' },
        { dur: 8, notes: [{ s: 4, f: 2, palmMute: true }], stroke: 'up' },
        { dur: 4, rest: true },
      ],
    },
  ],
  sections: [{ name: 'Main Riff', fromBar: 1, toBar: 4 }],
  suggestedGroups: [
    {
      name: 'Bars 1-2 (Em -> G + Bend)',
      bars: [1, 2],
      note: 'Watch the half-step bend on string 3 fret 2 in bar 2.',
    },
    {
      name: 'Bars 3-4 (Triplet Turnaround)',
      bars: [3, 4],
      note: 'Keep alternate down/up picking on the bar 3 triplet.',
    },
  ],
  annotations: [
    {
      bars: [1, 2, 3, 4],
      text: 'Click any hit card below to hear it isolated, or open Sound & Mixer to download Studio Fender DI (.sf2).',
      source: 'user',
    },
  ],
  source: {
    kind: 'manual',
    createdAt: '2026-12-09',
  },
};

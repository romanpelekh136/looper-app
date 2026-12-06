import { describe, expect, it } from 'vitest';
import type { TabProject } from '../../../types/tab';
import { validateTabProject } from '../validate';

function makeCureReferenceProject(): TabProject {
  return {
    schemaVersion: 1,
    id: 'the-cure-1015-saturday-night',
    title: '10:15 Saturday Night',
    artist: 'The Cure',
    track: { name: 'Rhythm Guitar', tone: 'crunch' },
    tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    capo: 0,
    tempo: 88,
    timeSignature: [4, 4],
    shapes: {
      F: {
        name: '13-10-10',
        notes: [
          { s: 3, f: 10 },
          { s: 2, f: 10 },
          { s: 1, f: 13 },
        ],
        alternatives: [
          [
            { s: 3, f: 14 },
            { s: 2, f: 13 },
            { s: 1, f: 13 },
          ],
        ],
      },
      Em: {
        name: '12-12-12',
        notes: [
          { s: 3, f: 12 },
          { s: 2, f: 12 },
          { s: 1, f: 12 },
        ],
      },
    },
    bars: [
      {
        number: 53,
        chord: 'F',
        events: [
          { dur: 8, shape: 'F', strings: [3], stroke: 'down' },
          { dur: 4, dots: 1, shape: 'F', strings: [1, 2], stroke: 'up' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [1, 2], tie: true },
          { dur: 8, tuplet: 3, shape: 'F', strings: [3, 2], stroke: 'down' },
          { dur: 4, shape: 'F', strings: [1, 2], stroke: 'up' },
        ],
      },
      {
        number: 54,
        chord: 'Em',
        events: [
          { dur: 4, dots: 1, shape: 'Em', strings: [3, 2, 1], stroke: 'down', vibrato: true },
          { dur: 8, shape: 'Em', strings: [1], stroke: 'up' },
          { dur: 4, dots: 1, shape: 'Em', strings: [3, 2, 1], stroke: 'down', vibrato: true },
          { dur: 8, shape: 'Em', strings: [2], stroke: 'up' },
        ],
      },
      {
        number: 55,
        chord: 'F',
        events: [
          { dur: 2, shape: 'F', strings: [3, 2, 1], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [2], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [1], stroke: 'up' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [3, 2, 1], stroke: 'down' },
        ],
      },
      {
        number: 56,
        chord: 'Em',
        events: [
          { dur: 4, dots: 1, shape: 'Em', strings: [3, 2, 1], stroke: 'down' },
          { dur: 8, shape: 'Em', strings: [3, 2], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [1, 2], stroke: 'up' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [3, 2], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [1, 2], stroke: 'up' },
        ],
      },
      {
        number: 57,
        chord: 'F',
        events: [
          { dur: 2, shape: 'F', strings: [3, 2, 1], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'F', strings: [3, 2], stroke: 'down' },
          { dur: 2, tuplet: 3, shape: 'F', strings: [1, 2], stroke: 'up' },
        ],
      },
      {
        number: 58,
        chord: 'Em',
        events: [
          { dur: 4, shape: 'Em', strings: [3, 2, 1], stroke: 'down' },
          { dur: 4, shape: 'Em', strings: [3, 2], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [1, 2], stroke: 'up' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [3, 2], stroke: 'down' },
          { dur: 4, tuplet: 3, shape: 'Em', strings: [1, 2], stroke: 'up' },
        ],
      },
      {
        number: 59,
        chord: 'F',
        events: [
          { dur: 8, dots: 1, shape: 'F', strings: [3, 2], stroke: 'down' },
          { dur: 8, dots: 1, shape: 'F', strings: [3, 2, 1], stroke: 'down', bend: { semitones: 0.25 } },
          { dur: 8, dots: 1, shape: 'F', strings: [3, 2, 1], stroke: 'down', bend: { semitones: 0.5 } },
          { dur: 8, dots: 1, shape: 'F', strings: [3, 2, 1], stroke: 'down' },
          { dur: 8, shape: 'F', strings: [3], stroke: 'down' },
          { dur: 8, shape: 'F', strings: [3], stroke: 'down' },
        ],
      },
    ],
    sections: [{ name: 'Post-solo', fromBar: 53, toBar: 59 }],
    suggestedGroups: [{ name: '53-54', bars: [53, 54] }],
    annotations: [{ bars: [55], text: 'Triplet' }],
  };
}

function makeValidProject(): TabProject {
  return {
    schemaVersion: 1,
    id: 'demo-track',
    title: 'Demo Track',
    artist: 'Demo Band',
    track: { name: 'Rhythm Guitar', tone: 'crunch' },
    tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
    capo: 0,
    tempo: 100,
    timeSignature: [4, 4],
    shapes: {
      Em: {
        notes: [
          { s: 3, f: 0 },
          { s: 2, f: 0 },
          { s: 1, f: 0 },
        ],
      },
    },
    bars: [
      {
        number: 1,
        chord: 'Em',
        events: [
          { dur: 2, shape: 'Em', stroke: 'down' },
          { dur: 2, notes: [{ s: 1, f: 0 }], stroke: 'up' },
        ],
      },
      {
        number: 2,
        events: [
          { dur: 4, notes: [{ s: 1, f: 0, tie: true }] },
          { dur: 4, rest: true },
          { dur: 2, shape: 'Em', strings: [3, 2], stroke: 'down' },
        ],
      },
    ],
    sections: [{ name: 'Intro', fromBar: 1, toBar: 2 }],
    suggestedGroups: [{ name: '1-2', bars: [1, 2] }],
    annotations: [{ bars: [1], text: 'Keep steady', source: 'user' }],
    review: { uncertain: [{ bar: 2, event: 2, text: 'Check strings' }] },
  };
}

describe('validateTabProject', () => {
  it('validates the full 7-bar Cure 10:15 Saturday Night reference fixture', () => {
    const res = validateTabProject(makeCureReferenceProject(), {
      expectedId: 'the-cure-1015-saturday-night',
    });
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('accepts a valid project with cross-bar ties', () => {
    const project = makeValidProject();
    const res = validateTabProject(project, { expectedId: 'demo-track' });
    expect(res.errors).toEqual([]);
    expect(res.valid).toBe(true);
  });

  it('rejects top-level metadata errors and filename id mismatch', () => {
    const bad = {
      ...makeValidProject(),
      schemaVersion: 2,
      id: 'Invalid_Slug',
      tempo: 400,
      capo: 15,
      tuning: ['E2', 'Z9'],
    };
    const res = validateTabProject(bad, { expectedId: 'demo-track' });
    expect(res.valid).toBe(false);
    expect(res.errors.map((e) => e.path)).toEqual(
      expect.arrayContaining(['schemaVersion', 'id', 'tempo', 'capo', 'tuning']),
    );

    const mismatch = validateTabProject(makeValidProject(), {
      expectedId: 'other-song',
    });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.errors[0].path).toBe('id');
  });

  it('reports exact bar beat and tick sum mismatches', () => {
    const project = makeValidProject();
    project.bars = [
      {
        number: 55,
        events: [
          { dur: 2, shape: 'Em' },
          { dur: 4, tuplet: 3, shape: 'Em' },
          { dur: 4, tuplet: 3, shape: 'Em' },
          { dur: 4, shape: 'Em' },
        ],
      },
    ];
    project.sections = undefined;
    project.suggestedGroups = undefined;
    project.annotations = undefined;
    project.review = undefined;

    const res = validateTabProject(project);
    expect(res.valid).toBe(false);
    expect(res.errors[0].message).toBe(
      'bar 55: duration sum 4.33 beats (4160 ticks), expected 4 beats (3840 ticks)',
    );
  });

  it('rejects non-increasing bars, invalid repeatOf, and both repeatOf + events', () => {
    const project = makeValidProject();
    project.bars = [
      { number: 3, repeatOf: 1 },
      { number: 2, events: [{ dur: 1, shape: 'Em' }] },
      { number: 2, repeatOf: 1, events: [{ dur: 1, shape: 'Em' }] },
    ];
    project.sections = undefined;
    project.suggestedGroups = undefined;
    project.annotations = undefined;
    project.review = undefined;

    const res = validateTabProject(project);
    expect(res.valid).toBe(false);
    const msgs = res.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('repeatOf target 1 must refer to an earlier bar');
    expect(msgs).toContain('must be strictly greater');
    expect(msgs).toContain('duplicate bar number 2');
    expect(msgs).toContain('cannot specify both repeatOf and events');
  });

  it('rejects unknown shape, invalid strings, duplicate strings, and out-of-range frets', () => {
    const project = makeValidProject();
    project.bars = [
      {
        number: 1,
        events: [
          { dur: 2, shape: 'MissingShape' },
          { dur: 4, shape: 'Em', strings: [5] },
          {
            dur: 4,
            notes: [
              { s: 1, f: 28 },
              { s: 1, f: 3 },
            ],
          },
        ],
      },
    ];
    project.sections = undefined;
    project.suggestedGroups = undefined;
    project.annotations = undefined;
    project.review = undefined;

    const res = validateTabProject(project);
    expect(res.valid).toBe(false);
    const msgs = res.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('unknown chord shape "MissingShape"');
    expect(msgs).toContain('string 5 is not defined in shape "Em"');
    expect(msgs).toContain('fret must be an integer 0..24');
    expect(msgs).toContain('duplicate string 1 in event');
  });

  it('rejects ties after rest, with mismatched fret, or across non-contiguous bars', () => {
    const project = makeValidProject();
    project.bars = [
      {
        number: 1,
        events: [
          { dur: 2, notes: [{ s: 1, f: 0 }] },
          { dur: 2, rest: true },
        ],
      },
      {
        number: 2,
        events: [{ dur: 1, notes: [{ s: 1, f: 0, tie: true }] }],
      },
      {
        number: 4,
        events: [{ dur: 1, notes: [{ s: 1, f: 0, tie: true }] }],
      },
    ];
    project.sections = undefined;
    project.suggestedGroups = undefined;
    project.annotations = undefined;
    project.review = undefined;

    const res = validateTabProject(project);
    expect(res.valid).toBe(false);
    const tieErrors = res.errors.filter((e) => e.message.includes('tie on string'));
    expect(tieErrors).toHaveLength(2);
    expect(tieErrors[0].bar).toBe(2);
    expect(tieErrors[1].bar).toBe(4);
  });

  it('rejects broken cross-references in sections, groups, annotations, and review', () => {
    const project = makeValidProject();
    project.sections = [{ name: 'Bad', fromBar: 2, toBar: 1 }];
    project.suggestedGroups = [{ name: 'BadGrp', bars: [99] }];
    project.annotations = [{ bars: [88], text: 'Note' }];
    project.review = { uncertain: [{ bar: 2, event: 99, text: 'Out of range' }] };

    const res = validateTabProject(project);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('validates note harmonic flag and event-level accent and slide shorthands', () => {
    const project = makeValidProject();
    project.bars = [
      {
        number: 1,
        events: [
          {
            dur: 2,
            notes: [{ s: 4, f: 7, harmonic: true }],
            accent: true,
            slide: 'out-down',
            stroke: 'down',
          },
          { dur: 2, rest: true },
        ],
      },
    ];
    project.sections = undefined;
    project.suggestedGroups = undefined;
    project.annotations = undefined;
    project.review = undefined;

    const ok = validateTabProject(project);
    expect(ok.errors).toEqual([]);
    expect(ok.valid).toBe(true);

    const bad = makeValidProject();
    bad.bars = [
      {
        number: 1,
        events: [
          {
            dur: 1,
            notes: [{ s: 4, f: 7, harmonic: 'yes' as unknown as boolean }],
            accent: 'yes' as unknown as boolean,
            slide: 'sideways' as unknown as 'up',
          },
        ],
      },
    ];
    bad.sections = undefined;
    bad.suggestedGroups = undefined;
    bad.annotations = undefined;
    bad.review = undefined;

    const badRes = validateTabProject(bad);
    expect(badRes.valid).toBe(false);
    expect(badRes.errors.map((e) => e.path)).toEqual(
      expect.arrayContaining([
        'bars[0].events[0].accent',
        'bars[0].events[0].slide',
        'bars[0].events[0].notes[0].harmonic',
      ]),
    );
  });

  it('accepts distortion as a valid track.tone', () => {
    const project = makeValidProject();
    project.track.tone = 'distortion';
    const res = validateTabProject(project);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });
});

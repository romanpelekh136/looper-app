import { importer } from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { buildCombinedArrangement, convertAlphaTabScore } from '../gpImport';

describe('Guitar Pro / alphaTab converter & 1-guitar combiner', () => {
  it('maps alphaTab strings and tuning to Tab Studio orientation (1 = high e, tuning low-to-high)', () => {
    const score = importer.ScoreLoader.loadAlphaTex(`
      \\title "String Check"
      \\artist "Test Artist"
      \\tempo 112
      .
      \\track "Lead Guitar"
      0.6.4 0.1.4 5.3{b (0 2)}.4 7.2.4{v} |
    `);

    const parsed = convertAlphaTabScore(score, 'string-check.gp5');
    expect(parsed.title).toBe('String Check');
    expect(parsed.artist).toBe('Test Artist');
    expect(parsed.tempo).toBe(112);
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.tracks[0].tuning).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);

    const events = parsed.trackBars[0][0].events ?? [];
    // alphaTab string 6 (E2) -> Tab Studio s=6; string 1 (E4) -> Tab Studio s=1
    expect(events[0].notes?.[0]).toMatchObject({ s: 6, f: 0 });
    expect(events[1].notes?.[0]).toMatchObject({ s: 1, f: 0 });
    expect(events[2].notes?.[0]).toMatchObject({
      s: 3,
      f: 5,
      bend: { semitones: 1 },
    });
    expect(events[3].notes?.[0]).toMatchObject({
      s: 2,
      f: 7,
      vibrato: true,
    });
  });

  it('pads incomplete bars so every bar sums to exact time signature ticks', () => {
    const score = importer.ScoreLoader.loadAlphaTex(`
      \\tempo 100
      .
      5.1.4 7.1.4 | 5.1.2 5.1.2 |
    `);

    const parsed = convertAlphaTabScore(score);
    const bar1Events = parsed.trackBars[0][0].events ?? [];
    // Two quarter notes + padded half rest = 4/4
    expect(bar1Events.length).toBeGreaterThanOrEqual(3);

    const res = buildCombinedArrangement(parsed, {
      mode: 'single',
      primaryTrackIndex: 0,
      title: 'Tick Pad Test',
      artist: 'Tester',
    });
    expect(res.validation.errors).toEqual([]);
    expect(res.validation.valid).toBe(true);
  });

  it('combines Lead + Rhythm into one guitar, respects bar overrides, sanitizes boundary ties, and deduplicates repeats', () => {
    const score = importer.ScoreLoader.loadAlphaTex(`
      \\title "Charmless Riff"
      \\artist "Blur"
      \\tempo 128
      .
      \\track "Lead Guitar"
      \\section "Intro"
      12.1.1 |
      r.1 |
      \\section "Chorus"
      14.1.2 -.1.2 |
      -.1.2 15.1.2 |
      12.1.1 |
      \\track "Rhythm Guitar"
      3.6.1 |
      5.6.2 5.5.2 |
      7.6.1 |
      7.6.1 |
      3.6.1 |
    `);

    const parsed = convertAlphaTabScore(score);
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.tracks[0].activeBarMask).toEqual([true, false, true, true, true]);
    expect(parsed.tracks[1].activeBarMask).toEqual([true, true, true, true, true]);
    expect(parsed.sections).toEqual([
      { name: 'Intro', startBarIndex: 0, endBarIndex: 1 },
      { name: 'Chorus', startBarIndex: 2, endBarIndex: 4 },
    ]);

    // Auto combine: Lead plays bar 1,3,4,5; Rhythm fills bar 2.
    // Override bar index 2 (Bar 3) to Rhythm: breaks tie entering Bar 4 so tie on Bar 4 must be sanitized!
    const combined = buildCombinedArrangement(parsed, {
      mode: 'combine',
      primaryTrackIndex: 0,
      fillTrackIndex: 1,
      barOverrides: { 2: 'fill' },
    });

    expect(combined.barSources).toEqual(['primary', 'fill', 'fill', 'primary', 'primary']);
    expect(combined.validation.errors).toEqual([]);
    expect(combined.validation.valid).toBe(true);
    expect(combined.project.track.name).toContain('Combined');
    // Bar 5 repeats Bar 1 identically -> compacted to repeatOf: 1
    expect(combined.project.bars[4]).toEqual({ number: 5, repeatOf: 1 });
    // Bar 4 first event had tie=true from Lead Bar 3, which was replaced by Rhythm Bar 3 -> tie sanitized!
    expect(combined.project.bars[3].events?.[0].notes?.[0].tie).toBeUndefined();
    expect(combined.project.sections).toEqual([
      { name: 'Intro', fromBar: 1, toBar: 2 },
      { name: 'Chorus', fromBar: 3, toBar: 5 },
    ]);
  });
});

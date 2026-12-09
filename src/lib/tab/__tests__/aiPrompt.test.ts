import { describe, expect, it } from 'vitest';
import {
  buildAiFixPrompt,
  buildAiTabPrompt,
  prepareTabJsonInput,
  slugifyTabId,
  stripJsonCodeFences,
} from '../aiPrompt';
import { DEMO_TAB_PROJECT } from '../demoTab';
import { validateTabProject } from '../validate';

describe('stripJsonCodeFences', () => {
  it('leaves plain JSON intact and unwraps markdown json fences', () => {
    expect(stripJsonCodeFences('  {"a": 1}  ')).toBe('{"a": 1}');
    expect(stripJsonCodeFences('```json\n{"a": 1}\n```')).toBe('{"a": 1}');
    expect(stripJsonCodeFences('```\n{"a": 1}\n```')).toBe('{"a": 1}');
  });
});

describe('slugifyTabId', () => {
  it('normalizes song titles and filenames into lowercase kebab-case', () => {
    expect(slugifyTabId('The Cure - 10:15 Saturday Night')).toBe(
      'the-cure-10-15-saturday-night',
    );
    expect(slugifyTabId('My_Song.tab.json')).toBe('my-song');
    expect(slugifyTabId('---!!!---')).toBe('untitled-tab');
  });
});

describe('prepareTabJsonInput', () => {
  it('parses fenced JSON, auto-fixes invalid ids, and validates rhythm', () => {
    const fenced = [
      '```json',
      JSON.stringify({
        schemaVersion: 1,
        id: 'Bad Upper ID',
        title: 'Smells Like Riff',
        artist: 'Demo Band',
        track: { name: 'Guitar' },
        tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
        tempo: 110,
        timeSignature: [4, 4],
        bars: [{ number: 1, events: [{ dur: 1, rest: true }] }],
      }),
      '```',
    ].join('\n');

    const res = prepareTabJsonInput(fenced);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.idAutoFixed).toBe(true);
      expect(res.id).toBe('demo-band-smells-like-riff');
      expect(res.validation.valid).toBe(true);
    }
  });

  it('reports syntax errors and rhythm errors cleanly', () => {
    const syntax = prepareTabJsonInput('{ broken');
    expect(syntax.ok).toBe(false);

    const badTicks = prepareTabJsonInput(
      JSON.stringify({
        schemaVersion: 1,
        id: 'bad-ticks',
        title: 'Bad Ticks',
        artist: 'Artist',
        track: { name: 'Guitar' },
        tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
        tempo: 100,
        timeSignature: [4, 4],
        bars: [{ number: 1, events: [{ dur: 4, rest: true }] }],
      }),
    );
    expect(badTicks.ok).toBe(true);
    if (badTicks.ok) {
      expect(badTicks.validation.valid).toBe(false);
      expect(badTicks.validation.errors.length).toBeGreaterThan(0);
      const fixPrompt = buildAiFixPrompt(badTicks.validation.errors);
      expect(fixPrompt).toContain('960 ticks');
      expect(fixPrompt).toContain('bars[0]');
    }
  });
});

describe('buildAiTabPrompt & DEMO_TAB_PROJECT', () => {
  it('builds a prompt with optional metadata and validates built-in demo riff', () => {
    const prompt = buildAiTabPrompt({
      artist: 'Nirvana',
      title: 'Come As You Are',
      trackName: 'Clean Guitar',
      barsHint: '1-8',
    });
    expect(prompt).toContain('Nirvana - Come As You Are');
    expect(prompt).toContain('Clean Guitar');
    expect(prompt).toContain('1-8');
    expect(prompt).toContain('"id": "nirvana-come-as-you-are"');

    const demoValidation = validateTabProject(DEMO_TAB_PROJECT, {
      expectedId: DEMO_TAB_PROJECT.id,
    });
    expect(demoValidation.errors).toEqual([]);
    expect(demoValidation.valid).toBe(true);
  });
});

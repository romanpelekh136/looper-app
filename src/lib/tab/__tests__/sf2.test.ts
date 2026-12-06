import { describe, expect, it } from 'vitest';
import {
  parseSoundFont2,
  resolveTabSoundFontPresets,
  selectZoneForNote,
  selectZonesForNote,
} from '../sf2';

function makeFourCc(text: string): number[] {
  return [
    text.charCodeAt(0),
    text.charCodeAt(1),
    text.charCodeAt(2),
    text.charCodeAt(3),
  ];
}

function makeChunk(id: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length % 2;
  const out = new Uint8Array(8 + payload.length + pad);
  out.set(makeFourCc(id), 0);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function makeListChunk(listType: string, children: Uint8Array[]): Uint8Array {
  const totalLen = 4 + children.reduce((sum, c) => sum + c.length, 0);
  const payload = new Uint8Array(totalLen);
  payload.set(makeFourCc(listType), 0);
  let off = 4;
  for (const child of children) {
    payload.set(child, off);
    off += child.length;
  }
  return makeChunk('LIST', payload);
}

function writeAsciiFixed(dst: Uint8Array, off: number, len: number, text: string): void {
  for (let i = 0; i < Math.min(len - 1, text.length); i++) {
    dst[off + i] = text.charCodeAt(i);
  }
}

interface SyntheticPresetSpec {
  name: string;
  bank: number;
  program: number;
  keyLo: number;
  keyHi: number;
  rootKeyOverride?: number;
  sampleModes?: number;
}

function buildSyntheticSf2(presetsSpec: SyntheticPresetSpec[], bankName = 'Test Guitar Bank'): ArrayBuffer {
  const sampleFrames = 200;
  const pcmBytes = new Uint8Array(sampleFrames * 2);
  const pcmView = new DataView(pcmBytes.buffer);
  for (let i = 0; i < sampleFrames; i++) {
    pcmView.setInt16(i * 2, Math.round(Math.sin(i * 0.2) * 16000), true);
  }

  const presetCount = presetsSpec.length;
  // phdr: presetCount + 1 (EOP)
  const phdr = new Uint8Array((presetCount + 1) * 38);
  const phdrView = new DataView(phdr.buffer);
  // pbag: presetCount + 1 terminal
  const pbag = new Uint8Array((presetCount + 1) * 4);
  const pbagView = new DataView(pbag.buffer);
  // pgen: 1 gen per preset (instrument)
  const pgen = new Uint8Array(presetCount * 4);
  const pgenView = new DataView(pgen.buffer);

  // inst: presetCount + 1 (EOI)
  const inst = new Uint8Array((presetCount + 1) * 22);
  const instView = new DataView(inst.buffer);
  // ibag: presetCount + 1 terminal
  const ibag = new Uint8Array((presetCount + 1) * 4);
  const ibagView = new DataView(ibag.buffer);

  // igen: 4 gens per instrument (keyRange, overridingRootKey, sampleModes, sampleID)
  const igen = new Uint8Array(presetCount * 4 * 4);
  const igenView = new DataView(igen.buffer);

  // shdr: 1 sample + EOS
  const shdr = new Uint8Array(2 * 46);
  const shdrView = new DataView(shdr.buffer);
  writeAsciiFixed(shdr, 0, 20, 'CleanGtr');
  shdrView.setUint32(20, 0, true); // start
  shdrView.setUint32(24, sampleFrames, true); // end
  shdrView.setUint32(28, 20, true); // startloop
  shdrView.setUint32(32, 180, true); // endloop
  shdrView.setUint32(36, 44100, true); // sampleRate
  shdrView.setUint8(40, 60); // originalPitch
  shdrView.setInt8(41, 0); // correction
  shdrView.setUint16(42, 0, true);
  shdrView.setUint16(44, 1, true); // monoSample
  writeAsciiFixed(shdr, 46, 20, 'EOS');

  for (let i = 0; i < presetCount; i++) {
    const spec = presetsSpec[i];
    const pOff = i * 38;
    writeAsciiFixed(phdr, pOff, 20, spec.name);
    phdrView.setUint16(pOff + 20, spec.program, true);
    phdrView.setUint16(pOff + 22, spec.bank, true);
    phdrView.setUint16(pOff + 24, i, true);

    pbagView.setUint16(i * 4, i, true);
    pgenView.setUint16(i * 4, 41, true); // instrument
    pgenView.setUint16(i * 4 + 2, i, true);

    const iOff = i * 22;
    writeAsciiFixed(inst, iOff, 20, spec.name);
    instView.setUint16(iOff + 20, i, true);

    ibagView.setUint16(i * 4, i * 4, true);

    const gBase = i * 16;
    // keyRange (43)
    igenView.setUint16(gBase, 43, true);
    igenView.setUint16(gBase + 2, (spec.keyHi << 8) | spec.keyLo, true);
    // overridingRootKey (58)
    igenView.setUint16(gBase + 4, 58, true);
    igenView.setInt16(gBase + 6, spec.rootKeyOverride ?? 64, true);
    // sampleModes (54)
    igenView.setUint16(gBase + 8, 54, true);
    igenView.setUint16(gBase + 10, spec.sampleModes ?? 1, true);
    // sampleID (53)
    igenView.setUint16(gBase + 12, 53, true);
    igenView.setUint16(gBase + 14, 0, true);
  }

  writeAsciiFixed(phdr, presetCount * 38, 20, 'EOP');
  phdrView.setUint16(presetCount * 38 + 24, presetCount, true);
  pbagView.setUint16(presetCount * 4, presetCount, true);

  writeAsciiFixed(inst, presetCount * 22, 20, 'EOI');
  instView.setUint16(presetCount * 22 + 20, presetCount, true);
  ibagView.setUint16(presetCount * 4, presetCount * 4, true);

  const infoNameBytes = new TextEncoder().encode(`${bankName}\0`);
  const infoList = makeListChunk('INFO', [makeChunk('INAM', infoNameBytes)]);
  const sdtaList = makeListChunk('sdta', [makeChunk('smpl', pcmBytes)]);
  const pdtaList = makeListChunk('pdta', [
    makeChunk('phdr', phdr),
    makeChunk('pbag', pbag),
    makeChunk('pmod', new Uint8Array(10)),
    makeChunk('pgen', pgen),
    makeChunk('inst', inst),
    makeChunk('ibag', ibag),
    makeChunk('imod', new Uint8Array(10)),
    makeChunk('igen', igen),
    makeChunk('shdr', shdr),
  ]);

  const bodyLen = 4 + infoList.length + sdtaList.length + pdtaList.length;
  const out = new Uint8Array(8 + bodyLen);
  out.set(makeFourCc('RIFF'), 0);
  new DataView(out.buffer).setUint32(4, bodyLen, true);
  out.set(makeFourCc('sfbk'), 8);
  let pos = 12;
  for (const chunk of [infoList, sdtaList, pdtaList]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out.buffer;
}

describe('SoundFont2 RIFF parser', () => {
  it('rejects non-SF2 headers clearly', () => {
    const html = new TextEncoder().encode('<!DOCTYPE html><html>not sf2</html>').buffer;
    expect(() => parseSoundFont2(html)).toThrow(/RIFF\/sfbk/);
  });

  it('parses a dedicated guitar SoundFont and applies overridingRootKey and loop points', () => {
    const buf = buildSyntheticSf2([
      {
        name: 'Fender Direct',
        bank: 0,
        program: 0,
        keyLo: 40,
        keyHi: 84,
        rootKeyOverride: 55,
        sampleModes: 1,
      },
    ]);

    const sf = parseSoundFont2(buf);
    expect(sf.name).toBe('Test Guitar Bank');
    expect(sf.samplesPcm.length).toBe(200);
    expect(sf.presets).toHaveLength(1);

    const zone = selectZoneForNote(sf.presets[0], 64, 100);
    expect(zone).not.toBeNull();
    expect(zone?.rootKey).toBe(55);
    expect(zone?.sampleModes).toBe(1);
    expect(zone?.startLoop).toBe(20);
    expect(zone?.endLoop).toBe(180);

    const resolved = resolveTabSoundFontPresets(sf);
    expect(resolved.isGeneralMidi).toBe(false);
    expect(resolved.tones.clean.preDistorted).toBe(false);
    expect(resolved.tones.crunch.preset.name).toBe('Fender Direct');
    expect(resolved.bass).toBeNull();
  });

  it('resolves GM electric guitar, bass, and drum presets cleanly', () => {
    const buf = buildSyntheticSf2(
      [
        { name: 'Clean Guitar', bank: 0, program: 27, keyLo: 40, keyHi: 88 },
        { name: 'Overdriven', bank: 0, program: 29, keyLo: 40, keyHi: 88 },
        { name: 'Distortion', bank: 0, program: 30, keyLo: 40, keyHi: 88 },
        { name: 'Fingered Bass', bank: 0, program: 33, keyLo: 28, keyHi: 67 },
        { name: 'Standard Kit', bank: 128, program: 0, keyLo: 35, keyHi: 81 },
      ],
      'GeneralUser GS Mini',
    );

    const sf = parseSoundFont2(buf);
    const resolved = resolveTabSoundFontPresets(sf);

    expect(resolved.isGeneralMidi).toBe(true);
    expect(resolved.tones.clean.preset.program).toBe(27);
    expect(resolved.tones.clean.preDistorted).toBe(false);
    expect(resolved.tones.crunch.preset.program).toBe(29);
    expect(resolved.tones.crunch.preDistorted).toBe(true);
    expect(resolved.tones.distortion.preset.program).toBe(30);
    expect(resolved.tones.distortion.preDistorted).toBe(true);
    expect(resolved.bass?.program).toBe(33);
    expect(resolved.drums?.bank).toBe(128);
  });

  it('parses filter cutoff, decay/sustain envelope, local overrides, and multi-layer selection', () => {
    const sampleFrames = 240;
    const pcmBytes = new Uint8Array(sampleFrames * 2);
    const pcmView = new DataView(pcmBytes.buffer);
    for (let i = 0; i < sampleFrames; i++) {
      pcmView.setInt16(i * 2, Math.round(Math.sin(i * 0.2) * 14000), true);
    }

    // 1 preset, 1 inst with 1 global zone + 2 local zones referencing 2 different samples
    const phdr = new Uint8Array(2 * 38);
    const phdrView = new DataView(phdr.buffer);
    writeAsciiFixed(phdr, 0, 20, 'LayeredGuitar');
    phdrView.setUint16(20, 0, true);
    phdrView.setUint16(22, 0, true);
    phdrView.setUint16(24, 0, true);
    writeAsciiFixed(phdr, 38, 20, 'EOP');
    phdrView.setUint16(38 + 24, 1, true);

    const pbag = new Uint8Array(2 * 4);
    new DataView(pbag.buffer).setUint16(4, 1, true);
    const pgen = new Uint8Array(4);
    new DataView(pgen.buffer).setUint16(0, 41, true);
    new DataView(pgen.buffer).setUint16(2, 0, true);

    const inst = new Uint8Array(2 * 22);
    const instView = new DataView(inst.buffer);
    writeAsciiFixed(inst, 0, 20, 'LayeredInst');
    instView.setUint16(20, 0, true);
    writeAsciiFixed(inst, 22, 20, 'EOI');
    instView.setUint16(22 + 20, 3, true);

    const ibag = new Uint8Array(4 * 4);
    const ibagView = new DataView(ibag.buffer);
    // Global zone: 2 gens (release=0tc, filterFc=9600 cents)
    ibagView.setUint16(0, 0, true);
    // Local zone 1: 4 gens (keyRange, decay=1200tc, sustain=250cb, sampleID=0)
    ibagView.setUint16(4, 2, true);
    // Local zone 2: 4 gens (keyRange, release=-1200tc override, filterFc=11400 override, sampleID=1)
    ibagView.setUint16(8, 6, true);
    ibagView.setUint16(12, 10, true);

    const igen = new Uint8Array(10 * 4);
    const gv = new DataView(igen.buffer);
    const setGen = (idx: number, op: number, val: number, signed = false) => {
      gv.setUint16(idx * 4, op, true);
      if (signed) gv.setInt16(idx * 4 + 2, val, true);
      else gv.setUint16(idx * 4 + 2, val, true);
    };
    setGen(0, 38, 0, true); // release = 0 -> 1.0s
    setGen(1, 8, 9600, true); // initialFilterFc = 9600 cents

    setGen(2, 43, (72 << 8) | 40); // keyRange 40..72
    setGen(3, 36, 1200, true); // decay = 1200tc -> 2.0s
    setGen(4, 37, 250); // sustain = 250cb -> 10^(-100/20) = 0.01? 10^(-0.4*250/20)=0.01? wait 250*0.4/20=5 -> 1e-5; let's use 50cb -> 0.1
    setGen(4, 37, 50); // sustain = 50cb -> 10^(-1) = 0.1
    setGen(5, 53, 0);

    setGen(6, 43, (72 << 8) | 40);
    setGen(7, 38, -1200, true); // overrides global 0 -> -1200tc = 0.5s (not 0 + (-1200) if additive, here result is same, let's verify filterFc overrides 9600 -> 11400!)
    setGen(8, 8, 11400, true); // overrides global 9600 -> 11400 cents (if additive would clamp at 13500!)
    setGen(9, 53, 1);

    const shdr = new Uint8Array(3 * 46);
    const sv = new DataView(shdr.buffer);
    for (let s = 0; s < 2; s++) {
      const off = s * 46;
      writeAsciiFixed(shdr, off, 20, `S${s}`);
      sv.setUint32(off + 20, 0, true);
      sv.setUint32(off + 24, sampleFrames, true);
      sv.setUint32(off + 36, 44100, true);
      sv.setUint8(off + 40, 60);
      sv.setUint16(off + 44, 1, true);
    }
    writeAsciiFixed(shdr, 2 * 46, 20, 'EOS');

    const infoList = makeListChunk('INFO', [makeChunk('INAM', new TextEncoder().encode('EnvTest\0'))]);
    const sdtaList = makeListChunk('sdta', [makeChunk('smpl', pcmBytes)]);
    const pdtaList = makeListChunk('pdta', [
      makeChunk('phdr', phdr),
      makeChunk('pbag', pbag),
      makeChunk('pmod', new Uint8Array(10)),
      makeChunk('pgen', pgen),
      makeChunk('inst', inst),
      makeChunk('ibag', ibag),
      makeChunk('imod', new Uint8Array(10)),
      makeChunk('igen', igen),
      makeChunk('shdr', shdr),
    ]);
    const bodyLen = 4 + infoList.length + sdtaList.length + pdtaList.length;
    const out = new Uint8Array(8 + bodyLen);
    out.set(makeFourCc('RIFF'), 0);
    new DataView(out.buffer).setUint32(4, bodyLen, true);
    out.set(makeFourCc('sfbk'), 8);
    let pos = 12;
    for (const chunk of [infoList, sdtaList, pdtaList]) {
      out.set(chunk, pos);
      pos += chunk.length;
    }

    const sf = parseSoundFont2(out.buffer);
    const zones = selectZonesForNote(sf.presets[0], 60, 100, 2);
    expect(zones).toHaveLength(2);
    // Zone 0 inherited global filterFc 9600 cents (~2093 Hz) and has decay 2.0s & sustain 0.1
    expect(zones[0].initialFilterFcHz).toBeCloseTo(8.176 * Math.pow(2, 9600 / 1200), 1);
    expect(zones[0].decaySec).toBeCloseTo(2.0, 2);
    expect(zones[0].sustainGain).toBeCloseTo(0.1, 3);
    // Zone 1 overrode global 9600 -> 11400 cents (~5919 Hz) instead of summing 9600+11400
    expect(zones[1].initialFilterFcHz).toBeCloseTo(8.176 * Math.pow(2, 11400 / 1200), 1);
    expect(zones[1].releaseSec).toBeCloseTo(0.5, 2);
  });
});

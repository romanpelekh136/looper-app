import type { GuitarTone } from '../../types/tab';

export interface Sf2SampleHeader {
  index: number;
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number;
  sampleLink: number;
  sampleType: number;
}

export interface Sf2Zone {
  keyLo: number;
  keyHi: number;
  velLo: number;
  velHi: number;
  sampleIndex: number;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  rootKey: number;
  pitchCorrection: number;
  coarseTune: number;
  fineTune: number;
  sampleModes: number;
  sampleType: number;
  attenuationGain: number;
  attackSec: number;
  decaySec: number;
  sustainGain: number;
  releaseSec: number;
  initialFilterFcHz: number;
}

export interface Sf2Preset {
  name: string;
  bank: number;
  program: number;
  zones: Sf2Zone[];
}

export interface ParsedSoundFont {
  name: string;
  samplesPcm: Int16Array;
  sampleHeaders: Sf2SampleHeader[];
  presets: Sf2Preset[];
}

export interface ResolvedTonePreset {
  preset: Sf2Preset;
  preDistorted: boolean;
}

export interface ResolvedTabSoundFontPresets {
  tones: Record<GuitarTone, ResolvedTonePreset>;
  muted: Sf2Preset | null;
  bass: Sf2Preset | null;
  drums: Sf2Preset | null;
  isGeneralMidi: boolean;
}

const GEN_START_ADDRS_OFFSET = 0;
const GEN_END_ADDRS_OFFSET = 1;
const GEN_STARTLOOP_ADDRS_OFFSET = 2;
const GEN_ENDLOOP_ADDRS_OFFSET = 3;
const GEN_START_ADDRS_COARSE_OFFSET = 4;
const GEN_END_ADDRS_COARSE_OFFSET = 12;
const GEN_INITIAL_FILTER_FC = 8;
const GEN_ATTACK_VOL_ENV = 34;
const GEN_DECAY_VOL_ENV = 36;
const GEN_SUSTAIN_VOL_ENV = 37;
const GEN_RELEASE_VOL_ENV = 38;
const GEN_INSTRUMENT = 41;
const GEN_KEY_RANGE = 43;
const GEN_VEL_RANGE = 44;
const GEN_STARTLOOP_ADDRS_COARSE_OFFSET = 45;
const GEN_INITIAL_ATTENUATION = 48;
const GEN_ENDLOOP_ADDRS_COARSE_OFFSET = 50;
const GEN_COARSE_TUNE = 51;
const GEN_FINE_TUNE = 52;
const GEN_SAMPLE_ID = 53;
const GEN_SAMPLE_MODES = 54;
const GEN_OVERRIDING_ROOT_KEY = 58;

function readFourCc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readAsciiZ(bytes: Uint8Array, start: number, len: number): string {
  let end = start;
  const limit = Math.min(bytes.length, start + len);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  let out = '';
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out.trim();
}

function timecentsToSeconds(tc: number, minSec: number, maxSec: number): number {
  if (!Number.isFinite(tc) || tc <= -12000) return minSec;
  const sec = Math.pow(2, tc / 1200);
  return Math.max(minSec, Math.min(maxSec, sec));
}

function centsToHz(cents: number): number {
  const clamped = Math.max(1500, Math.min(13500, Number.isFinite(cents) ? cents : 13500));
  return 8.176 * Math.pow(2, clamped / 1200);
}

function sustainCbToGain(cb: number): number {
  if (!Number.isFinite(cb) || cb <= 0) return 1;
  if (cb >= 960) return 0;
  return Math.pow(10, -(cb * 0.1) / 20);
}

interface RawGenMap {
  keyLo?: number;
  keyHi?: number;
  velLo?: number;
  velHi?: number;
  instrument?: number;
  sampleID?: number;
  sampleModes?: number;
  overridingRootKey?: number;
  coarseTune: number;
  fineTune: number;
  attenuationCb: number;
  attackTc?: number;
  decayTc?: number;
  sustainCb?: number;
  releaseTc?: number;
  initialFilterFc?: number;
  startOff: number;
  endOff: number;
  startLoopOff: number;
  endLoopOff: number;
}

function emptyGenMap(): RawGenMap {
  return {
    coarseTune: 0,
    fineTune: 0,
    attenuationCb: 0,
    startOff: 0,
    endOff: 0,
    startLoopOff: 0,
    endLoopOff: 0,
  };
}

function cloneGenMap(src: RawGenMap): RawGenMap {
  return { ...src };
}

interface ZoneOverrideFlags {
  startOff?: boolean;
  endOff?: boolean;
  startLoopOff?: boolean;
  endLoopOff?: boolean;
}

function applyGenerator(
  map: RawGenMap,
  oper: number,
  u16Val: number,
  i16Val: number,
  resetFlags?: ZoneOverrideFlags,
): void {
  switch (oper) {
    case GEN_START_ADDRS_OFFSET:
      if (resetFlags && !resetFlags.startOff) {
        map.startOff = 0;
        resetFlags.startOff = true;
      }
      map.startOff += i16Val;
      break;
    case GEN_START_ADDRS_COARSE_OFFSET:
      if (resetFlags && !resetFlags.startOff) {
        map.startOff = 0;
        resetFlags.startOff = true;
      }
      map.startOff += i16Val * 32768;
      break;
    case GEN_END_ADDRS_OFFSET:
      if (resetFlags && !resetFlags.endOff) {
        map.endOff = 0;
        resetFlags.endOff = true;
      }
      map.endOff += i16Val;
      break;
    case GEN_END_ADDRS_COARSE_OFFSET:
      if (resetFlags && !resetFlags.endOff) {
        map.endOff = 0;
        resetFlags.endOff = true;
      }
      map.endOff += i16Val * 32768;
      break;
    case GEN_STARTLOOP_ADDRS_OFFSET:
      if (resetFlags && !resetFlags.startLoopOff) {
        map.startLoopOff = 0;
        resetFlags.startLoopOff = true;
      }
      map.startLoopOff += i16Val;
      break;
    case GEN_STARTLOOP_ADDRS_COARSE_OFFSET:
      if (resetFlags && !resetFlags.startLoopOff) {
        map.startLoopOff = 0;
        resetFlags.startLoopOff = true;
      }
      map.startLoopOff += i16Val * 32768;
      break;
    case GEN_ENDLOOP_ADDRS_OFFSET:
      if (resetFlags && !resetFlags.endLoopOff) {
        map.endLoopOff = 0;
        resetFlags.endLoopOff = true;
      }
      map.endLoopOff += i16Val;
      break;
    case GEN_ENDLOOP_ADDRS_COARSE_OFFSET:
      if (resetFlags && !resetFlags.endLoopOff) {
        map.endLoopOff = 0;
        resetFlags.endLoopOff = true;
      }
      map.endLoopOff += i16Val * 32768;
      break;
    case GEN_INITIAL_FILTER_FC:
      map.initialFilterFc = i16Val;
      break;
    case GEN_ATTACK_VOL_ENV:
      map.attackTc = i16Val;
      break;
    case GEN_DECAY_VOL_ENV:
      map.decayTc = i16Val;
      break;
    case GEN_SUSTAIN_VOL_ENV:
      map.sustainCb = i16Val;
      break;
    case GEN_RELEASE_VOL_ENV:
      map.releaseTc = i16Val;
      break;
    case GEN_INSTRUMENT:
      map.instrument = u16Val;
      break;
    case GEN_KEY_RANGE:
      map.keyLo = u16Val & 0xff;
      map.keyHi = (u16Val >> 8) & 0xff;
      break;
    case GEN_VEL_RANGE:
      map.velLo = u16Val & 0xff;
      map.velHi = (u16Val >> 8) & 0xff;
      break;
    case GEN_INITIAL_ATTENUATION:
      map.attenuationCb = i16Val;
      break;
    case GEN_COARSE_TUNE:
      map.coarseTune = i16Val;
      break;
    case GEN_FINE_TUNE:
      map.fineTune = i16Val;
      break;
    case GEN_SAMPLE_ID:
      map.sampleID = u16Val;
      break;
    case GEN_SAMPLE_MODES:
      map.sampleModes = u16Val;
      break;
    case GEN_OVERRIDING_ROOT_KEY:
      map.overridingRootKey = i16Val;
      break;
    default:
      break;
  }
}

function readZoneGenerators(
  view: DataView,
  genOffset: number,
  genSize: number,
  genStartIdx: number,
  genEndIdx: number,
  base?: RawGenMap,
): RawGenMap {
  const map = base ? cloneGenMap(base) : emptyGenMap();
  const resetFlags: ZoneOverrideFlags | undefined = base ? {} : undefined;
  const maxRecords = Math.floor(genSize / 4);
  const clampedEnd = Math.min(maxRecords, genEndIdx);
  for (let g = genStartIdx; g < clampedEnd; g++) {
    const pos = genOffset + g * 4;
    const oper = view.getUint16(pos, true);
    const u16Val = view.getUint16(pos + 2, true);
    const i16Val = view.getInt16(pos + 2, true);
    applyGenerator(map, oper, u16Val, i16Val, resetFlags);
  }
  return map;
}

interface ChunkSlice {
  offset: number;
  size: number;
}

/**
 * Parses a RIFF SoundFont2 (.sf2) ArrayBuffer into normalized presets, zones,
 * sample headers, and raw 16-bit PCM sample data.
 */
export function parseSoundFont2(buffer: ArrayBuffer): ParsedSoundFont {
  if (buffer.byteLength < 12) {
    throw new Error('File is too small to be a valid SoundFont2 (.sf2)');
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  if (readFourCc(view, 0) !== 'RIFF' || readFourCc(view, 8) !== 'sfbk') {
    throw new Error('Invalid SoundFont2 header: expected RIFF/sfbk signature');
  }

  let bankName = 'SoundFont Guitar';
  let smplChunk: ChunkSlice | null = null;
  const pdta: Record<string, ChunkSlice> = {};

  let cursor = 12;
  while (cursor + 8 <= buffer.byteLength) {
    const chunkId = readFourCc(view, cursor);
    const chunkSize = view.getUint32(cursor + 4, true);
    const bodyStart = cursor + 8;
    const bodyEnd = Math.min(buffer.byteLength, bodyStart + chunkSize);

    if (chunkId === 'LIST' && bodyStart + 4 <= bodyEnd) {
      const listType = readFourCc(view, bodyStart);
      let sub = bodyStart + 4;
      while (sub + 8 <= bodyEnd) {
        const subId = readFourCc(view, sub);
        const subSize = view.getUint32(sub + 4, true);
        const subDataStart = sub + 8;
        const subDataEnd = Math.min(bodyEnd, subDataStart + subSize);

        if (listType === 'INFO' && subId === 'INAM') {
          const nm = readAsciiZ(bytes, subDataStart, subDataEnd - subDataStart);
          if (nm) bankName = nm;
        } else if (listType === 'sdta' && subId === 'smpl') {
          smplChunk = { offset: subDataStart, size: subDataEnd - subDataStart };
        } else if (listType === 'pdta') {
          pdta[subId] = { offset: subDataStart, size: subDataEnd - subDataStart };
        }

        sub = subDataStart + subSize + (subSize & 1);
      }
    }

    cursor = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (!smplChunk || !pdta.phdr || !pdta.pbag || !pdta.pgen || !pdta.inst || !pdta.ibag || !pdta.igen || !pdta.shdr) {
    throw new Error('Incomplete SoundFont2 file: missing required sdta or pdta chunks');
  }

  // Extract PCM Int16Array safely
  const sampleCount = Math.floor(smplChunk.size / 2);
  let samplesPcm: Int16Array;
  if (smplChunk.offset % 2 === 0) {
    samplesPcm = new Int16Array(buffer, smplChunk.offset, sampleCount);
  } else {
    const alignedCopy = buffer.slice(smplChunk.offset, smplChunk.offset + sampleCount * 2);
    samplesPcm = new Int16Array(alignedCopy);
  }

  // Parse sample headers (46 bytes each; last record is EOS sentinel)
  const shdrCount = Math.floor(pdta.shdr.size / 46);
  const sampleHeaders: Sf2SampleHeader[] = [];
  for (let i = 0; i < Math.max(0, shdrCount - 1); i++) {
    const pos = pdta.shdr.offset + i * 46;
    sampleHeaders.push({
      index: i,
      name: readAsciiZ(bytes, pos, 20),
      start: view.getUint32(pos + 20, true),
      end: view.getUint32(pos + 24, true),
      startLoop: view.getUint32(pos + 28, true),
      endLoop: view.getUint32(pos + 32, true),
      sampleRate: view.getUint32(pos + 36, true) || 44100,
      originalPitch: view.getUint8(pos + 40),
      pitchCorrection: view.getInt8(pos + 41),
      sampleLink: view.getUint16(pos + 42, true),
      sampleType: view.getUint16(pos + 44, true),
    });
  }

  // Parse instruments -> instrument zones
  const instCount = Math.floor(pdta.inst.size / 22);
  const ibagCount = Math.floor(pdta.ibag.size / 4);
  const instrumentZones: RawGenMap[][] = [];

  for (let i = 0; i < Math.max(0, instCount - 1); i++) {
    const pos = pdta.inst.offset + i * 22;
    const bagStart = view.getUint16(pos + 20, true);
    const bagEnd = view.getUint16(pos + 22, true);
    const clampedEnd = Math.min(ibagCount - 1, bagEnd);

    let globalGen: RawGenMap | undefined;
    const zones: RawGenMap[] = [];

    for (let b = bagStart; b < clampedEnd; b++) {
      const bPos = pdta.ibag.offset + b * 4;
      const gStart = view.getUint16(bPos, true);
      const gEnd = view.getUint16(bPos + 4, true);

      if (b === bagStart) {
        const candidate = readZoneGenerators(
          view,
          pdta.igen.offset,
          pdta.igen.size,
          gStart,
          gEnd,
        );
        if (candidate.sampleID === undefined) {
          globalGen = candidate;
          continue;
        }
        zones.push(candidate);
      } else {
        const z = readZoneGenerators(
          view,
          pdta.igen.offset,
          pdta.igen.size,
          gStart,
          gEnd,
          globalGen,
        );
        if (z.sampleID !== undefined) {
          zones.push(z);
        }
      }
    }

    instrumentZones.push(zones);
  }

  // Parse presets -> combine preset zone + instrument zones into flat Sf2Zones
  const phdrCount = Math.floor(pdta.phdr.size / 38);
  const pbagCount = Math.floor(pdta.pbag.size / 4);
  const presets: Sf2Preset[] = [];

  for (let p = 0; p < Math.max(0, phdrCount - 1); p++) {
    const pos = pdta.phdr.offset + p * 38;
    const name = readAsciiZ(bytes, pos, 20) || `Preset ${p}`;
    const program = view.getUint16(pos + 20, true);
    const bank = view.getUint16(pos + 22, true);
    const bagStart = view.getUint16(pos + 24, true);
    const bagEnd = view.getUint16(pos + 38 + 24, true);
    const clampedEnd = Math.min(pbagCount - 1, bagEnd);

    let globalPGen: RawGenMap | undefined;
    const pZones: RawGenMap[] = [];

    for (let b = bagStart; b < clampedEnd; b++) {
      const bPos = pdta.pbag.offset + b * 4;
      const gStart = view.getUint16(bPos, true);
      const gEnd = view.getUint16(bPos + 4, true);

      if (b === bagStart) {
        const candidate = readZoneGenerators(
          view,
          pdta.pgen.offset,
          pdta.pgen.size,
          gStart,
          gEnd,
        );
        if (candidate.instrument === undefined) {
          globalPGen = candidate;
          continue;
        }
        pZones.push(candidate);
      } else {
        const pz = readZoneGenerators(
          view,
          pdta.pgen.offset,
          pdta.pgen.size,
          gStart,
          gEnd,
          globalPGen,
        );
        if (pz.instrument !== undefined) {
          pZones.push(pz);
        }
      }
    }

    const rawResolvedZones: Sf2Zone[] = [];

    for (const pz of pZones) {
      const instIdx = pz.instrument!;
      const iZones = instrumentZones[instIdx];
      if (!iZones) continue;

      const pKeyLo = pz.keyLo ?? 0;
      const pKeyHi = pz.keyHi ?? 127;
      const pVelLo = pz.velLo ?? 0;
      const pVelHi = pz.velHi ?? 127;

      for (const iz of iZones) {
        const sIdx = iz.sampleID;
        if (sIdx === undefined) continue;
        const shdr = sampleHeaders[sIdx];
        if (!shdr) continue;
        // Skip ROM samples
        if ((shdr.sampleType & 0x8000) !== 0) continue;

        const keyLo = Math.max(pKeyLo, iz.keyLo ?? 0);
        const keyHi = Math.min(pKeyHi, iz.keyHi ?? 127);
        const velLo = Math.max(pVelLo, iz.velLo ?? 0);
        const velHi = Math.min(pVelHi, iz.velHi ?? 127);
        if (keyLo > keyHi || velLo > velHi) continue;

        const start = Math.max(0, shdr.start + iz.startOff + pz.startOff);
        const end = Math.min(samplesPcm.length, shdr.end + iz.endOff + pz.endOff);
        if (end <= start + 8) continue;

        const startLoop = Math.max(start, shdr.startLoop + iz.startLoopOff + pz.startLoopOff);
        const endLoop = Math.min(end, shdr.endLoop + iz.endLoopOff + pz.endLoopOff);

        const rootCandidate =
          iz.overridingRootKey !== undefined && iz.overridingRootKey >= 0 && iz.overridingRootKey <= 127
            ? iz.overridingRootKey
            : shdr.originalPitch <= 127
              ? shdr.originalPitch
              : 60;

        const totalAttenCb = Math.max(0, iz.attenuationCb + pz.attenuationCb);
        // SF2 / FluidSynth perceptual attenuation scaling (0.4 * 0.1 dB = 0.04 dB/cB)
        const attenuationGain = Math.pow(10, -(totalAttenCb * 0.04) / 20);

        const attackTc = (iz.attackTc ?? -8500) + (pz.attackTc ?? 0);
        const decayTc = (iz.decayTc ?? 1900) + (pz.decayTc ?? 0);
        const sustainCb = Math.max(0, (iz.sustainCb ?? 0) + (pz.sustainCb ?? 0));
        const releaseTc = (iz.releaseTc ?? -2100) + (pz.releaseTc ?? 0);
        const filterFcCents = (iz.initialFilterFc ?? 13500) + (pz.initialFilterFc ?? 0);

        rawResolvedZones.push({
          keyLo,
          keyHi,
          velLo,
          velHi,
          sampleIndex: sIdx,
          start,
          end,
          startLoop,
          endLoop,
          sampleRate: shdr.sampleRate,
          rootKey: rootCandidate,
          pitchCorrection: shdr.pitchCorrection,
          coarseTune: iz.coarseTune + pz.coarseTune,
          fineTune: iz.fineTune + pz.fineTune,
          sampleModes: pz.sampleModes ?? iz.sampleModes ?? 0,
          sampleType: shdr.sampleType,
          attenuationGain,
          attackSec: timecentsToSeconds(attackTc, 0.002, 0.4),
          decaySec: timecentsToSeconds(decayTc, 0.08, 6.0),
          sustainGain: sustainCbToGain(sustainCb),
          releaseSec: timecentsToSeconds(releaseTc, 0.04, 3.0),
          initialFilterFcHz: centsToHz(filterFcCents),
        });
      }
    }

    // Deduplicate stereo right-channel zones when a matching mono/left zone exists for mono amp routing
    const filteredZones = rawResolvedZones.filter((z) => {
      if ((z.sampleType & 2) === 0 || (z.sampleType & 1) !== 0) return true;
      const hasCounterpart = rawResolvedZones.some(
        (other) =>
          other !== z &&
          (other.sampleType & 2) === 0 &&
          other.keyLo <= z.keyHi &&
          other.keyHi >= z.keyLo &&
          other.velLo <= z.velHi &&
          other.velHi >= z.velLo,
      );
      return !hasCounterpart;
    });

    if (filteredZones.length > 0) {
      presets.push({
        name,
        bank,
        program,
        zones: filteredZones,
      });
    }
  }

  presets.sort((a, b) => a.bank - b.bank || a.program - b.program);

  return {
    name: bankName,
    samplesPcm,
    sampleHeaders,
    presets,
  };
}

/**
 * Returns up to `maxLayers` distinct non-redundant zones matching a MIDI note and velocity.
 */
export function selectZonesForNote(
  preset: Sf2Preset,
  midiNote: number,
  velocity = 100,
  maxLayers = 2,
): Sf2Zone[] {
  const key = Math.max(0, Math.min(127, Math.round(midiNote)));
  const vel = Math.max(1, Math.min(127, Math.round(velocity)));

  const matched: Sf2Zone[] = [];
  const seenSamples = new Set<number>();

  for (const z of preset.zones) {
    if (key >= z.keyLo && key <= z.keyHi && vel >= z.velLo && vel <= z.velHi) {
      if (!seenSamples.has(z.sampleIndex)) {
        seenSamples.add(z.sampleIndex);
        matched.push(z);
        if (matched.length >= maxLayers) return matched;
      }
    }
  }
  if (matched.length > 0) return matched;

  // Fallback: match key regardless of velocity
  for (const z of preset.zones) {
    if (key >= z.keyLo && key <= z.keyHi) {
      if (!seenSamples.has(z.sampleIndex)) {
        seenSamples.add(z.sampleIndex);
        matched.push(z);
        if (matched.length >= maxLayers) return matched;
      }
    }
  }
  if (matched.length > 0) return matched;

  // Nearest key fallback
  let nearest: Sf2Zone | null = null;
  let bestDist = Infinity;
  for (const z of preset.zones) {
    const dist =
      key < z.keyLo ? z.keyLo - key : key > z.keyHi ? key - z.keyHi : 0;
    if (dist < bestDist) {
      bestDist = dist;
      nearest = z;
    }
  }
  return nearest ? [nearest] : [];
}

/**
 * Finds the best matching zone for a MIDI note and velocity.
 */
export function selectZoneForNote(
  preset: Sf2Preset,
  midiNote: number,
  velocity = 100,
): Sf2Zone | null {
  return selectZonesForNote(preset, midiNote, velocity, 1)[0] ?? null;
}

/**
 * Selects zones with neighbor-key round-robin variation when the same note repeats,
 * returning distinct sample indices while letting the caller pitch back to exact `midiNote`.
 */
export function selectRoundRobinZones(
  preset: Sf2Preset,
  midiNote: number,
  velocity = 100,
  rrStep = 0,
  maxLayers = 2,
): { zones: Sf2Zone[]; borrowedSemitones: number } {
  const nativeZones = selectZonesForNote(preset, midiNote, velocity, maxLayers);
  if (nativeZones.length === 0 || rrStep % 3 === 0) {
    return { zones: nativeZones, borrowedSemitones: 0 };
  }

  const shift = rrStep % 3 === 1 ? -1 : 1;
  const neighborKey = Math.max(0, Math.min(127, Math.round(midiNote) + shift));
  const vel = Math.max(1, Math.min(127, Math.round(velocity)));
  const nativeSampleSet = new Set(nativeZones.map((z) => z.sampleIndex));
  const seenSamples = new Set<number>();
  const neighborZones: Sf2Zone[] = [];

  for (const z of preset.zones) {
    if (
      neighborKey >= z.keyLo &&
      neighborKey <= z.keyHi &&
      vel >= z.velLo &&
      vel <= z.velHi &&
      !nativeSampleSet.has(z.sampleIndex) &&
      !seenSamples.has(z.sampleIndex)
    ) {
      seenSamples.add(z.sampleIndex);
      neighborZones.push(z);
      if (neighborZones.length >= maxLayers) break;
    }
  }

  if (neighborZones.length === 0) {
    for (const z of preset.zones) {
      if (
        neighborKey >= z.keyLo &&
        neighborKey <= z.keyHi &&
        !nativeSampleSet.has(z.sampleIndex) &&
        !seenSamples.has(z.sampleIndex)
      ) {
        seenSamples.add(z.sampleIndex);
        neighborZones.push(z);
        if (neighborZones.length >= maxLayers) break;
      }
    }
  }

  if (neighborZones.length > 0) {
    return { zones: neighborZones, borrowedSemitones: shift };
  }
  return { zones: nativeZones, borrowedSemitones: 0 };
}

function findPreset(
  presets: readonly Sf2Preset[],
  bank: number,
  program: number,
): Sf2Preset | undefined {
  return presets.find((p) => p.bank === bank && p.program === program);
}

/**
 * Resolves Clean / Crunch / Distortion electric guitar presets plus optional GM Bass & Drums.
 * Supports both full GM/GS banks (e.g. GeneralUser GS) and dedicated guitar SoundFonts.
 */
export function resolveTabSoundFontPresets(
  sf: ParsedSoundFont,
): ResolvedTabSoundFontPresets {
  if (sf.presets.length === 0) {
    throw new Error('SoundFont contains no usable playable presets');
  }

  const prog27 = findPreset(sf.presets, 0, 27); // Electric Guitar (clean)
  const prog28 = findPreset(sf.presets, 0, 28); // Electric Guitar (muted)
  const prog29 = findPreset(sf.presets, 0, 29); // Overdriven Guitar
  const prog30 = findPreset(sf.presets, 0, 30); // Distortion Guitar
  const prog26 = findPreset(sf.presets, 0, 26); // Electric Guitar (jazz)
  const prog25 = findPreset(sf.presets, 0, 25); // Acoustic Guitar (steel)

  const hasGmElectricGuitar = Boolean(prog27 || prog29 || prog30);
  const fallbackFirst = sf.presets[0];
  const mutedByName = sf.presets.find((p) => /mute/i.test(p.name)) ?? null;

  if (hasGmElectricGuitar) {
    const cleanPreset = prog27 ?? prog26 ?? prog25 ?? prog28 ?? fallbackFirst;
    const crunchPreset = prog29 ?? prog27 ?? fallbackFirst;
    const distPreset = prog30 ?? prog29 ?? prog27 ?? fallbackFirst;
    const mutedPreset = prog28 ?? mutedByName;

    const bassPreset =
      findPreset(sf.presets, 0, 33) ??
      findPreset(sf.presets, 0, 34) ??
      findPreset(sf.presets, 0, 32) ??
      null;
    const drumPreset =
      findPreset(sf.presets, 128, 0) ??
      sf.presets.find((p) => p.bank === 128) ??
      null;

    return {
      tones: {
        clean: { preset: cleanPreset, preDistorted: false },
        crunch: {
          preset: crunchPreset,
          preDistorted: crunchPreset.program === 29,
        },
        distortion: {
          preset: distPreset,
          preDistorted: distPreset.program === 30 || distPreset.program === 29,
        },
      },
      muted: mutedPreset,
      bass: bassPreset,
      drums: drumPreset,
      isGeneralMidi: true,
    };
  }

  return {
    tones: {
      clean: { preset: fallbackFirst, preDistorted: false },
      crunch: { preset: fallbackFirst, preDistorted: false },
      distortion: { preset: fallbackFirst, preDistorted: false },
    },
    muted: mutedByName,
    bass: null,
    drums: null,
    isGeneralMidi: false,
  };
}

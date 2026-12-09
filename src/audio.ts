/**
 * Glasses PCM handling: RIFF/WAV encoding and the speech/silence detector.
 *
 * The G2 four-mic array is delivered by the Even App as raw PCM:
 *   16 kHz, signed 16-bit little-endian, mono (32,000 bytes per second).
 * Whisper-style endpoints expect a container, so the frames are recorded into
 * an in-memory buffer and wrapped in a standard 44-byte RIFF/WAVE header right
 * before the upload.
 *
 * Everything here is plain data in / data out (no DOM, no timers), so the byte
 * layout and the end-of-speech rule are unit-tested in Node without a device
 * (test/audio.test.ts).
 */

export const SAMPLE_RATE = 16000;
export const CHANNELS = 1;
export const BITS_PER_SAMPLE = 16;
/** 16 kHz * 2 bytes * 1 channel. */
export const PCM_BYTES_PER_SECOND = SAMPLE_RATE * CHANNELS * (BITS_PER_SAMPLE / 8);

/** Duration of a PCM chunk in milliseconds. */
export function pcmDurationMs(byteLength: number): number {
  return (Math.max(0, byteLength) / PCM_BYTES_PER_SECOND) * 1000;
}

/** Number of complete 16-bit samples in a PCM chunk. */
export function pcmSampleCount(byteLength: number): number {
  return Math.max(0, byteLength) >> 1;
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) target[offset + i] = text.charCodeAt(i) & 0xff;
}

function readSample(pcm: Uint8Array, sampleIndex: number): number {
  const i = sampleIndex * 2;
  return ((pcm[i] | (pcm[i + 1] << 8)) << 16) >> 16;
}

/**
 * Wrap raw 16-bit PCM in a canonical 44-byte RIFF/WAVE header.
 *
 * `data` must have an even length; an odd tail is padded with one zero byte so
 * the chunk size stays valid (a strict decoder rejects an odd data chunk).
 */
export function encodeWav(
  pcm: Uint8Array,
  sampleRate: number = SAMPLE_RATE,
  channels: number = CHANNELS,
  bitsPerSample: number = BITS_PER_SAMPLE,
): Uint8Array {
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataLength = pcm.length + (pcm.length % 2);
  const out = new Uint8Array(44 + dataLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, dataLength, true);
  out.set(pcm, 44);
  return out;
}

/** Root-mean-square level of a PCM chunk, in 16-bit sample units (0..32767). */
export function rms(pcm: Uint8Array): number {
  const count = pcmSampleCount(pcm.length);
  if (count === 0) return 0;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const sample = readSample(pcm, i);
    sum += sample * sample;
  }
  return Math.sqrt(sum / count);
}

/** Largest absolute sample in a PCM chunk. */
export function peak(pcm: Uint8Array): number {
  const count = pcmSampleCount(pcm.length);
  let max = 0;
  for (let i = 0; i < count; i += 1) {
    const level = Math.abs(readSample(pcm, i));
    if (level > max) max = level;
  }
  return max;
}

/**
 * Accumulates PCM frames until the detector says the sentence is over.
 * The cap protects memory if the detector ever misses (30 s = 960 KB).
 */
export class WavRecorder {
  private chunks: Uint8Array[] = [];
  private bytes = 0;

  constructor(private readonly maxBytes: number = PCM_BYTES_PER_SECOND * 30) {}

  push(pcm: Uint8Array): void {
    if (pcm.length === 0 || this.bytes >= this.maxBytes) return;
    const room = this.maxBytes - this.bytes;
    const chunk = pcm.length > room ? pcm.subarray(0, room) : pcm;
    this.chunks.push(chunk);
    this.bytes += chunk.length;
  }

  get byteLength(): number {
    return this.bytes;
  }

  get durationMs(): number {
    return pcmDurationMs(this.bytes);
  }

  /** Drop everything (a repeated listen starts from silence, not the last memo). */
  reset(): void {
    this.chunks = [];
    this.bytes = 0;
  }

  /** Build the WAV blob payload and empty the buffer. */
  finish(): Uint8Array {
    const data = new Uint8Array(this.bytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks = [];
    this.bytes = 0;
    return encodeWav(data);
  }
}

/* ------------------------------------------------------------------ */
/* Voice activity: when is the sentence finished?                      */
/* ------------------------------------------------------------------ */

export type VadReason = 'silence' | 'max' | 'no-speech';

export type VadFinish = {
  reason: VadReason;
  /** Total audio seen by the detector. */
  elapsedMs: number;
  /** Time above the speech threshold. */
  speechMs: number;
};

export type VadOptions = {
  /** Quiet time after the last speech that ends the sentence. */
  silenceMs?: number;
  /** Hard stop for a single memo. */
  maxMs?: number;
  /** Give up when nobody says anything at all. */
  noSpeechMs?: number;
  /** Consecutive speech needed before "speaking" starts (one cough is not a memo). */
  minSpeechMs?: number;
  /** Never treat a level below this as speech, whatever the noise floor is. */
  minThreshold?: number;
  /** Above this level is speech even in a noisy room. */
  maxThreshold?: number;
  /** Speech must be this many times louder than the measured noise floor. */
  adaptiveGain?: number;
};

export const VAD_DEFAULTS = {
  silenceMs: 2500,
  maxMs: 30000,
  noSpeechMs: 15000,
  minSpeechMs: 250,
  minThreshold: 350,
  maxThreshold: 6000,
  adaptiveGain: 2.5,
} as const;

/**
 * Level-based voice activity detector + end-of-speech rule.
 *
 * The decision is fed one frame at a time with the frame's RMS level and its
 * real duration, and it counts time from those durations rather than from a
 * wall clock. That makes it deterministic in tests and immune to jittery frame
 * arrival, as long as frames keep coming. A separate watchdog in the caller
 * handles "the mic opened but no frame ever arrives".
 *
 * Adaptive threshold: while nobody is speaking the detector tracks a noise
 * floor (slow EMA) and requires speech to be `adaptiveGain` times louder.
 * A sudden loud noise therefore starts speech, but a steady fan does not:
 * the floor follows it and the threshold rises with it.
 */
export class SilenceVad {
  readonly silenceMs: number;
  readonly maxMs: number;
  readonly noSpeechMs: number;
  readonly minSpeechMs: number;
  readonly minThreshold: number;
  readonly maxThreshold: number;
  readonly adaptiveGain: number;

  private elapsed = 0;
  private speechTotal = 0;
  private speechRun = 0;
  private quietRun = 0;
  private noiseFloor = 120;
  private speaking = false;
  private done = false;

  constructor(options: VadOptions = {}) {
    this.silenceMs = Math.max(0, options.silenceMs ?? VAD_DEFAULTS.silenceMs);
    this.maxMs = Math.max(1, options.maxMs ?? VAD_DEFAULTS.maxMs);
    this.noSpeechMs = Math.max(1, options.noSpeechMs ?? VAD_DEFAULTS.noSpeechMs);
    this.minSpeechMs = Math.max(0, options.minSpeechMs ?? VAD_DEFAULTS.minSpeechMs);
    this.minThreshold = Math.max(1, options.minThreshold ?? VAD_DEFAULTS.minThreshold);
    this.maxThreshold = Math.max(this.minThreshold, options.maxThreshold ?? VAD_DEFAULTS.maxThreshold);
    this.adaptiveGain = Math.max(0, options.adaptiveGain ?? VAD_DEFAULTS.adaptiveGain);
  }

  /** Current speech threshold for the measured noise floor. */
  get threshold(): number {
    const adaptive = this.noiseFloor * this.adaptiveGain;
    return Math.min(this.maxThreshold, Math.max(this.minThreshold, adaptive));
  }

  get elapsedMs(): number {
    return this.elapsed;
  }

  get speechMs(): number {
    return this.speechTotal;
  }

  get hadSpeech(): boolean {
    return this.speechTotal > 0;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  get finished(): boolean {
    return this.done;
  }

  /** Feed one frame. Returns a result exactly once, when the memo is over. */
  push(level: number, durationMs: number): VadFinish | null {
    if (this.done) return null;
    const duration = Math.max(0, durationMs);
    this.elapsed += duration;

    const isSpeech = level >= this.threshold;
    if (isSpeech) {
      this.speechRun += duration;
      this.quietRun = 0;
      if (!this.speaking && this.speechRun >= this.minSpeechMs) {
        // The run that opened the gate counts as speech too.
        this.speaking = true;
        this.speechTotal += this.speechRun;
      } else if (this.speaking) {
        this.speechTotal += duration;
      }
    } else {
      this.speechRun = Math.max(0, this.speechRun - duration);
      if (this.speaking) {
        this.quietRun += duration;
      } else {
        // Only a quiet frame tells us what "quiet" sounds like here.
        this.noiseFloor = Math.min(2500, Math.max(60, this.noiseFloor * 0.92 + level * 0.08));
      }
    }

    if (this.speaking && this.quietRun >= this.silenceMs) return this.finish('silence');
    if (this.elapsed >= this.maxMs) return this.finish(this.hadSpeech ? 'max' : 'no-speech');
    if (!this.speaking && this.elapsed >= this.noSpeechMs) return this.finish('no-speech');
    return null;
  }

  private finish(reason: VadReason): VadFinish {
    this.done = true;
    return { reason, elapsedMs: this.elapsed, speechMs: this.speechTotal };
  }
}

/**
 * Node test for the glasses PCM pipeline (no device needed):
 *   - RIFF/WAVE header layout and sizes
 *   - RMS / peak on known samples
 *   - WavRecorder buffering
 *   - the end-of-speech detector (2.5s quiet, 30s cap, 15s no-speech)
 *
 * Bundled with esbuild, see test/run.sh.
 */

import {
  CHANNELS,
  PCM_BYTES_PER_SECOND,
  SilenceVad,
  SAMPLE_RATE,
  WavRecorder,
  encodeWav,
  pcmDurationMs,
  peak as peakLevel,
  rms,
} from '../src/audio';

let failures = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

/** Constant-amplitude mono PCM. */
function pcmOf(value: number, samples: number): Uint8Array {
  const bytes = new Uint8Array(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const v = value & 0xffff;
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = (v >> 8) & 0xff;
  }
  return bytes;
}

function main(): void {
  console.log('PCM → WAV');

  check('one second is 32,000 bytes', PCM_BYTES_PER_SECOND === 32000);
  check('32,000 bytes is 1000 ms', pcmDurationMs(32000) === 1000, String(pcmDurationMs(32000)));

  /* ---- 1. header of a full second of audio ---- */
  {
    const wav = encodeWav(pcmOf(1000, SAMPLE_RATE));
    check('WAV is header + data', wav.length === 44 + 32000, `len=${wav.length}`);
    check('RIFF magic', ascii(wav, 0, 4) === 'RIFF', ascii(wav, 0, 4));
    check('RIFF size = 36 + data', u32(wav, 4) === 36 + 32000, String(u32(wav, 4)));
    check('WAVE magic', ascii(wav, 8, 4) === 'WAVE');
    check('fmt chunk', ascii(wav, 12, 4) === 'fmt ');
    check('fmt size 16', u32(wav, 16) === 16);
    check('PCM format 1', u16(wav, 20) === 1);
    check('mono', u16(wav, 22) === CHANNELS);
    check('16 kHz', u32(wav, 24) === 16000, String(u32(wav, 24)));
    check('byte rate 32,000', u32(wav, 28) === 32000, String(u32(wav, 28)));
    check('block align 2', u16(wav, 32) === 2);
    check('16-bit', u16(wav, 34) === 16);
    check('data chunk', ascii(wav, 36, 4) === 'data');
    check('data size 32,000', u32(wav, 40) === 32000, String(u32(wav, 40)));
    check('first sample copied', u16(wav, 44) === 1000, String(u16(wav, 44)));
  }

  /* ---- 2. odd byte count is padded so the chunk stays valid ---- */
  {
    const wav = encodeWav(new Uint8Array([1, 2, 3]));
    check('odd data gets one pad byte', wav.length === 44 + 4, `len=${wav.length}`);
    check('padded data size is even', u32(wav, 40) === 4, String(u32(wav, 40)));
    check('riff size follows the pad', u32(wav, 4) === 36 + 4);
    check('pad byte is zero', wav[47] === 0);
  }

  /* ---- 3. levels ---- */
  {
    check('RMS of a constant 1000 is 1000', Math.round(rms(pcmOf(1000, 100))) === 1000, String(rms(pcmOf(1000, 100))));
    check('RMS of silence is 0', rms(pcmOf(0, 100)) === 0);
    const mixed = new Int16Array([1000, -1000, 1000, -1000]);
    const bytes = new Uint8Array(mixed.buffer);
    check('negative samples count (RMS 1000)', Math.round(rms(bytes)) === 1000, String(rms(bytes)));
    check('peak sees the loudest sample', peakLevel(bytes) === 1000);
    check('empty chunk is level 0', rms(new Uint8Array(0)) === 0);
  }

  /* ---- 4. recorder ---- */
  {
    const rec = new WavRecorder();
    rec.push(pcmOf(500, 8000)); // 0.5s
    rec.push(pcmOf(500, 8000)); // 0.5s
    check('recorder accumulates 1s', rec.byteLength === 32000, String(rec.byteLength));
    check('recorder knows its duration', Math.round(rec.durationMs) === 1000, String(rec.durationMs));
    const wav = rec.finish();
    check('finished WAV is 44 + PCM', wav.length === 44 + 32000, String(wav.length));
    check('finish empties the buffer', rec.byteLength === 0);
    check('a fresh finish is an empty WAV', rec.finish().length === 44);
  }

  /* ---- 5. detector: speech, then 2.5s quiet → send ---- */
  {
    const vad = new SilenceVad({ silenceMs: 2500, maxMs: 30000, noSpeechMs: 15000 });
    let done = null as ReturnType<SilenceVad['push']> | null;

    for (let i = 0; i < 5; i += 1) done = vad.push(3000, 100); // 0.5s speech
    check('speech is detected', vad.isSpeaking && vad.hadSpeech);
    check('speech alone does not finish', done === null);

    for (let i = 0; i < 24; i += 1) done = vad.push(50, 100); // 2.4s quiet
    check('2.4s of quiet is not enough', done === null, done ? done.reason : '');

    done = vad.push(50, 100); // 2.5s quiet
    check('2.5s of quiet ends the memo', done?.reason === 'silence', done?.reason);
    check('finish reports the elapsed time', done?.elapsedMs === 3000, String(done?.elapsedMs));
    check('finish reports speech time', (done?.speechMs ?? 0) >= 500, String(done?.speechMs));
    check('further frames are ignored', vad.push(3000, 100) === null);
  }

  /* ---- 6. any speech inside the quiet window restarts it ---- */
  {
    const vad = new SilenceVad({ silenceMs: 1000, maxMs: 30000, noSpeechMs: 15000 });
    vad.push(3000, 100);
    vad.push(3000, 100);
    vad.push(3000, 100);
    let done = null as ReturnType<SilenceVad['push']> | null;
    for (let i = 0; i < 9; i += 1) done = vad.push(50, 100);
    check('900ms quiet still waits', done === null);
    done = vad.push(3000, 100);
    check('a new word cancels the pending end', done === null && vad.isSpeaking);
    for (let i = 0; i < 9; i += 1) done = vad.push(50, 100);
    check('the window counts from the last word', done === null, done?.reason);
    done = vad.push(50, 100);
    check('quiet after the last word ends it', done?.reason === 'silence');
  }

  /* ---- 7. the 30s cap ---- */
  {
    const vad = new SilenceVad({ silenceMs: 2500, maxMs: 30000, noSpeechMs: 15000 });
    let done = null as ReturnType<SilenceVad['push']> | null;
    for (let i = 0; i < 300 && done === null; i += 1) done = vad.push(4000, 100);
    check('non-stop speech is cut at 30s', done?.reason === 'max', done?.reason);
    check('cap lands on 30,000 ms', done?.elapsedMs === 30000, String(done?.elapsedMs));
  }

  /* ---- 8. nobody speaks → close the mic, never send ---- */
  {
    const vad = new SilenceVad({ silenceMs: 2500, maxMs: 30000, noSpeechMs: 15000 });
    let done = null as ReturnType<SilenceVad['push']> | null;
    for (let i = 0; i < 150 && done === null; i += 1) done = vad.push(40, 100);
    check('15s of silence gives up', done?.reason === 'no-speech', done?.reason);
    check('no-speech never claims speech', vad.hadSpeech === false);
  }

  /* ---- 9. a short click is not a memo ---- */
  {
    const vad = new SilenceVad({ silenceMs: 500, maxMs: 30000, noSpeechMs: 15000 });
    let done = vad.push(9000, 100); // 100ms < 250ms gate
    for (let i = 0; i < 149 && done === null; i += 1) done = vad.push(40, 100);
    check('a 100ms click does not open speech', done?.reason === 'no-speech', done?.reason);
  }

  /* ---- 10. steady room noise stays below the adaptive threshold ---- */
  {
    const vad = new SilenceVad();
    for (let i = 0; i < 100; i += 1) vad.push(150, 100);
    check('10s of room noise is not speech', !vad.hadSpeech);
    check('the threshold stays above the noise', vad.threshold >= 350, String(vad.threshold));
  }

  console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main();

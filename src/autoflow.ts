/**
 * Silence auto-send: the hands-free rule behind v0.1.2.
 *
 * Requirement: 말이 끝나고 5초 동안 새 발화가 없으면 자동으로 전송한다.
 *
 * - `noteSpeech()` is called for every recognition result, interim ones
 *   included. Each call pushes the deadline 5s out again, so a pause in the
 *   middle of a sentence does not send half a memo.
 * - `onSilence` fires at most once per `arm()`. The caller re-arms to listen
 *   again, which is what a tap on the glasses or a retry does.
 * - `onIdle` fires when nothing was said at all for `idleMs`, so the mic is not
 *   held open forever on an unattended screen (battery).
 *
 * The timers are injectable and the module has no DOM dependency, so the rule
 * is unit-tested in Node without a device (test/autoflow.test.ts).
 */

export type TimerApi = {
  set: (fn: () => void, ms: number) => number;
  clear: (id: number) => void;
};

export const SILENCE_MS = 5000;
export const IDLE_MS = 30000;

export type SilenceState = 'idle' | 'waiting' | 'speaking';

export type SilenceAutoSendOptions = {
  /** Quiet time after the last speech that counts as "finished". */
  silenceMs?: number;
  /** Give up when no speech arrives at all for this long (0 = never). */
  idleMs?: number;
  onSilence: () => void;
  onIdle?: () => void;
  timers?: TimerApi;
  now?: () => number;
};

const defaultTimers: TimerApi = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
};

export class SilenceAutoSend {
  private readonly silenceMs: number;
  private readonly idleMs: number;
  private readonly timers: TimerApi;
  private readonly now: () => number;

  private timer = 0;
  private stateValue: SilenceState = 'idle';
  private speechSeen = false;
  private lastSpeechAt = 0;

  constructor(private readonly options: SilenceAutoSendOptions) {
    this.silenceMs = Math.max(0, options.silenceMs ?? SILENCE_MS);
    this.idleMs = Math.max(0, options.idleMs ?? IDLE_MS);
    this.timers = options.timers ?? defaultTimers;
    this.now = options.now ?? (() => Date.now());
  }

  /** Start listening: wait for the first word, or give up after `idleMs`. */
  arm(): void {
    this.clearTimer();
    this.speechSeen = false;
    this.lastSpeechAt = 0;
    this.stateValue = 'waiting';
    if (this.idleMs > 0 && this.options.onIdle) {
      this.timer = this.timers.set(() => {
        this.timer = 0;
        this.stateValue = 'idle';
        this.options.onIdle?.();
      }, this.idleMs);
    }
  }

  /** A result arrived (final or interim): restart the 5s quiet window. */
  noteSpeech(at?: number): void {
    if (this.stateValue === 'idle') return;
    this.speechSeen = true;
    this.lastSpeechAt = at ?? this.now();
    this.stateValue = 'speaking';
    this.clearTimer();
    this.timer = this.timers.set(() => {
      this.timer = 0;
      this.stateValue = 'idle';
      this.options.onSilence();
    }, this.silenceMs);
  }

  /** Stop without firing: manual stop, send in progress, screen closed. */
  cancel(): void {
    this.clearTimer();
    this.speechSeen = false;
    this.stateValue = 'idle';
  }

  dispose(): void {
    this.cancel();
  }

  get state(): SilenceState {
    return this.stateValue;
  }

  get hasSpeech(): boolean {
    return this.speechSeen;
  }

  get lastSpokeAt(): number {
    return this.lastSpeechAt;
  }

  get pending(): boolean {
    return this.timer !== 0;
  }

  private clearTimer(): void {
    if (this.timer) this.timers.clear(this.timer);
    this.timer = 0;
  }
}

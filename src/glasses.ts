/**
 * Even G2 glasses layer.
 *
 * Uses @evenrealities/even_hub_sdk (bundled by Vite, no CDN) to draw a single
 * 576x288 text container on the glasses and to keep it updated.
 *
 * `waitForEvenAppBridge()` only resolves inside the Even App WebView, so every
 * call here is guarded by a timeout: in a normal mobile browser the page keeps
 * working as a plain web app.
 *
 * Audio: SDK 0.0.16 delivers the glasses 4-mic array as PCM 16 kHz, signed
 * 16-bit little-endian, mono through `audioEvent`, after
 * `createStartUpPageContainer` succeeded and `audioControl(true, Glasses)` was
 * accepted (permission `g2-microphone`). `probeGlassesMic()` below proves that
 * path on a real device in two seconds; the memo text itself still needs an STT
 * service, which a WebView cannot provide on its own.
 */

import {
  AudioInputSource,
  CreateStartUpPageContainer,
  OsEventTypeList,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type DeviceStatus,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';

export const DISPLAY_WIDTH = 576;
export const DISPLAY_HEIGHT = 288;

/** How long a sent confirmation stays on the glasses before the page shuts itself down. */
export const AUTO_OFF_MS = 5000;

const CONTAINER_ID = 1;
const CONTAINER_NAME = 'main';

export type GlassesSession = {
  bridge: EvenAppBridge;
  model: string | null;
  status: DeviceStatus | null;
};

export type GlassesView = {
  hookReady: boolean;
  status: string;
  /** Optional second short line: what happens next (e.g. 5s silence → send). */
  hint?: string;
  memo: string;
};

export type GlassesAudioFrame = {
  pcm: Uint8Array;
  source: string | null;
};

let session: GlassesSession | null = null;
let pageCreated = false;
let audioOpen = false;
let lastView: GlassesView = { hookReady: false, status: 'Ready', memo: '' };
let autoOffTimer = 0;
let drawing: Promise<boolean> | null = null;

/* ------------------------------------------------------------------ */
/* Glasses events: one subscription, dispatched to the listeners       */
/* ------------------------------------------------------------------ */

let eventUnsub: (() => void) | null = null;
let tapHandler: (() => void) | null = null;
const audioListeners = new Set<(frame: GlassesAudioFrame) => void>();

function ensureEventHandlers(): void {
  const active = session;
  if (!active || eventUnsub) return;
  try {
    eventUnsub = active.bridge.onEvenHubEvent((event) => {
      const audio = event.audioEvent;
      if (audio) {
        const pcm = audio.audioPcm;
        if (pcm && pcm.length > 0) {
          for (const listener of Array.from(audioListeners)) {
            listener({ pcm, source: audio.source ?? null });
          }
        }
        return;
      }

      const sys = event.sysEvent;
      if (!sys) return;
      // Hosts may omit the protobuf zero value for CLICK_EVENT.
      const type = sys.eventType ?? OsEventTypeList.CLICK_EVENT;
      switch (type) {
        case OsEventTypeList.CLICK_EVENT:
          tapHandler?.();
          break;
        case OsEventTypeList.DOUBLE_CLICK_EVENT:
          // Exit mode 1 shows the system confirmation dialog, which the root page needs.
          cancelAutoOff();
          pageCreated = false;
          // Never leave the four-mic array recording behind a closed page.
          audioOpen = false;
          void active.bridge.audioControl(false).catch(() => undefined);
          void active.bridge.shutDownPageContainer(1).catch(() => undefined);
          break;
        case OsEventTypeList.FOREGROUND_ENTER_EVENT:
          // The glasses page may have been torn down; recreate it.
          cancelAutoOff();
          pageCreated = false;
          void renderGlasses(lastView);
          break;
        default:
          break;
      }
    });
  } catch {
    eventUnsub = null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

export function getSession(): GlassesSession | null {
  return session;
}

/* ------------------------------------------------------------------ */
/* Glasses microphone (4-mic PCM, 16 kHz s16le mono)                   */
/* ------------------------------------------------------------------ */

/**
 * Open the glasses microphone. A page container must exist first: the host
 * only starts pushing `audioEvent` PCM while this plugin has a page.
 *
 * Returns false when there is no bridge, no page, or the host refuses
 * (`g2-microphone` permission / another app owns the mic). It is safe to call
 * while already open.
 */
export async function openGlassesAudio(): Promise<boolean> {
  const active = session;
  if (!active) return false;
  if (audioOpen) return true;

  if (!pageCreated) {
    const drew = await renderGlasses(lastView);
    if (!drew) return false;
  }

  try {
    audioOpen = await active.bridge.audioControl(true, AudioInputSource.Glasses);
  } catch {
    audioOpen = false;
  }
  return audioOpen;
}

/** Close the glasses microphone. Always safe; a closed mic stays closed. */
export async function closeGlassesAudio(): Promise<void> {
  const active = session;
  audioOpen = false;
  if (!active) return;
  try {
    await active.bridge.audioControl(false);
  } catch {
    /* closing is best effort */
  }
}

export function isGlassesAudioOpen(): boolean {
  return audioOpen;
}

/**
 * Resolve the Even App bridge, or null when it is not there (plain browser)
 * or does not answer in time.
 */
export async function connectGlasses(timeoutMs = 3500): Promise<GlassesSession | null> {
  if (session) return session;
  const bridge = await withTimeout(waitForEvenAppBridge(), timeoutMs);
  if (!bridge) return null;

  let model: string | null = null;
  let status: DeviceStatus | null = null;
  try {
    const info = await withTimeout(bridge.getDeviceInfo(), 2000);
    if (info) {
      model = info.model ?? null;
      status = info.status ?? null;
    }
  } catch {
    /* device info is optional */
  }

  session = { bridge, model, status };
  pageCreated = false;
  cancelAutoOff();

  try {
    bridge.onDeviceStatusChanged((next) => {
      if (session) session.status = next;
    });
  } catch {
    /* optional */
  }

  ensureEventHandlers();
  return session;
}

/** Subscribe to glasses events: single tap re-draws, double tap exits (QA requires it). */
export function onGlassesTap(handler: () => void): () => void {
  if (!session) return () => {};
  tapHandler = handler;
  ensureEventHandlers();
  return () => {
    if (tapHandler === handler) tapHandler = null;
  };
}

/** Subscribe to glasses microphone PCM frames (only while the mic is open). */
export function onGlassesAudio(listener: (frame: GlassesAudioFrame) => void): () => void {
  if (!session) return () => {};
  audioListeners.add(listener);
  ensureEventHandlers();
  return () => {
    audioListeners.delete(listener);
  };
}

export type MicProbeReason = 'ok' | 'no-bridge' | 'no-page' | 'denied' | 'no-audio' | 'error';

export type MicProbe = {
  ok: boolean;
  frames: number;
  peak: number;
  reason: MicProbeReason;
};

/**
 * Open the glasses mic for a moment and count the PCM frames that come back.
 *
 * This answers the one question a WebView cannot answer by itself: does
 * `audioControl(true, Glasses)` actually work on this device, or is the
 * permission missing? It never sends audio anywhere and it always closes the
 * mic again.
 */
export async function probeGlassesMic(durationMs = 2000): Promise<MicProbe> {
  const active = session;
  if (!active) return { ok: false, frames: 0, peak: 0, reason: 'no-bridge' };
  if (!pageCreated) {
    const drew = await renderGlasses(lastView);
    if (!drew) return { ok: false, frames: 0, peak: 0, reason: 'no-page' };
  }

  let frames = 0;
  let peak = 0;
  // One sample in every ~64 bytes is enough to tell speech from a dead mic.
  const step = 128;
  const off = onGlassesAudio((frame) => {
    frames += 1;
    const pcm = frame.pcm;
    for (let i = 0; i + 1 < pcm.length; i += step) {
      const sample = ((pcm[i] | (pcm[i + 1] << 8)) << 16) >> 16;
      const level = Math.abs(sample);
      if (level > peak) peak = level;
    }
  });

  let opened = false;
  try {
    opened = await openGlassesAudio();
  } catch {
    opened = false;
  }
  if (!opened) {
    off();
    return { ok: false, frames: 0, peak: 0, reason: 'denied' };
  }

  await new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(600, durationMs)));

  await closeGlassesAudio();
  off();

  return {
    ok: frames > 0,
    frames,
    peak,
    reason: frames > 0 ? 'ok' : 'no-audio',
  };
}

function clampLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Build the small ASCII-first payload the glasses show. */
export function buildDisplayContent(view: GlassesView): string {
  const hookLine = view.hookReady ? 'hook: SET' : 'hook: NOT SET';
  const memoLine = clampLine(view.memo, 96);
  const lines = ['SLACK MEMO', hookLine, '', clampLine(view.status, 40)];
  if (view.hint) lines.push(clampLine(view.hint, 44));
  lines.push(memoLine ? `> ${memoLine}` : '> (no memo)');
  return lines.join('\n');
}

/**
 * Draw or update the single text container. Returns false when there is no
 * glasses connection (plain browser).
 *
 * Draws are serialized: the host must never receive two
 * `createStartUpPageContainer` calls at once (opening the mic right after a
 * status update is exactly when that used to happen).
 */
export async function renderGlasses(view: GlassesView): Promise<boolean> {
  lastView = view;
  const active = session;
  if (!active) return false;

  if (drawing) await drawing.catch(() => false);

  const run = drawGlasses(view, active);
  drawing = run;
  try {
    return await run;
  } finally {
    if (drawing === run) drawing = null;
  }
}

async function drawGlasses(view: GlassesView, active: GlassesSession): Promise<boolean> {
  const content = buildDisplayContent(view);

  try {
    if (!pageCreated) {
      const container = new TextContainerProperty({
        xPosition: 0,
        yPosition: 0,
        width: DISPLAY_WIDTH,
        height: DISPLAY_HEIGHT,
        paddingLength: 6,
        containerID: CONTAINER_ID,
        containerName: CONTAINER_NAME,
        isEventCapture: 1,
        content,
      });
      const page = new CreateStartUpPageContainer({
        containerTotalNum: 1,
        textObject: [container],
      });
      const result = await active.bridge.createStartUpPageContainer(page);
      pageCreated = result === 0;
      if (pageCreated) return true;
    }

    const upgrade = new TextContainerUpgrade({
      containerID: CONTAINER_ID,
      containerName: CONTAINER_NAME,
      content,
    });
    const ok = await active.bridge.textContainerUpgrade(upgrade);
    if (!ok) pageCreated = false;
    return ok;
  } catch {
    pageCreated = false;
    return false;
  }
}

/**
 * Cancel a pending auto-off. A new memo, a tap, or a manual shutdown means the
 * screen the timer was armed for is gone.
 */
export function cancelAutoOff(): void {
  if (autoOffTimer) window.clearTimeout(autoOffTimer);
  autoOffTimer = 0;
}

/** True while a 5-second auto-off is counting down. */
export function isAutoOffPending(): boolean {
  return autoOffTimer !== 0;
}

/**
 * Turn the glasses page off after `ms` unless something cancels it first.
 *
 * Exit mode 0 closes immediately and silently, which is what an unattended
 * screen needs; the manual double tap keeps mode 1 (the system asks first).
 * Returns false when there is no live glasses page to close.
 */
export function scheduleAutoOff(ms: number = AUTO_OFF_MS): boolean {
  cancelAutoOff();
  const active = session;
  if (!active || !pageCreated) return false;

  autoOffTimer = window.setTimeout(() => {
    autoOffTimer = 0;
    // The host tears the container down; the next render must create it again.
    pageCreated = false;
    audioOpen = false;
    void active.bridge.audioControl(false).catch(() => undefined);
    void active.bridge.shutDownPageContainer(0).catch(() => undefined);
  }, ms);

  return true;
}

export function updateStatus(status: DeviceStatus | null): void {
  if (session) session.status = status;
}

export function describeDevice(): string {
  const active = session;
  if (!active) return 'G2 미연결';
  const name = active.model === 'g2' ? 'G2' : (active.model ?? 'G2');
  const battery = active.status?.batteryLevel;
  if (typeof battery === 'number') return `${name} ${battery}%`;
  return `${name} 연결됨`;
}

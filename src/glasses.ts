/**
 * Even G2 glasses layer.
 *
 * Uses @evenrealities/even_hub_sdk (bundled by Vite, no CDN) to draw a single
 * 576x288 text container on the glasses and to keep it updated.
 *
 * `waitForEvenAppBridge()` only resolves inside the Even App WebView, so every
 * call here is guarded by a timeout: in a normal mobile browser the page keeps
 * working as a plain web app.
 */

import {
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
  memo: string;
};

let session: GlassesSession | null = null;
let pageCreated = false;
let lastView: GlassesView = { hookReady: false, status: 'Ready', memo: '' };
let autoOffTimer = 0;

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

  return session;
}

/** Subscribe to glasses events: single tap re-draws, double tap exits (QA requires it). */
export function onGlassesTap(handler: () => void): () => void {
  const active = session;
  if (!active) return () => {};
  try {
    return active.bridge.onEvenHubEvent((event) => {
      const sys = event.sysEvent;
      if (!sys) return;
      // Hosts may omit the protobuf zero value for CLICK_EVENT.
      const type = sys.eventType ?? OsEventTypeList.CLICK_EVENT;
      switch (type) {
        case OsEventTypeList.CLICK_EVENT:
          handler();
          break;
        case OsEventTypeList.DOUBLE_CLICK_EVENT:
          // Exit mode 1 shows the system confirmation dialog, which the root page needs.
          cancelAutoOff();
          pageCreated = false;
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
    return () => {};
  }
}

function clampLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Build the small ASCII-first payload the glasses show. */
export function buildDisplayContent(view: GlassesView): string {
  const hookLine = view.hookReady ? 'hook: SET' : 'hook: NOT SET';
  const memoLine = clampLine(view.memo, 96);
  return [
    'SLACK MEMO',
    hookLine,
    '',
    clampLine(view.status, 48),
    memoLine ? `> ${memoLine}` : '> (no memo)',
  ].join('\n');
}

/**
 * Draw or update the single text container. Returns false when there is no
 * glasses connection (plain browser).
 */
export async function renderGlasses(view: GlassesView): Promise<boolean> {
  lastView = view;
  const active = session;
  if (!active) return false;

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

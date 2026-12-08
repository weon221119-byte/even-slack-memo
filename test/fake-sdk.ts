/**
 * Minimal stand-in for @evenrealities/even_hub_sdk used by the auto-off test.
 * Records the calls the app makes so a plain Node run can assert on them.
 */

export class TextContainerProperty {
  constructor(public props: Record<string, unknown>) {}
}

export class TextContainerUpgrade {
  constructor(public props: Record<string, unknown>) {}
}

export class CreateStartUpPageContainer {
  constructor(public props: Record<string, unknown>) {}
}

export const OsEventTypeList = {
  CLICK_EVENT: 1,
  DOUBLE_CLICK_EVENT: 2,
  FOREGROUND_ENTER_EVENT: 3,
} as const;

export const AudioInputSource = {
  Glasses: 'glasses',
  Phone: 'phone',
} as const;

export const calls = {
  create: 0,
  upgrade: 0,
  shutDown: [] as number[],
  audio: [] as boolean[],
};

export function resetCalls(): void {
  calls.create = 0;
  calls.upgrade = 0;
  calls.shutDown = [];
  calls.audio = [];
}

let eventHandler: ((event: { sysEvent?: { eventType?: number } }) => void) | null = null;

export function fireGlassesEvent(type: number): void {
  eventHandler?.({ sysEvent: { eventType: type } });
}

const fakeBridge = {
  getDeviceInfo: async () => ({ model: 'g2', status: { batteryLevel: 88 } }),
  onDeviceStatusChanged: () => undefined,
  onEvenHubEvent: (cb: (event: { sysEvent?: { eventType?: number } }) => void) => {
    eventHandler = cb;
    return () => {
      eventHandler = null;
    };
  },
  createStartUpPageContainer: async () => {
    calls.create += 1;
    return 0;
  },
  textContainerUpgrade: async () => {
    calls.upgrade += 1;
    return true;
  },
  shutDownPageContainer: async (mode?: number) => {
    calls.shutDown.push(mode ?? 0);
    return true;
  },
  audioControl: async (open: boolean) => {
    calls.audio.push(open);
    return true;
  },
  setLocalStorage: async () => true,
};

export async function waitForEvenAppBridge(): Promise<typeof fakeBridge> {
  return fakeBridge;
}

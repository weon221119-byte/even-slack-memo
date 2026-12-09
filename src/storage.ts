/**
 * Local persistence.
 *
 * SECURITY: the Slack Incoming Webhook URL lives ONLY in this browser's
 * localStorage. It is never committed to the repository (which is public),
 * never sent anywhere except to Slack itself.
 */

import { isSttProvider, type SttProvider } from './stt';

const KEY_WEBHOOK = 'slack_webhook_url';
const KEY_HISTORY = 'slack_memo_history';
const KEY_STT_PROVIDER = 'stt_provider';
const KEY_STT_KEY = 'stt_api_key';

export type HistoryItem = {
  text: string;
  at: number;
};

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage disabled (private mode / WebView sandbox) */
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function getWebhook(): string {
  return (safeGet(KEY_WEBHOOK) ?? '').trim();
}

export function setWebhook(url: string): void {
  safeSet(KEY_WEBHOOK, url.trim());
}

export function clearWebhook(): void {
  safeRemove(KEY_WEBHOOK);
}

export function getHistory(): HistoryItem[] {
  const raw = safeGet(KEY_HISTORY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is HistoryItem =>
          !!item && typeof item.text === 'string' && typeof item.at === 'number',
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

export function pushHistory(text: string): HistoryItem[] {
  const item: HistoryItem = { text, at: Date.now() };
  const next = [item, ...getHistory()].slice(0, 20);
  safeSet(KEY_HISTORY, JSON.stringify(next));
  return next;
}

export function clearHistory(): void {
  safeRemove(KEY_HISTORY);
}

/* ---------------- STT settings ---------------- */

/** Default is Groq: free tier, fast, and enough for short memos. */
export function getSttProvider(): SttProvider {
  const raw = (safeGet(KEY_STT_PROVIDER) ?? '').trim();
  return isSttProvider(raw) ? raw : 'groq';
}

export function setSttProvider(value: SttProvider): void {
  safeSet(KEY_STT_PROVIDER, value);
}

/** The user's own STT API key. Local-only, same rule as the webhook. */
export function getSttKey(): string {
  return (safeGet(KEY_STT_KEY) ?? '').trim();
}

export function setSttKey(key: string): void {
  safeSet(KEY_STT_KEY, key.trim());
}

export function clearSttKey(): void {
  safeRemove(KEY_STT_KEY);
}

/** Mask a webhook for UI display: never show the secret part in full. */
export function maskWebhook(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.hostname !== 'hooks.slack.com') return '설정됨';
    const parts = u.pathname.split('/').filter(Boolean); // services/T/B/secret
    const tail = parts.length ? parts[parts.length - 1] : '';
    const masked = tail.length > 4 ? `${tail.slice(0, 2)}••••${tail.slice(-2)}` : '••••';
    return `hooks.slack.com/…/${masked}`;
  } catch {
    return '설정됨';
  }
}

/**
 * Slack Incoming Webhook sender.
 *
 * CORS NOTE
 * Slack Incoming Webhooks do not answer the `application/json` preflight, so a
 * normal cross-origin POST fails. Sending with `mode: 'no-cors'` and a safelisted
 * `text/plain;charset=UTF-8` content type turns it into a simple request the
 * browser lets through. The price is an opaque response: the browser cannot read
 * Slack's "ok", so a resolved fetch means "delivered to Slack's endpoint", not a
 * confirmed post.
 */

export const MEMO_PREFIX = '[Even G2 메모]';

export function isValidWebhook(url: string): boolean {
  const value = url.trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'hooks.slack.com' &&
      parsed.pathname.startsWith('/services/')
    );
  } catch {
    return false;
  }
}

export async function sendToSlack(webhookUrl: string, memo: string, timeoutMs = 12000): Promise<void> {
  const body = JSON.stringify({ text: `${MEMO_PREFIX}\n${memo}` });
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(webhookUrl.trim(), {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

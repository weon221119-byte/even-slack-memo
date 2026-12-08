import './style.css';
import {
  AUTO_OFF_MS,
  cancelAutoOff,
  connectGlasses,
  describeDevice,
  getSession,
  onGlassesTap,
  renderGlasses,
  scheduleAutoOff,
  type GlassesView,
} from './glasses';
import { isValidWebhook, MEMO_PREFIX, sendToSlack } from './slack';
import { createSpeech, describeSpeechError, speechSupported } from './speech';
import {
  clearHistory,
  clearWebhook,
  getHistory,
  getWebhook,
  maskWebhook,
  pushHistory,
  setWebhook,
  type HistoryItem,
} from './storage';

const MAX_MEMO = 3800; // Slack limits a message to ~4000 chars; keep margin for the prefix.

const el = {
  pillG2: document.getElementById('pill-g2') as HTMLSpanElement,
  pillG2Text: document.getElementById('pill-g2-text') as HTMLSpanElement,
  pillSlack: document.getElementById('pill-slack') as HTMLSpanElement,
  pillSlackText: document.getElementById('pill-slack-text') as HTMLSpanElement,
  panel: document.getElementById('webhook-panel') as HTMLDetailsElement,
  webhookInput: document.getElementById('webhook-input') as HTMLInputElement,
  webhookSave: document.getElementById('webhook-save') as HTMLButtonElement,
  webhookClear: document.getElementById('webhook-clear') as HTMLButtonElement,
  webhookSummary: document.getElementById('webhook-summary') as HTMLSpanElement,
  memo: document.getElementById('memo') as HTMLTextAreaElement,
  memoCount: document.getElementById('memo-count') as HTMLSpanElement,
  mic: document.getElementById('mic') as HTMLButtonElement,
  micLabel: document.getElementById('mic-label') as HTMLSpanElement,
  micStatus: document.getElementById('mic-status') as HTMLParagraphElement,
  send: document.getElementById('send') as HTMLButtonElement,
  statusLine: document.getElementById('status-line') as HTMLParagraphElement,
  history: document.getElementById('history') as HTMLUListElement,
  historyClear: document.getElementById('history-clear') as HTMLButtonElement,
};

let webhook = getWebhook();
let glassesReady = false;
let glassesStatus = 'Ready';
// True while the glasses show a sent confirmation that should turn itself off.
let autoOffArmed = false;
let sending = false;
let listening = false;
let micBaseText = '';
let micFinalText = '';
let toastTimer = 0;

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */

function showToast(message: string, isError = false): void {
  let node = document.getElementById('app-toast');
  if (!node) {
    node = document.createElement('div');
    node.id = 'app-toast';
    node.className = 'toast';
    document.body.appendChild(node);
  }
  node.textContent = message;
  node.classList.toggle('is-error', isError);
  node.classList.add('is-show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node?.classList.remove('is-show'), 2600);
}

function setStatusLine(message: string, kind: 'ok' | 'error' | 'idle' = 'idle'): void {
  el.statusLine.textContent = message;
  el.statusLine.classList.toggle('is-ok', kind === 'ok');
  el.statusLine.classList.toggle('is-error', kind === 'error');
}

function nowLabel(): string {
  return new Date().toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function refreshG2Pill(): void {
  const on = glassesReady;
  el.pillG2.classList.toggle('pill--on', on);
  el.pillG2.classList.toggle('pill--off', !on);
  el.pillG2Text.textContent = on ? describeDevice() : 'G2 대기';
}

function refreshSlackPill(): void {
  const on = isValidWebhook(webhook);
  el.pillSlack.classList.toggle('pill--on', on);
  el.pillSlack.classList.toggle('pill--off', !on);
  el.pillSlackText.textContent = on ? '웹훅 연결됨' : '웹훅 미설정';
  el.webhookSummary.textContent = on ? maskWebhook(webhook) : '설정 필요';
  el.webhookSummary.classList.toggle('is-ok', on);
}

function currentView(status: string, memoOverride?: string): GlassesView {
  return {
    hookReady: isValidWebhook(webhook),
    status,
    memo: memoOverride ?? el.memo.value,
  };
}

async function pushToGlasses(status: string, memoOverride?: string): Promise<void> {
  if (!glassesReady) return;
  const ok = await renderGlasses(currentView(status, memoOverride));
  if (!ok) {
    glassesReady = false;
    refreshG2Pill();
  }
}

/**
 * Arm the glasses auto-off for the confirmation now on screen. Any new memo or
 * tap clears it first, so the screen only ever closes 5s after it was sent.
 */
function armAutoOff(): void {
  if (!glassesReady) {
    autoOffArmed = false;
    cancelAutoOff();
    return;
  }
  autoOffArmed = scheduleAutoOff(AUTO_OFF_MS);
}

function refreshCounter(): void {
  const len = el.memo.value.length;
  el.memoCount.textContent = `${len}자`;
  el.memoCount.style.color = len > MAX_MEMO ? 'var(--danger)' : '';
}

function renderHistory(items: HistoryItem[] = getHistory()): void {
  el.history.textContent = '';
  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'h-empty';
    li.textContent = '아직 보낸 메모가 없습니다.';
    el.history.appendChild(li);
    return;
  }
  for (const item of items) {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.className = 'h-text';
    text.textContent = item.text.replace(/\s+/g, ' ').trim();
    const time = document.createElement('span');
    time.className = 'h-time';
    time.textContent = new Date(item.at).toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    li.append(text, time);
    li.title = '눌러서 입력창에 다시 넣기';
    li.style.cursor = 'pointer';
    li.addEventListener('click', () => {
      el.memo.value = item.text;
      refreshCounter();
      el.memo.focus();
    });
    el.history.appendChild(li);
  }
}

/* ------------------------------------------------------------------ */
/* Webhook settings                                                    */
/* ------------------------------------------------------------------ */

el.webhookInput.value = webhook;

el.webhookSave.addEventListener('click', () => {
  const value = el.webhookInput.value.trim();
  if (!isValidWebhook(value)) {
    showToast('https://hooks.slack.com/services/… 형식만 저장됩니다.', true);
    el.webhookInput.focus();
    return;
  }
  webhook = value;
  setWebhook(webhook);
  el.webhookInput.value = webhook;
  refreshSlackPill();
  el.panel.open = false;
  setStatusLine('웹훅을 이 기기에 저장했습니다.', 'ok');
  showToast('웹훅 저장 완료');
  void pushToGlasses(glassesStatus);

  // Best effort: mirror into the Even App local store so it survives a WebView reset.
  const session = getSession();
  if (session) {
    void session.bridge.setLocalStorage('slack_webhook_url', webhook).catch(() => undefined);
  }
});

el.webhookClear.addEventListener('click', () => {
  webhook = '';
  clearWebhook();
  el.webhookInput.value = '';
  refreshSlackPill();
  setStatusLine('웹훅을 삭제했습니다.');
  showToast('웹훅 삭제됨');
  void pushToGlasses(glassesStatus);
});

/* ------------------------------------------------------------------ */
/* Memo input + speech                                                 */
/* ------------------------------------------------------------------ */

el.memo.addEventListener('input', refreshCounter);

const speech = createSpeech();

function stopMic(): void {
  if (!listening) return;
  listening = false;
  el.mic.setAttribute('aria-pressed', 'false');
  el.micLabel.textContent = '음성 입력 (마이크)';
  speech.stop();
}

el.mic.addEventListener('click', () => {
  if (listening) {
    stopMic();
    el.micStatus.classList.add('hint--hidden');
    return;
  }

  if (!speechSupported()) {
    el.micStatus.textContent =
      '이 화면에서는 음성 인식(SpeechRecognition)이 지원되지 않습니다. iOS 키보드의 마이크 받아쓰기를 사용하세요.';
    el.micStatus.classList.remove('hint--hidden');
    return;
  }

  listening = true;
  micBaseText = el.memo.value.trim();
  micFinalText = '';
  el.mic.setAttribute('aria-pressed', 'true');
  el.micLabel.textContent = '듣는 중… (눌러서 중지)';
  el.micStatus.textContent = '한국어로 말하세요. 말한 내용이 입력창에 붙습니다.';
  el.micStatus.classList.remove('hint--hidden');

  speech.start(
    (text, isFinal) => {
      if (isFinal) micFinalText = `${micFinalText} ${text}`.trim();
      const interim = isFinal ? '' : text;
      const joined = [micBaseText, micFinalText, interim].filter(Boolean).join(' ');
      el.memo.value = joined;
      refreshCounter();
    },
    () => {
      if (listening) {
        listening = false;
        el.mic.setAttribute('aria-pressed', 'false');
        el.micLabel.textContent = '음성 입력 (마이크)';
      }
    },
  );

  window.setTimeout(() => {
    if (listening && el.micStatus.textContent?.startsWith('한국어로')) {
      el.micStatus.textContent = describeSpeechError('unknown');
    }
  }, 6000);
});

/* ------------------------------------------------------------------ */
/* Send                                                                */
/* ------------------------------------------------------------------ */

async function sendMemo(): Promise<void> {
  if (sending) return;
  const memo = el.memo.value.trim();

  if (!memo) {
    showToast('보낼 메모를 입력하세요.', true);
    el.memo.focus();
    return;
  }
  if (memo.length > MAX_MEMO) {
    showToast(`메모가 너무 깁니다. ${MAX_MEMO}자 이하로 줄여 주세요.`, true);
    return;
  }
  if (!isValidWebhook(webhook)) {
    el.panel.open = true;
    refreshSlackPill();
    setStatusLine('Slack 웹훅 URL을 먼저 저장하세요.', 'error');
    showToast('웹훅 URL을 먼저 저장하세요.', true);
    el.webhookInput.focus();
    return;
  }

  if (listening) stopMic();

  // A new memo owns the screen now: drop the previous confirmation's timer.
  autoOffArmed = false;
  cancelAutoOff();

  sending = true;
  el.send.disabled = true;
  el.send.textContent = '전송 중…';
  setStatusLine('슬랙으로 보내는 중…');
  glassesStatus = 'Sending…';
  await pushToGlasses(glassesStatus);

  try {
    await sendToSlack(webhook, memo);
    const time = nowLabel();
    glassesStatus = `Sent ${time} (5s auto-off)`;
    pushHistory(memo);
    renderHistory();
    el.memo.value = '';
    refreshCounter();
    setStatusLine(`#secretary-memo 전송 완료 · ${time} · 안경 화면은 5초 뒤 꺼집니다`, 'ok');
    showToast('슬랙으로 보냈습니다');
    await pushToGlasses(glassesStatus, memo);
    armAutoOff();
  } catch (error) {
    autoOffArmed = false;
    cancelAutoOff();
    const reason = error instanceof Error ? error.name : 'unknown';
    glassesStatus = 'Send failed';
    setStatusLine(
      reason === 'AbortError'
        ? '전송 시간이 초과되었습니다. 네트워크를 확인하고 다시 시도하세요.'
        : '전송에 실패했습니다. 웹훅 URL과 네트워크를 확인하세요.',
      'error',
    );
    showToast('전송 실패', true);
    await pushToGlasses(glassesStatus, memo);
  } finally {
    sending = false;
    el.send.disabled = false;
    el.send.textContent = '슬랙 #secretary-memo 전송';
  }
}

el.send.addEventListener('click', () => {
  void sendMemo();
});

el.historyClear.addEventListener('click', () => {
  clearHistory();
  renderHistory();
  showToast('최근 기록을 지웠습니다');
});

// Ctrl/Cmd + Enter sends from a desktop keyboard.
el.memo.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    void sendMemo();
  }
});

/* ------------------------------------------------------------------ */
/* Glasses connection                                                  */
/* ------------------------------------------------------------------ */

async function bootGlasses(): Promise<void> {
  const session = await connectGlasses(3500);
  if (!session) {
    glassesReady = false;
    refreshG2Pill();
    return;
  }
  glassesReady = true;
  refreshG2Pill();
  onGlassesTap(() => {
    // A tap on the glasses re-draws the latest state. It never re-sends,
    // so a tap can't duplicate a memo in Slack. Re-arming keeps the 5s rule
    // of the confirmation it redrew.
    void (async () => {
      await pushToGlasses(glassesStatus);
      if (autoOffArmed) armAutoOff();
      showToast('안경 화면을 새로 고쳤습니다');
    })();
  });
  await pushToGlasses(glassesStatus);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

refreshSlackPill();
refreshCounter();
renderHistory();
refreshG2Pill();
setStatusLine(
  isValidWebhook(webhook) ? '보낼 준비가 되었습니다.' : '웹훅 URL을 저장하면 전송할 수 있습니다.',
);

if (!speechSupported()) {
  el.mic.title = '이 WebView에서는 음성 인식이 지원되지 않습니다';
}

void bootGlasses();

// The Even App can attach its bridge after the page loads; retry a few times.
const retryDelays = [1200, 4000, 9000];
for (const delay of retryDelays) {
  window.setTimeout(() => {
    if (!glassesReady) void bootGlasses();
  }, delay);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && glassesReady) {
      refreshG2Pill();
      void (async () => {
        await pushToGlasses(glassesStatus);
        if (autoOffArmed) armAutoOff();
      })();
    }
  });
}

// Expose a tiny debug hook; no secrets are included.
(window as unknown as { evenSlackMemo?: unknown }).evenSlackMemo = {
  hasWebhook: () => isValidWebhook(webhook),
  prefix: MEMO_PREFIX,
};

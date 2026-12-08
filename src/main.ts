import './style.css';
import { IDLE_MS, SILENCE_MS, SilenceAutoSend } from './autoflow';
import {
  AUTO_OFF_MS,
  cancelAutoOff,
  connectGlasses,
  describeDevice,
  getSession,
  onGlassesTap,
  probeGlassesMic,
  renderGlasses,
  scheduleAutoOff,
  type GlassesView,
  type MicProbe,
} from './glasses';
import { isValidWebhook, MEMO_PREFIX, sendToSlack } from './slack';
import { createSpeech, describeSpeechError, glassesSpeechError, speechSupported } from './speech';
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
const MAX_RESTARTS = 8; // iOS ends a recognition session on its own; keep the flow alive.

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
  listenState: document.getElementById('listen-state') as HTMLSpanElement,
  listenDetail: document.getElementById('listen-detail') as HTMLParagraphElement,
  listenRetry: document.getElementById('listen-retry') as HTMLButtonElement,
  micProbe: document.getElementById('mic-probe') as HTMLButtonElement,
  probeResult: document.getElementById('probe-result') as HTMLParagraphElement,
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
let glassesHint = '';
// True while the glasses show a sent confirmation that should turn itself off.
let autoOffArmed = false;
let sending = false;
let listening = false;
let micBaseText = '';
let micFinalText = '';
let toastTimer = 0;

/** Where the hands-free flow is right now. */
type ListenPhase = 'off' | 'listening' | 'sending' | 'sent' | 'error';
let phase: ListenPhase = 'off';
let lastErrorCode = '';
let restartCount = 0;
let restartTimer = 0;
let lastGlassesPush = 0;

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

function setListenUi(
  label: string,
  detail: string,
  kind: 'ok' | 'error' | 'idle' = 'idle',
): void {
  el.listenState.textContent = label;
  el.listenState.classList.toggle('is-ok', kind === 'ok');
  el.listenState.classList.toggle('is-error', kind === 'error');
  el.listenDetail.textContent = detail;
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
    hint: glassesHint,
    memo: memoOverride ?? el.memo.value,
  };
}

async function pushToGlasses(status: string = glassesStatus, memoOverride?: string): Promise<void> {
  glassesStatus = status;
  if (!glassesReady) return;
  const ok = await renderGlasses(currentView(status, memoOverride));
  if (!ok) {
    glassesReady = false;
    refreshG2Pill();
  }
}

/** Set both glasses lines, then draw them. */
function setGlasses(status: string, hint = ''): void {
  glassesStatus = status;
  glassesHint = hint;
  void pushToGlasses(status);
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
  setGlasses(glassesStatus);

  // Best effort: mirror into the Even App local store so it survives a WebView reset.
  const session = getSession();
  if (session) {
    void session.bridge.setLocalStorage('slack_webhook_url', webhook).catch(() => undefined);
  }

  // A saved hook is what the hands-free flow was waiting for.
  if (phase === 'off') beginListening();
});

el.webhookClear.addEventListener('click', () => {
  webhook = '';
  clearWebhook();
  el.webhookInput.value = '';
  refreshSlackPill();
  setStatusLine('웹훅을 삭제했습니다.');
  showToast('웹훅 삭제됨');
  setGlasses(glassesStatus);
});

/* ------------------------------------------------------------------ */
/* Microphone: the 5s silence rule                                     */
/* ------------------------------------------------------------------ */

const speech = createSpeech();

const autoSend = new SilenceAutoSend({
  silenceMs: SILENCE_MS,
  idleMs: IDLE_MS,
  onSilence: () => {
    void sendOnSilence();
  },
  onIdle: () => {
    giveUpListening('silent');
  },
});

function speechCallbacks() {
  return {
    onResult: onSpeechResult,
    onEnd: onSpeechEnd,
    onError: onSpeechError,
  };
}

/**
 * Start dictation. v0.1.2 calls this by itself as soon as the app opens, so the
 * user only has to long-press the temple and talk.
 */
function beginListening(): void {
  if (phase === 'sending' || sending) return;

  if (!isValidWebhook(webhook)) {
    phase = 'error';
    setGlasses('HOOK NOT SET', '웹훅을 먼저 저장하세요');
    setListenUi('웹훅 필요', 'Slack 웹훅 URL을 저장하면 바로 자동 듣기가 시작됩니다.', 'error');
    setStatusLine('Slack 웹훅 URL을 먼저 저장하세요.', 'error');
    el.panel.open = true;
    return;
  }

  if (!speechSupported()) {
    giveUpListening('unsupported');
    return;
  }

  window.clearTimeout(restartTimer);
  restartTimer = 0;
  restartCount = 0;
  lastErrorCode = '';
  // A confirmation screen that was counting down is replaced by "Listening...".
  autoOffArmed = false;
  cancelAutoOff();
  phase = 'listening';
  listening = true;
  micBaseText = el.memo.value.trim();
  micFinalText = '';
  lastGlassesPush = 0;

  el.mic.setAttribute('aria-pressed', 'true');
  el.micLabel.textContent = '듣는 중… (눌러서 중지)';
  el.micStatus.classList.add('hint--hidden');

  autoSend.arm();
  setGlasses('Listening...', `말이 끝나고 ${Math.round(SILENCE_MS / 1000)}초 조용하면 전송`);
  setListenUi('듣는 중', '말이 끝나고 5초 동안 조용하면 자동으로 #secretary-memo에 보냅니다.', 'ok');
  setStatusLine('듣는 중…');

  speech.start(speechCallbacks());
}

function onSpeechResult(text: string, isFinal: boolean): void {
  if (phase !== 'listening') return;

  autoSend.noteSpeech();
  restartCount = 0;
  if (isFinal) micFinalText = `${micFinalText} ${text}`.trim();

  const interim = isFinal ? '' : text;
  const joined = [micBaseText, micFinalText, interim].filter(Boolean).join(' ');
  el.memo.value = joined;
  refreshCounter();

  const now = Date.now();
  if (isFinal || now - lastGlassesPush > 400) {
    lastGlassesPush = now;
    void pushToGlasses('Listening...', joined);
    setListenUi('듣는 중', joined ? `“${joined.slice(-70)}”` : '듣는 중…', 'ok');
  }
}

function onSpeechEnd(): void {
  if (phase !== 'listening') return;
  // The WebView, and iOS in particular, ends a recognition session by itself
  // after a pause. Start it again while the user is still in the flow; the 5s
  // silence rule still decides when the memo leaves.
  if (restartCount >= MAX_RESTARTS) {
    giveUpListening('stopped');
    return;
  }
  restartCount += 1;
  restartTimer = window.setTimeout(() => {
    restartTimer = 0;
    if (phase !== 'listening') return;
    speech.start(speechCallbacks());
  }, 300);
}

function onSpeechError(code: string): void {
  lastErrorCode = code;
  if (code === 'aborted' || code === 'no-speech') return;
  const fatal =
    code === 'not-allowed' ||
    code === 'service-not-allowed' ||
    code === 'audio-capture' ||
    code === 'language-not-supported' ||
    code === 'network' ||
    code === 'unsupported';
  if (!fatal) return;
  giveUpListening(code);
}

/** Close the mic and leave the flow in a state the user can retry from. */
function stopSpeechSession(): void {
  window.clearTimeout(restartTimer);
  restartTimer = 0;
  autoSend.cancel();
  if (listening) {
    listening = false;
    speech.stop();
  }
  el.mic.setAttribute('aria-pressed', 'false');
  el.micLabel.textContent = '음성 입력 (마이크)';
  el.micStatus.classList.add('hint--hidden');
}

function giveUpListening(code: string): void {
  if (phase === 'sending') return;
  stopSpeechSession();
  autoOffArmed = false;
  cancelAutoOff();
  phase = 'error';
  lastErrorCode = code;

  const shown = code === 'silent' ? { status: 'NO SPEECH', hint: '탭하면 다시 듣기' } : glassesSpeechError(code);
  setGlasses(shown.status, shown.hint);

  const detail =
    code === 'silent'
      ? `말이 없어 ${Math.round(IDLE_MS / 1000)}초 뒤 마이크를 닫았습니다. “다시 듣기”로 재시작하세요.`
      : code === 'stopped'
        ? '음성 인식이 반복해서 끊겨 멈췄습니다. “다시 듣기”를 누르거나 폰에서 입력하세요.'
        : describeSpeechError(code);

  setListenUi('멈춤', detail, 'error');
  setStatusLine(detail, 'error');
}

/** The 5s quiet window ended: send what was dictated. */
async function sendOnSilence(): Promise<void> {
  if (phase !== 'listening') return;
  const memo = el.memo.value.trim();
  stopSpeechSession();
  phase = 'off';

  if (!memo) {
    giveUpListening('silent');
    return;
  }
  await sendMemo(memo, 'auto');
}

el.mic.addEventListener('click', () => {
  if (phase === 'listening') {
    stopSpeechSession();
    phase = 'off';
    autoSend.cancel();
    setGlasses('Stopped', '보내려면 폰에서 전송을 누르세요');
    setListenUi('멈춤', '마이크를 닫았습니다. “다시 듣기” 또는 전송 버튼을 쓰세요.');
    return;
  }
  beginListening();
});

el.listenRetry.addEventListener('click', () => {
  beginListening();
});

/* ------------------------------------------------------------------ */
/* Glasses mic check (proves the audioControl path on the device)       */
/* ------------------------------------------------------------------ */

function describeProbe(probe: MicProbe): string {
  switch (probe.reason) {
    case 'ok':
      return `안경 마이크 OK · ${probe.frames}프레임 · 최대 음량 ${probe.peak}. 이 기기에서는 안경 마이크(PCM)+STT 경로를 쓸 수 있습니다.`;
    case 'no-bridge':
      return '안경 브리지가 없습니다. Even 앱에서 이 앱을 열어야 합니다.';
    case 'no-page':
      return '안경 화면(페이지)을 먼저 만들지 못해 마이크를 열 수 없습니다.';
    case 'denied':
      return '안경 마이크가 거부되었습니다. app.json의 g2-microphone 권한과 Even 앱의 권한 승인을 확인하세요.';
    case 'no-audio':
      return '마이크는 열렸지만 PCM이 오지 않았습니다. 착용 상태와 Even 앱 버전(2.2.10+)을 확인하세요.';
    default:
      return '마이크 확인 중 오류가 났습니다.';
  }
}

el.micProbe.addEventListener('click', () => {
  if (el.micProbe.disabled) return;
  el.micProbe.disabled = true;
  el.probeResult.classList.remove('hint--hidden');
  el.probeResult.textContent = '안경 마이크를 2초간 열어 확인하는 중…';
  void probeGlassesMic(2000)
    .then((probe) => {
      el.probeResult.textContent = describeProbe(probe);
      el.probeResult.classList.toggle('is-ok', probe.ok);
      showToast(probe.ok ? '안경 마이크 동작 확인' : '안경 마이크 확인 실패', !probe.ok);
    })
    .catch(() => {
      el.probeResult.textContent = '마이크 확인 중 오류가 났습니다.';
    })
    .finally(() => {
      el.micProbe.disabled = false;
    });
});

/* ------------------------------------------------------------------ */
/* Send                                                                */
/* ------------------------------------------------------------------ */

async function sendMemo(text?: string, origin: 'manual' | 'auto' = 'manual'): Promise<void> {
  if (sending) return;
  const memo = (text ?? el.memo.value).trim();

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

  stopSpeechSession();

  // A new memo owns the screen now: drop the previous confirmation's timer.
  autoOffArmed = false;
  cancelAutoOff();

  sending = true;
  phase = 'sending';
  el.send.disabled = true;
  el.send.textContent = '전송 중…';
  setStatusLine(origin === 'auto' ? '5초 침묵 감지 · 슬랙으로 보내는 중…' : '슬랙으로 보내는 중…');
  setListenUi('전송 중', memo.slice(0, 60), 'idle');
  setGlasses('Sending...');

  try {
    await sendToSlack(webhook, memo);
    const time = nowLabel();
    pushHistory(memo);
    renderHistory();
    el.memo.value = '';
    micBaseText = '';
    micFinalText = '';
    refreshCounter();
    phase = 'sent';
    setStatusLine(`#secretary-memo 전송 완료 · ${time} · 안경 화면은 5초 뒤 꺼집니다`, 'ok');
    setListenUi('전송 완료', `${time} · 안경은 5초 뒤 꺼집니다. 다시 들으려면 “다시 듣기”.`, 'ok');
    showToast('슬랙으로 보냈습니다');
    setGlasses(`SENT ${time}`, '5초 뒤 화면이 꺼집니다');
    armAutoOff();
  } catch (error) {
    autoOffArmed = false;
    cancelAutoOff();
    const reason = error instanceof Error ? error.name : 'unknown';
    phase = 'error';
    setStatusLine(
      reason === 'AbortError'
        ? '전송 시간이 초과되었습니다. 네트워크를 확인하고 다시 시도하세요.'
        : '전송에 실패했습니다. 웹훅 URL과 네트워크를 확인하세요.',
      'error',
    );
    setListenUi('전송 실패', '웹훅과 네트워크를 확인한 뒤 “다시 듣기”로 재시도하세요.', 'error');
    showToast('전송 실패', true);
    setGlasses('SEND FAILED', '웹훅·네트워크 확인');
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

el.memo.addEventListener('input', refreshCounter);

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
    // A tap never re-sends, so a tap can't duplicate a memo in Slack.
    // - on the sent confirmation: redraw and restart its 5s countdown
    // - stopped or failed: start listening again
    // - already listening: just redraw
    void (async () => {
      if (phase === 'sent') {
        await pushToGlasses(glassesStatus);
        if (autoOffArmed) armAutoOff();
        showToast('안경 화면을 새로 고쳤습니다');
        return;
      }
      if (phase === 'off' || phase === 'error') {
        beginListening();
        return;
      }
      await pushToGlasses(glassesStatus);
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
  setListenUi('음성 인식 없음', '이 화면(WebView)에는 Web Speech API가 없습니다.', 'error');
}

void bootGlasses();

// Requirement: 열리자마자 자동으로 듣기 시작. The mic opens right away while the
// glasses page is still being created, so "Listening..." is the first thing the
// user sees. Nothing is lost when the bridge takes a second more.
beginListening();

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
  phase: () => phase,
  lastError: () => lastErrorCode,
  probeGlassesMic: () => probeGlassesMic(2000),
};

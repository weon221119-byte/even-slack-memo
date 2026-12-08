/**
 * Speech input via the Web Speech API (webkitSpeechRecognition).
 *
 * IMPORTANT LIMIT (verified 2026-12-09):
 * - Safari on iOS runs it, but a WKWebView only does when the *host app*
 *   declares NSSpeechRecognitionUsageDescription. In another app's WKWebView the
 *   object exists on `window` yet every `start()` fails with
 *   `service-not-allowed` (WebKit bug 239816, FB9998082).
 * - A `start()` without a user gesture is also refused in Safari.
 * - Android WebView ships Chromium, so it is a different story again.
 *
 * The Even App hosts plugins in a WKWebView on iOS and a Chromium WebView on
 * Android. So every path here is optional: the caller gets a reason back and
 * shows it, instead of an exception. The guaranteed hands-free route is the
 * glasses mic (PCM) plus a server-side STT — see README "음성 인식 경로".
 */

export type SpeechCallbacks = {
  onResult: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  onError?: (code: string) => void;
};

export type SpeechHandle = {
  start: (callbacks: SpeechCallbacks, lang?: string) => void;
  stop: () => void;
  supported: boolean;
  /** Error code of the most recent session, '' when it ended cleanly. */
  lastError: () => string;
};

type SpeechResultLike = {
  isFinal: boolean;
  0: { transcript: string };
};

type SpeechEventLike = {
  resultIndex: number;
  results: { length: number } & Record<number, SpeechResultLike>;
};

type SpeechErrorLike = { error?: string };

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: SpeechErrorLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

type RecognitionCtor = new () => RecognitionLike;

function getCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechSupported(): boolean {
  return getCtor() !== null;
}

/** Long Korean explanation for the phone screen. */
export function describeSpeechError(code?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '음성 인식이 이 앱 화면(WebView)에서 차단되었습니다. iPhone의 Even 앱 WebView는 마이크 받아쓰기를 허용하지 않습니다. 폰에서 직접 입력하거나, 안경 마이크(PCM)+STT 경로가 필요합니다.';
    case 'no-speech':
      return '음성이 들리지 않았습니다. 다시 시도하세요.';
    case 'network':
      return '음성 인식 서버에 연결하지 못했습니다. 인터넷을 확인하세요.';
    case 'audio-capture':
      return '마이크를 찾지 못했습니다. 다른 앱이 마이크를 쓰고 있지 않은지 확인하세요.';
    case 'language-not-supported':
      return '이 기기에서 한국어(ko-KR) 인식을 지원하지 않습니다.';
    case 'aborted':
      return '';
    default:
      return '이 화면(WebView)에서는 음성 인식이 막혀 있을 수 있습니다. 폰에서 직접 입력하세요.';
  }
}

/** Two short lines for the 576x288 glasses display. */
export function glassesSpeechError(code?: string): { status: string; hint: string } {
  switch (code) {
    case 'unsupported':
      return { status: 'VOICE N/A', hint: '폰에서 직접 입력' };
    case 'not-allowed':
    case 'service-not-allowed':
      return { status: 'MIC BLOCKED', hint: 'Even 앱 WebView 차단 · 폰에서 입력' };
    case 'audio-capture':
      return { status: 'NO MIC', hint: '마이크 사용 중 · 폰에서 입력' };
    case 'network':
      return { status: 'STT NET ERR', hint: '인터넷 확인 · 폰에서 입력' };
    case 'language-not-supported':
      return { status: 'KO N/A', hint: '폰에서 직접 입력' };
    case 'stopped':
      return { status: 'STT STOPPED', hint: '탭하면 다시 듣기' };
    case 'silent':
      return { status: 'NO SPEECH', hint: '탭하면 다시 듣기' };
    default:
      return { status: 'VOICE ERR', hint: '폰에서 직접 입력' };
  }
}

export function createSpeech(): SpeechHandle {
  const Ctor = getCtor();
  let lastError = '';

  if (!Ctor) {
    return {
      supported: false,
      start: (callbacks) => {
        lastError = 'unsupported';
        callbacks.onError?.('unsupported');
        callbacks.onEnd();
      },
      stop: () => {},
      lastError: () => lastError,
    };
  }

  let recognition: RecognitionLike | null = null;

  const teardown = () => {
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    recognition.onstart = null;
    recognition = null;
  };

  return {
    supported: true,
    start: (callbacks, lang = 'ko-KR') => {
      teardown();
      const rec = new Ctor();
      recognition = rec;
      lastError = '';
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript ?? '';
          if (text) callbacks.onResult(text, Boolean(result?.isFinal));
        }
      };
      rec.onerror = (event) => {
        const code = event?.error ?? 'unknown';
        // 'aborted' is what stop() looks like from the API side, not a failure.
        if (code !== 'aborted') lastError = code;
        callbacks.onError?.(code);
      };
      rec.onend = () => {
        teardown();
        callbacks.onEnd();
      };

      try {
        rec.start();
      } catch (error) {
        lastError = error instanceof Error ? error.name : 'start-failed';
        teardown();
        callbacks.onError?.('not-allowed');
        callbacks.onEnd();
      }
    },
    stop: () => {
      const rec = recognition;
      if (!rec) return;
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    },
    lastError: () => lastError,
  };
}

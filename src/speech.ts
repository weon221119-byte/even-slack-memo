/**
 * Speech input via the Web Speech API (webkitSpeechRecognition on iOS).
 *
 * Some WebViews (and older iOS versions) do not expose SpeechRecognition at all,
 * and the Even Hub WebView may refuse microphone permission. Every path here is
 * therefore optional: the caller gets a reason string to show instead of an
 * exception.
 */

export type SpeechHandle = {
  start: (onResult: (text: string, isFinal: boolean) => void, onEnd: () => void) => void;
  stop: () => void;
  supported: boolean;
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

export function describeSpeechError(code?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '마이크 권한이 거부되었습니다. 브라우저/앱 설정에서 마이크를 허용하거나 키보드 받아쓰기를 쓰세요.';
    case 'no-speech':
      return '음성이 들리지 않았습니다. 다시 시도하세요.';
    case 'network':
      return '음성 인식 서버에 연결하지 못했습니다. 키보드 마이크(받아쓰기)를 쓰세요.';
    case 'audio-capture':
      return '마이크를 찾지 못했습니다. 키보드 받아쓰기를 쓰세요.';
    case 'aborted':
      return '';
    default:
      return '이 화면(WebView)에서는 음성 인식이 막혀 있을 수 있습니다. iOS 키보드의 마이크 받아쓰기를 쓰세요.';
  }
}

export function createSpeech(): SpeechHandle {
  const Ctor = getCtor();

  if (!Ctor) {
    return {
      supported: false,
      start: (_onResult, onEnd) => onEnd(),
      stop: () => {},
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
    start: (onResult, onEnd) => {
      teardown();
      const rec = new Ctor();
      recognition = rec;
      rec.lang = 'ko-KR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript ?? '';
          if (text) onResult(text, Boolean(result?.isFinal));
        }
      };
      rec.onerror = () => {
        /* handled by onend -> caller shows fallback text */
      };
      rec.onend = () => {
        teardown();
        onEnd();
      };

      try {
        rec.start();
      } catch {
        teardown();
        onEnd();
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
  };
}

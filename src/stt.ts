/**
 * Speech-to-text over the OpenAI-compatible transcription API.
 *
 * Two providers, one request shape (multipart/form-data):
 *   - Groq   https://api.groq.com/openai/v1/audio/transcriptions  whisper-large-v3-turbo
 *   - OpenAI https://api.openai.com/v1/audio/transcriptions       gpt-4o-mini-transcribe
 *
 * The API key is the user's own and lives only on this device (see
 * storage.ts). It is sent to the selected provider and nowhere else.
 */

export type SttProvider = 'groq' | 'openai';

export type SttProviderInfo = {
  label: string;
  shortLabel: string;
  url: string;
  model: string;
  keyPrefix: string;
  keyHint: string;
  freeNote: string;
};

export const STT_PROVIDERS: Record<SttProvider, SttProviderInfo> = {
  groq: {
    label: 'Groq Whisper (무료)',
    shortLabel: 'Groq',
    url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    model: 'whisper-large-v3-turbo',
    keyPrefix: 'gsk_',
    keyHint: 'gsk_…',
    freeNote: 'Groq 무료 한도 안에서 쓰는 Whisper turbo. 빠릅니다.',
  },
  openai: {
    label: 'OpenAI Whisper',
    shortLabel: 'OpenAI',
    url: 'https://api.openai.com/v1/audio/transcriptions',
    model: 'gpt-4o-mini-transcribe',
    keyPrefix: 'sk-',
    keyHint: 'sk-…',
    freeNote: 'OpenAI 유료 크레딧으로 쓰는 gpt-4o-mini-transcribe.',
  },
};

export function isSttProvider(value: string): value is SttProvider {
  return value === 'groq' || value === 'openai';
}

/** A pasted key that clearly belongs to the other provider is rejected early. */
export function isValidSttKey(provider: SttProvider, key: string): boolean {
  const value = key.trim();
  if (value.length < 20 || /\s/.test(value)) return false;
  return value.startsWith(STT_PROVIDERS[provider].keyPrefix);
}

/** `gsk_abcdef…wxyz` — enough to recognize the key, never enough to use it. */
export function maskApiKey(key: string): string {
  const value = key.trim();
  if (!value) return '';
  if (value.length <= 10) return '••••';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export type SttErrorCode =
  | 'auth'
  | 'rate'
  | 'network'
  | 'timeout'
  | 'bad-request'
  | 'server'
  | 'empty';

export class SttError extends Error {
  constructor(
    readonly code: SttErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SttError';
  }
}

export type TranscribeOptions = {
  language?: string;
  timeoutMs?: number;
};

/**
 * Upload a WAV blob and return the recognized text.
 *
 * Throws `SttError` with a code the UI can explain: a 401 is a key problem, a
 * 429 is the provider's free limit, a rejected fetch is usually CORS/network.
 */
export async function transcribeAudio(
  provider: SttProvider,
  apiKey: string,
  audio: Blob,
  options: TranscribeOptions = {},
): Promise<string> {
  const info = STT_PROVIDERS[provider];
  const key = apiKey.trim();
  if (!key) throw new SttError('auth', 'missing API key');

  const form = new FormData();
  form.append('file', audio, 'memo.wav');
  form.append('model', info.model);
  form.append('language', options.language ?? 'ko');
  form.append('response_format', 'json');

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 30000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(info.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = controller.signal.aborted;
    throw new SttError(
      aborted ? 'timeout' : 'network',
      aborted ? `no answer in ${timeoutMs} ms` : error instanceof Error ? error.message : 'network',
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = '';
    try {
      detail = await response.text();
    } catch {
      /* body is optional */
    }
    throw new SttError(mapStatus(response.status), `HTTP ${response.status} ${detail.slice(0, 200)}`.trim(), response.status);
  }

  let data: { text?: unknown } | null = null;
  try {
    data = (await response.json()) as { text?: unknown };
  } catch {
    throw new SttError('server', 'response was not JSON', response.status);
  }

  const text = typeof data?.text === 'string' ? data.text.trim() : '';
  if (!text) throw new SttError('empty', 'no speech recognized');
  return text;
}

function mapStatus(status: number): SttErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate';
  if (status === 413) return 'bad-request';
  if (status === 400 || status === 404 || status === 415 || status === 422) return 'bad-request';
  if (status >= 500) return 'server';
  return 'bad-request';
}

/** Short line for the 576x288 glasses display. */
export function sttGlassesError(code: SttErrorCode | 'no-speech'): { status: string; hint: string } {
  switch (code) {
    case 'auth':
      return { status: 'STT KEY', hint: '폰에서 API 키 확인' };
    case 'rate':
      return { status: 'STT LIMIT', hint: '무료 한도 · 잠시 뒤 재시도' };
    case 'network':
      return { status: 'STT NET ERR', hint: '인터넷 확인 · 탭=재시도' };
    case 'timeout':
      return { status: 'STT TIMEOUT', hint: '탭하면 다시 듣기' };
    case 'no-speech':
      return { status: 'NO SPEECH', hint: '탭하면 다시 듣기' };
    case 'empty':
      return { status: 'NO SPEECH', hint: '탭하면 다시 듣기' };
    default:
      return { status: 'STT FAILED', hint: '탭하면 다시 듣기' };
  }
}

/** Longer Korean explanation for the phone screen. */
export function describeSttError(provider: SttProvider, code: SttErrorCode): string {
  const info = STT_PROVIDERS[provider];
  switch (code) {
    case 'auth':
      return `${info.shortLabel} API 키가 거부되었습니다. 설정에서 키를 다시 확인해 주세요.`;
    case 'rate':
      return `${info.shortLabel} 사용 한도에 걸렸습니다. 잠시 뒤 다시 시도하거나 다른 Provider로 바꿔 주세요.`;
    case 'network':
      return `${info.shortLabel}에 연결하지 못했습니다. 인터넷과 함께, 이 WebView가 ${info.shortLabel} API를 허용하는지 확인해 주세요.`;
    case 'timeout':
      return `${info.shortLabel} 응답이 30초 안에 오지 않았습니다. 잠시 뒤 다시 시도해 주세요.`;
    case 'bad-request':
      return `${info.shortLabel}가 요청을 거부했습니다. 녹음 길이와 키 종류(Groq=gsk_, OpenAI=sk-)를 확인해 주세요.`;
    case 'empty':
      return '음성이 인식되지 않았습니다. 조금 더 가까이에서 또렷하게 말해 주세요.';
    default:
      return `${info.shortLabel} 서버 오류입니다. 잠시 뒤 다시 시도해 주세요.`;
  }
}

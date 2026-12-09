# Even G2 Slack 메모 v0.1.3

Even Realities G2 안경에서 **말만 하면** 슬랙 `#secretary-memo`로 메모가 가는 경량 웹앱입니다.

- 라이브: <https://weon221119-byte.github.io/even-slack-memo/>
- 스택: Vite + TypeScript, `@evenrealities/even_hub_sdk@0.0.16` (CDN 없이 번들에 포함)
- 배포: `main`의 `docs/`가 빌드 결과이고, 그 내용을 `gh-pages` 브랜치 루트로 올려 GitHub Pages가 서빙합니다.

## 쓰는 방법 (v0.1.3 시나리오)

1. 안경 왼쪽 다리를 길게 눌러 **Slack Memo** 를 실행합니다.
2. 앱이 열리자마자 **안경 4-mic(16 kHz PCM)으로 자동으로 듣기 시작**하고, 안경에 `Listening...` 이 뜹니다.
   (안경 연결이 없으면 기존처럼 폰의 Web Speech API로 대체합니다.)
3. 할 말을 합니다. 말이 끝나고 **2.5초 동안 조용하면 자동으로 녹음을 끝내고**, 안경에
   `Transcribing...` 이 뜬 뒤 녹음이 WAV로 포장되어 Whisper API로 전송됩니다.
4. 인식된 텍스트가 슬랙으로 전송되고, 안경에 `SENT 01:23` + 인식문이 뜨고 **5초 뒤 화면이 스스로 꺼집니다**
   (`shutDownPageContainer(0)`).
5. 말하는 도중 **안경 다리를 한 번 톡 치면**(R1 링 싱글탭 포함) 침묵을 기다리지 않고
   **즉시 전송**됩니다. 두 번 치면 바로 닫힙니다(시스템 확인 창).

한 번의 메모는 최대 **30초**로 잘리고, 15초 동안 아무 말이 없으면 마이크를 닫고
`NO SPEECH`를 띄웁니다. 폰 화면의 **다시 듣기** 로 언제든 새로 시작할 수 있습니다.

## 설정 (폰 화면)

처음 한 번만 저장하면 됩니다. 두 값 모두 이 기기의 `localStorage`에만 들어가고,
Even 앱의 로컬 저장소에도 미러링되어 WebView 저장소가 초기화되어도 되살아납니다.

| 설정 | 값 |
| --- | --- |
| Slack Webhook URL | `https://hooks.slack.com/services/…` |
| STT Provider | `Groq Whisper (무료)` (기본) 또는 `OpenAI Whisper` |
| STT API Key | Groq `gsk_…` / OpenAI `sk-…` |

- Groq: `https://api.groq.com/openai/v1/audio/transcriptions`, `whisper-large-v3-turbo`, `language: ko`
- OpenAI: `https://api.openai.com/v1/audio/transcriptions`, `gpt-4o-mini-transcribe`, `language: ko`

키는 선택한 Provider에만 전송되며, 안경 화면·슬랙·저장소에는 키가 남지 않습니다.
화면에는 앞 4자리·뒤 4자리만 마스킹해 보여 줍니다.

## Even Hub 매니페스트 · 패키징

- `app.json` — Even Hub 매니페스트 (`package_id: com.wonjiheon.slackmemo`, `edition: 202601`,
  `version: 0.1.3`, `min_sdk_version: 0.0.16`)
  - `network` 권한 화이트리스트: `https://hooks.slack.com`, `https://api.groq.com`, `https://api.openai.com`
  - `phone-microphone` 권한: 폰 음성 입력(Web Speech API 대체 경로)
  - `g2-microphone` 권한: 안경 4-mic PCM(자동 듣기 본경로)
- `public/icon.png` — 24×24 회색 앱 아이콘

패키징:

```bash
npm run build
rm -rf .pack && mkdir .pack
(cd docs && tar cf - --exclude=./gud --exclude=./yt .) | (cd .pack && tar xf -)
evenhub pack app.json .pack --sdk-ver 0.0.16 -o ../downloads/even-slack-memo-0.1.3.ehpk
# min_app_version 2.2.10 (SDK 0.0.16)
```

설치 순서(Even 계정 필요):

1. 폰 Even Realities 앱에서 `evenapp.evenrealities.com` 으로 앱 설치·계정 등록
2. <https://hub.evenrealities.com/login> 에 같은 계정으로 로그인 → 폰 앱을 완전 종료 후 다시 열기
   → Even Hub 탭 오른쪽 위에 개발자(Developer) 섹션이 생깁니다.
3. `.ehpk` 업로드 → **Private build** 또는 **Beta** 로 설치/배포.
4. PC에서 로컬 개발 서버로 바로 확인하려면(QR 사이드로드):
   `npm run dev -- --host 0.0.0.0 --port 5173 --strictPort` +
   `evenhub qr --url "http://<PC LAN IP>:5173"` → 폰 앱 **Scan QR**.

## 보안 규칙

- **웹훅 URL과 STT API 키는 저장소에 절대 커밋하지 않습니다.** 저장소가 공개이므로 커밋된
  웹훅은 슬랙이 즉시 폐기합니다.
- 두 값은 오직 사용자 브라우저의 `localStorage`(와 Even 앱 로컬 저장소)에만 있습니다.
  저장/삭제는 화면의 설정 칸에서 합니다.
- 화면에는 웹훅 마지막 4자리, API 키 앞뒤 4자리만 마스킹해 보여 줍니다.

## 전송 방식 (CORS)

슬랙 Incoming Webhook은 `application/json` 프리플라이트에 CORS 헤더를 주지 않습니다.
그래서 아래처럼 단순 요청(simple request)으로 보냅니다.

```js
fetch(webhookUrl, {
  method: 'POST',
  mode: 'no-cors',
  headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
  body: JSON.stringify({ text: `[Even G2 메모]\n${memo}` }),
});
```

`no-cors` 응답은 opaque라서 슬랙의 `ok`를 읽을 수 없습니다. 즉 fetch가 성공했다는 것은
"슬랙 엔드포인트까지 요청이 갔다"는 뜻이고, 채널에 실제로 글이 올라갔는지는 슬랙에서 확인해야 합니다.

STT 업로드는 반대로 `multipart/form-data` POST이며 응답 JSON의 `text`를 읽습니다.
401/403은 키 문제, 429는 Provider 무료 한도, fetch 자체가 거부되면 CORS/네트워크 문제로
안경과 폰에 각각 짧은 문구(`STT KEY` / `STT LIMIT` / `STT NET ERR`)로 표시합니다.

## 개발

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 타입 검사 + docs/ 로 빌드 (base: './', gud/·yt/ 보존)
npm run deploy   # docs/ 를 gh-pages 브랜치로 밀어 배포 (gud/, yt/ 보존)
npm test         # 가짜 브리지로 자동 꺼짐·5초 침묵 + PCM/WAV·VAD 검사 (실기기 불필요)
```

`base: './'` 이므로 `/even-slack-memo/` 같은 하위 경로와 일반 브라우저에서도 동작합니다.

### 배포 메모

- Pages 설정: 소스 브랜치 `gh-pages` / 루트(`/`), `build_type: legacy`.
- `gh-pages` 브랜치에는 이 앱의 루트 파일 말고도 `gud/`(GUD 테슬라 HUD 프리뷰,
  <https://weon221119-byte.github.io/even-slack-memo/gud/>)와 `yt/`(YT Sub,
  <https://weon221119-byte.github.io/even-slack-memo/yt/>)가 같이 있습니다.
  `scripts/deploy.sh`는 현재 `gh-pages`를 복제한 뒤 루트와 `yt/`만 `docs/`로 바꾸고
  `gud/`·`yt/`가 살아 있는지 확인한 다음 올립니다. **`gh-pages`를 `docs/`만으로 강제
  푸시하면 `gud/`가 지워집니다.**
- 이 저장소의 GitHub App 토큰에는 Pages 권한이 없어서 `gh api .../pages` 로는 설정할 수 없습니다.
  대신 `gh-pages` 브랜치를 처음 밀었을 때 GitHub가 Pages를 자동으로 켰습니다. 설정을 바꾸려면
  저장소 **Settings → Pages** 에서 직접 바꿔야 합니다.
- 빌드 결과를 바꿨다면 `npm run deploy` 한 번이면 사이트가 갱신됩니다(1~3분 소요).

## 파일

| 경로 | 역할 |
| --- | --- |
| `src/main.ts` | 화면 조립, 자동 듣기 상태 기계(안경 PCM / Web Speech), STT·전송·자동 꺼짐 |
| `src/audio.ts` | PCM RMS·피크, RIFF/WAV 인코더, WavRecorder, 침묵 감지(SilenceVad) |
| `src/stt.ts` | Groq/OpenAI Whisper 업로드, 키 검증·마스킹, 오류 문구 |
| `src/autoflow.ts` | Web Speech 폴백용 5초 침묵 감지 규칙(순수 모듈) |
| `src/glasses.ts` | Even Hub 브리지 연결, 576×288 텍스트 컨테이너, 안경 마이크 open/close·PCM |
| `src/slack.ts` | 웹훅 검증과 `no-cors` 전송 |
| `src/speech.ts` | `SpeechRecognition`(ko-KR) 래퍼, WebView 차단 시 이유 표시 |
| `scripts/build.mjs` | `docs/`를 비우는 Vite 빌드에서 `docs/gud`·`docs/yt` 보존 |
| `src/storage.ts` | `localStorage`에 웹훅·STT 키·Provider·최근 기록 저장 |
| `app.json` | Even Hub 매니페스트 (패키징 필수) |
| `docs/` | 빌드 산출물 (`gh-pages`로 배포되는 내용) |
| `scripts/deploy.sh` | 빌드 후 `gh-pages` 브랜치로 퍼블리시 (`gud/`·`yt/` 보존) |
| `test/` | 가짜 브리지 Node 테스트: 자동 꺼짐, 5초 침묵, WAV 헤더·크기, 침묵 감지 |

## 음성 인식 경로

Even 앱은 플러그인을 **iOS에서는 WKWebView, 안드로이드에서는 Chromium WebView** 로 실행합니다.
WKWebView는 `webkitSpeechRecognition` 객체를 `window`에 노출하지만, 호스트 앱이
`NSSpeechRecognitionUsageDescription`을 선언하지 않으면 `start()`가 매번
`service-not-allowed`로 실패합니다(WebKit bug 239816 / FB9998082).

그래서 v0.1.3은 경로를 둘로 나눕니다.

1. **안경 4-mic PCM → WAV → Whisper (기본·iPhone 포함)**
   `audioControl(true, AudioInputSource.Glasses)` 로 안경 마이크를 열고, `onEvenHubEvent`의
   `audioEvent.audioPcm`(16 kHz, s16le, mono)를 받습니다. 레벨 기반 VAD가 말 시작을 잡고
   2.5초 침묵(또는 30초 상한)에서 녹음을 닫은 뒤 WAV로 인코딩해 Groq/OpenAI에 보냅니다.
   페이지 컨테이너가 없으면 PCM이 오지 않으므로, 마이크를 열기 전에 안경 화면을 먼저 만듭니다.
2. **Web Speech API (안경이 없을 때만)**
   안경 브리지가 없으면 예전처럼 폰의 Web Speech API로 5초 침묵 자동 전송을 돌립니다.
   막히면 안경에 `MIC BLOCKED` / `VOICE N/A` / `STT NET ERR` 처럼 이유를 그대로 띄우고,
   폰 화면에 긴 설명과 함께 **다시 듣기·직접 입력** 폴백을 남깁니다.

**안경 마이크 테스트** 버튼은 `audioControl(true, Glasses)`로 2초간 PCM을 받아 프레임 수와
최대 음량을 보여 줍니다. v0.1.2에서 `OK · 30프레임 · 최대 음량 31633`으로 실기 검증된 경로입니다.

## 알려진 한계

- G2 화면과 안경 PCM 경로의 **최종 체감은 실기기에서 확인해야 합니다.** 브리지가 없으면 폰 화면만으로
  동작하고, 브리지가 있으면 576×288 텍스트 컨테이너를 만들고 `textContainerUpgrade`로 갱신합니다.
- STT는 사용자의 API 키가 필요합니다. 키가 없으면 안경에 `STT KEY`가 뜨고 폰 설정 칸이 열립니다.
- Provider의 브라우저(CORS) 허용 여부에 따라 WebView에서 업로드가 거부될 수 있습니다. 그때는
  `STT NET ERR`로 표시되며, 서버 프록시(Cloudflare Worker 등)가 다음 대안입니다.
- 30초 상한은 한 문장 기준입니다. 더 긴 메모는 나눠서 말하거나 폰에서 직접 입력하세요.
- 전송 성공 여부는 슬랙 `no-cors` 때문에 브라우저에서 확인할 수 없습니다.
- 5초 자동 꺼짐은 Even 앱 WebView 안에서만 동작합니다(브리지가 없으면 안경 화면 자체가 없음).
- 패키지(`.ehpk`)에는 웹훅·API 키가 들어가지 않습니다. 설치 후 폰 화면에서 한 번 입력해 저장합니다.

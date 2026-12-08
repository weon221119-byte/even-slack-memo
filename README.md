# Even G2 Slack 메모 v0.1.2

Even Realities G2 안경에서 **말만 하면** 슬랙 `#secretary-memo`로 메모가 가는 경량 웹앱입니다.

- 라이브: <https://weon221119-byte.github.io/even-slack-memo/>
- 스택: Vite + TypeScript, `@evenrealities/even_hub_sdk@0.0.16` (CDN 없이 번들에 포함)
- 배포: `main`의 `docs/`가 빌드 결과이고, 그 내용을 `gh-pages` 브랜치 루트로 올려 GitHub Pages가 서빙합니다.

## 쓰는 방법 (v0.1.2 시나리오)

1. 안경 왼쪽 다리를 길게 눌러 **Slack Memo** 를 실행합니다.
2. 앱이 열리자마자 **자동으로 듣기 시작**하고, 안경에 `Listening...` 이 뜽니다.
3. 할 말을 합니다. 말이 끝나고 **5초 동안 새 발화가 없으면 자동으로 전송**됩니다.
4. 안경에 `SENT 01:23` 이 뜨고 **5초 뒤 화면이 스스로 꺼집니다**(`shutDownPageContainer(0)`).

폰 화면의 **다시 듣기** 로 언제든 새로 시작할 수 있고, 안경을 한 번 톡 치면
멈춘 상태에서 다시 듣기를 시작합니다. 두 번 치면 바로 닫힙니다(시스템 확인 창).
웹훅 URL은 처음 한 번만 저장하면 됩니다. (아래 **음성 인식 경로** 를 꼭 읽어 주세요.)

## Even Hub 매니페스트 · 패키징

G2 안경에서 실제로 돌리려면 Even Hub 앱으로 패키징해야 합니다. 이 저장소에는 그에 필요한 것이 들어 있습니다.

- `app.json` — Even Hub 매니페스트 (`package_id: com.wonjiheon.slackmemo`, `edition: 202601`, `min_sdk_version: 0.0.16`)
  - `network` 권한 화이트리스트: `https://hooks.slack.com` (슬랙 전송에 필요)
  - `phone-microphone` 권한: 폰 음성 입력(받아쓰기)에 필요
  - `g2-microphone` 권한: 안경 4-mic PCM(안경 마이크 테스트, 차기 무음 감지)에 필요
- `public/icon.png` — 24×24 회색 앱 아이콘

패키징:

```bash
npm run build
evenhub pack app.json docs --sdk-ver 0.0.16 -o even-slack-memo.ehpk
# Stamped even-slack-memo.ehpk (44466 bytes)
# min_app_version 2.2.10  (SDK 0.0.16, --sdk-ver)
```

설치 순서(Even 계정 필요):

1. 폰 Even Realities 앱에서 `evenapp.evenrealities.com` 으로 앱 설치·계정 등록
2. <https://hub.evenrealities.com/login> 에 같은 계정으로 로그인 → 폰 앱을 완전 종료 후 다시 열기
   → Even Hub 탭 오른쪽 위에 개발자(Developer) 섹션이 생깁니다.
3. `.ehpk` 업로드: `evenhub create even-slack-memo.ehpk --name "Slack Memo" --tagline "..."`
   또는 웹 포털에서 업로드 → **Private build** 로 설치.
4. PC에서 로컬 개발 서버로 바로 확인하려면(QR 사이드로드):
   `npm run dev -- --host 0.0.0.0 --port 5173 --strictPort` +
   `evenhub qr --url "http://<PC LAN IP>:5173"` → 폰 앱 **Scan QR**.

## 보안 규칙

- **웹훅 URL은 저장소에 절대 커밋하지 않습니다.** 저장소가 공개이므로 커밋된 웹훅은 슬랙이 즉시 폐기합니다.
- 웹훅은 오직 사용자 브라우저의 `localStorage`에만 있습니다. 저장/삭제는 화면의 설정 칸에서 합니다.
- 화면에는 웹훅의 마지막 4자리만 마스킹해 보여 줍니다.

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

## 개발

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 타입 검사 + docs/ 로 빌드 (base: './')
npm run deploy   # docs/ 를 gh-pages 브랜치로 밀어 배포 (gud/ 는 보존)
npm test         # 5초 침묵 자동 전송 + 5초 자동 꺼짐 로직 검사 (가짜 브리지, 실기기 불필요)
```

`base: './'` 이므로 `/even-slack-memo/` 같은 하위 경로와 일반 브라우저에서도 동작합니다.

### 배포 메모

- Pages 설정: 소스 브랜치 `gh-pages` / 루트(`/`), `build_type: legacy`.
- `gh-pages` 브랜치에는 이 앱의 루트 파일 말고도 `gud/`(GUD 테슬라 HUD 프리뷰,
  <https://weon221119-byte.github.io/even-slack-memo/gud/>)가 같이 있습니다.
  `scripts/deploy.sh`는 현재 `gh-pages`를 복제한 뒤 루트 파일만 `docs/`로 바꾸고
  `gud/`가 살아 있는지 확인한 다음 올립니다. **`gh-pages`를 `docs/`만으로 강제
  푸시하면 `gud/`가 지워집니다.**
- 이 저장소의 GitHub App 토큰에는 Pages 권한이 없어서 `gh api .../pages` 로는 설정할 수 없습니다.
  대신 `gh-pages` 브랜치를 처음 밀었을 때 GitHub가 Pages를 자동으로 켰습니다. 설정을 바꾸려면
  저장소 **Settings → Pages** 에서 직접 바꿔야 합니다.
- 빌드 결과를 바꿨다면 `npm run deploy` 한 번이면 사이트가 갱신됩니다(1~3분 소요).
## 파일

| 경로 | 역할 |
| --- | --- |
| `src/main.ts` | 화면 조립, 자동 듣기 상태 기계, 전송/기록 처리 |
| `src/autoflow.ts` | 5초 침묵 감지 규칙(순수 모듈, Node 테스트 대상) |
| `src/glasses.ts` | Even Hub 브리지 연결, 576x288 텍스트 컨테이너, 안경 마이크(PCM) 확인 |
| `src/slack.ts` | 웹훅 검증과 `no-cors` 전송 |
| `src/speech.ts` | `SpeechRecognition`(ko-KR) 래퍼, WebView 차단 시 이유 표시 |
| `scripts/build.mjs` | `docs/`를 비우는 Vite 빌드에서 `docs/gud` 보존 |
| `src/storage.ts` | `localStorage`에 웹훅·최근 기록 저장 |
| `app.json` | Even Hub 매니페스트 (패키징 필수) |
| `docs/` | 빌드 산출물 (`gh-pages`로 배포되는 내용) |
| `scripts/deploy.sh` | 빌드 후 `gh-pages` 브랜치로 퍼블리시 (`gud/` 보존) |
| `test/` | `@evenrealities/even_hub_sdk` 를 가짜로 바꿔 5초 침묵 전송·5초 자동 꺼짐을 검사하는 Node 테스트 |

## 음성 인식 경로 (중요)

Even 앱은 플러그인을 **iOS에서는 WKWebView, 안드로이드에서는 Chromium WebView** 로 실행합니다.
WKWebView는 `webkitSpeechRecognition` 객체를 `window`에 노출하지만, 호스트 앱이
`NSSpeechRecognitionUsageDescription`을 선언하지 않으면 `start()`가 매번
`service-not-allowed`로 실패합니다(WebKit bug 239816 / FB9998082). 제스처 없는 자동 시작은
Safari에서도 거부됩니다.

그래서 v0.1.2는 다음 순서로 동작합니다.

1. **Web Speech API 자동 시작** — 되는 환경(안드로이드 WebView·데스크톱 크롬 등)에서는
   이것만으로 2~4번 시나리오가 그대로 완성됩니다.
2. 막히면 안경에 `MIC BLOCKED` / `VOICE N/A` / `STT NET ERR` 처럼 **이유를 그대로** 띄우고,
   폰 화면에 긴 설명과 함께 **다시 듣기·직접 입력** 폴백을 남깁니다.
3. **안경 마이크 테스트** 버튼은 `audioControl(true, AudioInputSource.Glasses)`로 2초간
   PCM을 받아 프레임 수와 최대 음량을 보여 줍니다. 이게 `OK`로 나오면 iPhone에서도
   **안경 4-mic PCM(16kHz, s16le, mono) → 서버 STT** 경로가 열린 것입니다.
   남은 것은 STT 엔드포인트(예: Cloudflare Worker + Whisper)뿐이고, 그때는 안경 PCM으로
   같은 5초 침묵 규칙을 돌려 폰 마이크 없이 완전 무인으로 전송할 수 있습니다.

## 알려진 한계

- Web Speech API가 막힌 WebView(iPhone Even 앱)에서는 자동 받아쓰기가 되지 않습니다.
  위 **음성 인식 경로** 참고 — 안경 마이크 테스트로 기기 가능 여부를 먼저 확인하세요.
- G2 화면은 **실기기에서 아직 확인하지 못했습니다.** 브리지가 없으면 폰 화면만으로 동작하고,
  브리지가 있으면 576×288 텍스트 컨테이너를 만들고 `textContainerUpgrade`로 갱신합니다.
- G2 화면 문구는 폰트 호환을 위해 라벨을 영문으로 두었습니다. 메모 본문은 입력한 그대로 표시됩니다.
- 음성 인식은 WebView에 따라 막혀 있을 수 있습니다. 그때는 iOS 키보드의 마이크(받아쓰기)를 쓰세요.
- 전송 성공 여부는 `no-cors` 때문에 브라우저에서 확인할 수 없습니다.
- 5초 자동 꺼짐은 Even 앱 WebView 안에서만 동작합니다(브리지가 없으면 안경 화면 자체가 없음).
  자동으로 꺼진 뒤 다시 보내면 안경 페이지를 새로 만들어 띄웁니다.
- 패키지(`.ehpk`)에는 웹훅 URL이 들어가지 않습니다. 웹훅은 설치 후 폰 화면에서 한 번 입력해 저장합니다.

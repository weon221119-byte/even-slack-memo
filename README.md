# Even G2 Slack 메모 (프로토타입)

Even Realities G2 안경에서 짧은 메모를 슬랙 `#secretary-memo`로 바로 보내는 경량 웹앱입니다.

- 라이브: <https://weon221119-byte.github.io/even-slack-memo/>
- 스택: Vite + TypeScript, `@evenrealities/even_hub_sdk@0.0.16` (CDN 없이 번들에 포함)
- 배포: `main`의 `docs/`가 빌드 결과이고, 그 내용을 `gh-pages` 브랜치 루트로 올려 GitHub Pages가 서빙합니다.

## 쓰는 방법

1. 폰에서 위 라이브 주소를 엽니다. (Even 앱에서 열면 G2 화면도 함께 켜집니다.)
2. **Slack Webhook URL** 칸을 펼쳐 슬랙 Incoming Webhook 주소를 붙여넣고 **저장**을 누릅니다.
   - 주소는 그 폰 브라우저의 `localStorage`(`slack_webhook_url`)에만 저장됩니다.
3. 메모를 입력하거나 **음성 입력 (마이크)** 을 눌러 한국어로 말합니다.
4. **슬랙 #secretary-memo 전송** 을 누릅니다.

G2 화면에는 앱 이름, 웹훅 설정 여부, 마지막 전송 결과와 메모 앞부분이 표시됩니다.
전송이 끝나면 확인 화면(`Sent HH:MM (5s auto-off)`)이 5초 동안 떠 있다가 **자동으로 꺼집니다**.
그 5초 안에 새 메모를 보내거나 안경 화면을 한 번 터치하면 타이머는 취소·재시작되고,
안경 화면을 두 번 터치하면 지금처럼 바로 닫힙니다(이때는 시스템 확인 창이 뜽니다).

## Even Hub 매니페스트 · 패키징

G2 안경에서 실제로 돌리려면 Even Hub 앱으로 패키징해야 합니다. 이 저장소에는 그에 필요한 것이 들어 있습니다.

- `app.json` — Even Hub 매니페스트 (`package_id: com.wonjiheon.slackmemo`, `edition: 202601`, `min_sdk_version: 0.0.16`)
  - `network` 권한 화이트리스트: `https://hooks.slack.com` (슬랙 전송에 필요)
  - `phone-microphone` 권한: 폰 음성 입력(받아쓰기)에 필요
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
npm test         # 5초 자동 꺼짐 로직 검사 (가짜 브리지, 실기기 불필요)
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
| `src/main.ts` | 화면 조립, 전송/음성/기록 처리 |
| `src/glasses.ts` | Even Hub 브리지 연결, 576x288 텍스트 컨테이너 생성·갱신 |
| `src/slack.ts` | 웹훅 검증과 `no-cors` 전송 |
| `src/speech.ts` | `SpeechRecognition`(ko-KR) 래퍼, 미지원 시 대체 안내 |
| `src/storage.ts` | `localStorage`에 웹훅·최근 기록 저장 |
| `app.json` | Even Hub 매니페스트 (패키징 필수) |
| `docs/` | 빌드 산출물 (`gh-pages`로 배포되는 내용) |
| `scripts/deploy.sh` | 빌드 후 `gh-pages` 브랜치로 퍼블리시 (`gud/` 보존) |
| `test/` | `@evenrealities/even_hub_sdk` 를 가짜로 바꿔 5초 자동 꺼짐을 검사하는 Node 테스트 |

## 알려진 한계

- G2 화면은 **실기기에서 아직 확인하지 못했습니다.** 브리지가 없으면 폰 화면만으로 동작하고,
  브리지가 있으면 576×288 텍스트 컨테이너를 만들고 `textContainerUpgrade`로 갱신합니다.
- G2 화면 문구는 폰트 호환을 위해 라벨을 영문으로 두었습니다. 메모 본문은 입력한 그대로 표시됩니다.
- 음성 인식은 WebView에 따라 막혀 있을 수 있습니다. 그때는 iOS 키보드의 마이크(받아쓰기)를 쓰세요.
- 전송 성공 여부는 `no-cors` 때문에 브라우저에서 확인할 수 없습니다.
- 5초 자동 꺼짐은 Even 앱 WebView 안에서만 동작합니다(브리지가 없으면 안경 화면 자체가 없음).
  자동으로 꺼진 뒤 다시 보내면 안경 페이지를 새로 만들어 띄웁니다.
- 패키지(`.ehpk`)에는 웹훅 URL이 들어가지 않습니다. 웹훅은 설치 후 폰 화면에서 한 번 입력해 저장합니다.

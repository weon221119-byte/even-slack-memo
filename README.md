# Even G2 Slack 메모 (프로토타입)

Even Realities G2 안경에서 짧은 메모를 슬랙 `#secretary-memo`로 바로 보내는 경량 웹앱입니다.

- 라이브: <https://weon221119-byte.github.io/even-slack-memo/>
- 스택: Vite + TypeScript, `@evenrealities/even_hub_sdk@0.0.16` (CDN 없이 번들에 포함)
- 배포: `main` 브랜치 `docs/` 폴더 → GitHub Pages

## 쓰는 방법

1. 폰에서 위 라이브 주소를 엽니다. (Even 앱에서 열면 G2 화면도 함께 켜집니다.)
2. **Slack Webhook URL** 칸을 펼쳐 슬랙 Incoming Webhook 주소를 붙여넣고 **저장**을 누릅니다.
   - 주소는 그 폰 브라우저의 `localStorage`(`slack_webhook_url`)에만 저장됩니다.
3. 메모를 입력하거나 **음성 입력 (마이크)** 을 눌러 한국어로 말합니다.
4. **슬랙 #secretary-memo 전송** 을 누릅니다.

G2 화면에는 앱 이름, 웹훅 설정 여부, 마지막 전송 결과와 메모 앞부분이 표시됩니다.
안경 화면을 한 번 터치하면 최신 상태로 다시 그립니다(전송은 다시 하지 않습니다).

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
```

`npm run build` 결과가 `docs/`에 나오고, 그 폴더가 그대로 GitHub Pages에 올라갑니다.
`base: './'` 이므로 `/even-slack-memo/` 같은 하위 경로와 일반 브라우저에서도 동작합니다.

## 파일

| 경로 | 역할 |
| --- | --- |
| `src/main.ts` | 화면 조립, 전송/음성/기록 처리 |
| `src/glasses.ts` | Even Hub 브리지 연결, 576x288 텍스트 컨테이너 생성·갱신 |
| `src/slack.ts` | 웹훅 검증과 `no-cors` 전송 |
| `src/speech.ts` | `SpeechRecognition`(ko-KR) 래퍼, 미지원 시 대체 안내 |
| `src/storage.ts` | `localStorage`에 웹훅·최근 기록 저장 |
| `docs/` | 빌드 산출물 (GitHub Pages 소스) |

## 알려진 한계

- G2 화면 문구는 폰트 호환을 위해 라벨을 영문으로 두었습니다. 메모 본문은 입력한 그대로 표시됩니다.
- 음성 인식은 WebView에 따라 막혀 있을 수 있습니다. 그때는 iOS 키보드의 마이크(받아쓰기)를 쓰세요.
- 전송 성공 여부는 `no-cors` 때문에 브라우저에서 확인할 수 없습니다.

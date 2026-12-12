# 좌석 위치 공유 사이트

저장된 층별 도면으로 좌석마다 1200 × 1200 PNG 한 장을 만듭니다. `/s/5N61`처럼 공유한 주소의 카카오톡 미리보기와 본문에서 같은 이미지를 씁니다. 본문에서 모바일은 두 손가락으로, PC는 휠이나 클릭으로 확대할 수 있습니다.

Node.js 22 이상과 Playwright Chromium이 있는 환경에서 저장소 루트에서 실행합니다.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node share/build.mjs --origin https://seat-location-map.web.app --out share/public
npx firebase-tools deploy --config share/firebase.json --project vivaca-seat-finder-v2 --only hosting
```

기본 입력은 Firestore에서 읽은 2~9층 도면입니다. 확인한 백업을 쓰려면 마지막 명령에 `--snapshot <백업.json>`을 추가합니다. 백업은 층별 체크섬과 좌석 수를 확인하고, 두 입력 방식 모두 원본 번호와 렌더링에 사용한 번호를 대조합니다. 완료된 빌드만 출력 경로에 놓으므로 매번 새 폴더나 빈 폴더를 지정합니다.

별도 Playwright 설치 경로를 쓰는 환경에서는 `PLAYWRIGHT_MODULE`에 모듈 경로를, `PLAYWRIGHT_CHROMIUM_EXECUTABLE`에 Chromium 실행 파일을 지정할 수 있습니다. Linux CI에 브라우저 시스템 라이브러리가 없으면 `npx playwright install --with-deps chromium`을 사용합니다. 한글 표기를 위해 CI 이미지에 CJK 글꼴(예: Ubuntu의 `fonts-noto-cjk`)을 설치합니다.

공유 링크의 `v`는 복사할 당시의 층 도면 버전입니다. 이미지 배포 이후에 수정한 층이나 새 번호로 공유하면, 받는 사람의 브라우저에서 해당 층을 한 번 읽어 최신 이미지 한 장을 그립니다. 카카오톡 대화방의 미리보기 이미지는 공유 사이트를 다시 빌드·배포할 때 갱신됩니다.

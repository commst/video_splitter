# Video Splitter

캠코더와 휴대폰으로 찍은 큰 동영상을 여러 구간으로 나눠 저장하는 Windows 11용 프로그램입니다.

- 재생하면서 시작과 종료를 표시해 구간을 여러 개 만듭니다.
- 구간마다 페이드 인/아웃과 제목 화면을 넣습니다.
- 제목 화면과 페이드가 들어간 몇 초만 새로 인코딩하고, 나머지는 원본 화질 그대로 복사합니다.

## 단축키

| 키 | 동작 |
|---|---|
| 스페이스바 | 재생, 일시정지 |
| I / O | 시작 표시 / 종료 표시 |
| ← / → | 5초 뒤로 / 앞으로 |
| , / . | 이전 / 다음 프레임 |
| Ctrl+Z | 실행 취소 |
| Ctrl+O | 파일 열기 |

## 알아둘 점

- 원본을 그대로 이어 붙일 수 있는 형식은 H.264와 HEVC(H.265)입니다. 그 밖의 형식이나 일부 녹화 방식(open GOP)은 구간 전체를 고화질로 새로 인코딩하며, 저장이 끝나면 그 사실을 알려줍니다.
- 바로 재생할 수 없는 형식은 재생용 사본을 먼저 만듭니다. 저장할 때는 원본을 사용합니다.
- 나누던 구간은 자동으로 기억해서 같은 파일을 다시 열면 이어서 작업할 수 있습니다.

## 개발

```
npm install
npm run fetch-ffmpeg   # Windows용 ffmpeg 내려받기
npm start
npm test               # 영상 처리 시험
npm run test:app       # 화면 시험
npm run dist           # Windows 설치 파일 만들기
```

영상 처리는 `src/engine`, 화면은 `src/renderer`, 창과 파일 다루기는 `src/main`에 있습니다. 처음 정한 내용은 [요구사항](docs/requirements.md)과 [UI 시안](design/mockup)에 있습니다.

프로그램에 함께 들어가는 [ffmpeg](https://ffmpeg.org)는 GPL, 글꼴은 SIL Open Font License를 따릅니다.

# 영상 두 편

지금 쓰는 판
- 데모 영상(8판, 앱 광고 톤, 밝은 물빛 바탕): 틀 `film3.js`, 장면 `demo4.js`, 화면 `film3.html`, 소리 `sound3.py`(100BPM). `FILM=film3 SOUND=sound3.py OUT=alje-demo-v8 node video/render2.cjs full 30`
  색 띠가 쓸며 장면을 넘기고, 글은 줄마다 밀려 올라오고, 갈매기와 배, 서류, 뱃길이 차례로 들어온다. 번쩍임과 튀는 자막은 없다.
  6판부터 폰 화면이 실제 앱처럼 움직인다. 손끝은 앞 누름 자리에서 곡선으로 와서 누르기 전 살짝 들리고, 누른 단추는 눌렸다가 스프링으로 돌아오며 물결이 번진다.
  화면 전환은 종류마다 다르다. 다음 화면은 오른쪽에서 밀려 들어오고(0.3초), 시트는 아래에서 올라오며 뒤 화면이 물러나고(0.34초), 같은 화면 안 이동은 스크롤로, 탭 전환은 짧은 페이드로 바꾼다.
  성공하면 폰 테두리에 초록 빛이 한 번 돌고, 거절되면 폰이 한 번 흔들리며 붉은 빛이 돈다. 이 손끝과 누름은 자동 녹화를 꾸민 것이다(사람이 누른 녹화가 아니다).
- 피칭 영상(7판, 같은 틀과 앱 움직임, 부산 바다의 쿨톤): 장면 `pitch3.js`, 화면 `film3p.html`(window.THEME='busan'). `FILM=film3p SOUND=sound3.py OUT=alje-pitch-v7 node video/render2.cjs full 30`
  연한 하늘색 바탕과 쨍한 파랑만 쓴다. 끝에서 둘째 장면은 저녁의 부산항(부산항대교와 컨테이너 부두) 사진을 화면 전체에 깐다.
- 7판(데모), 6판(피칭)부터 갈매기, 컨테이너선, 세 겹 물결을 코드로 그린다(`film3.js`의 drawGull, shipSvg, WAVES). 확대 상자는 안쪽 여백을 둔다.
- 진한 청록 바탕의 앞 판(데모 4판, 피칭 3판)은 화면 틀 `film3-dark.html.bak`으로 남겨 두었다
- 피칭 영상 2판(차분한 톤, 쓰지 않음): 틀 `film2.js`, 장면 `pitch.js`, 화면 `film2p.html`
- 데모 영상 3판(차분한 톤, 쓰지 않음): 장면 `demo.js`, 화면 `film2.html`. `FILM=film2 SOUND=sound2.py OUT=alje-demo-v3 node video/render2.cjs full 30`
- 피칭 영상: 장면 `pitch.js`, 화면 `film2p.html`. `FILM=film2p SOUND=sound2.py OUT=alje-pitch-v2 node video/render2.cjs full 30`
- 대표 장면만 보기: `FILM=film2 node video/render2.cjs sheet 3,30,80`
- 소리: `sound2.py`가 코드로 만든다(저작권 있는 음원 없음).
- 사진: `img/NN.jpg`와 `img/credits.json`(저장소에 넣지 않는다). 출처는 영상 끝의 출처 화면(type 'cred', 3초)에 모아 나온다.

아래는 2판(`film.js`, `render.cjs`)의 설명이고 장면 찍는 법(1~3)은 지금도 같다.

시간으로만 움직이는 HTML 한 장을 프레임마다 찍어 mp4로 묶는다.

1. 앱을 로컬 검증기와 함께 띄운다: `cd app && npm run reset && npm start`
2. 휴대폰 크기로 장면을 찍는다: `node video/cap.cjs` 다음에 `node video/cap_p.cjs`
3. 찍은 png를 jpg로 바꾼다: `for f in video/caps/*.png; do ffmpeg -y -i "$f" -q:v 2 "${f%.png}.jpg"; done`
4. 대표 장면 확인: `node video/render.cjs sheet`
5. 전체: `node video/render.cjs full 30` (결과 `video/alje-demo.mp4`)

그림 자리 11장은 `video/img/01.jpg` 부터 `11.jpg`로 넣으면 자리 표시 그림을 대신한다. 목록은 `그림자리.md`.
화면의 거래는 합성 자료이고, 앱 화면은 자동 재생이다.

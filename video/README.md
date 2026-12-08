# 데모 영상

시간으로만 움직이는 HTML 한 장을 프레임마다 찍어 mp4로 묶는다.

1. 앱을 로컬 검증기와 함께 띄운다: `cd app && npm run reset && npm start`
2. 휴대폰 크기로 장면을 찍는다: `node video/cap.cjs` 다음에 `node video/cap_p.cjs`
3. 찍은 png를 jpg로 바꾼다: `for f in video/caps/*.png; do ffmpeg -y -i "$f" -q:v 2 "${f%.png}.jpg"; done`
4. 대표 장면 확인: `node video/render.cjs sheet`
5. 전체: `node video/render.cjs full 30` (결과 `video/alje-demo.mp4`)

그림 자리 11장은 `video/img/01.jpg` 부터 `11.jpg`로 넣으면 자리 표시 그림을 대신한다. 목록은 `그림자리.md`.
화면의 거래는 합성 자료이고, 앱 화면은 자동 재생이다.

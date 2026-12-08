import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// 한글 글꼴은 글자 범위(unicode-range)로 잘게 나뉜 파일이라 화면에 나온 글자의 조각만 받는다. 모두 이 앱 안에 들어 있다(외부 CDN 없음)
import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/600.css';
import '@fontsource/ibm-plex-sans-kr/700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '@fontsource/noto-sans-kr/400.css';
import '@fontsource/noto-sans-kr/500.css';
import '@fontsource/noto-sans-kr/600.css';
import '@fontsource/noto-sans-kr/700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import './styles/app.css';
import './styles/v3.css';
import { App } from './App';
import { installWalletBridge } from './lib/walletBridge';
// 낮의 광안대교 판: 색, 글꼴, 단추, 아래 탭을 마지막에 덮어쓴다
import './styles/mint.css';
import './styles/m-supplier.css';
import './styles/m-attestor.css';
import './styles/m-operator.css';
import './styles/webframe.css';
import { WebFrame, isFramed, mountBackPill } from './WebFrame';

// 지갑 서명 모드(기본은 꺼짐): /api 호출에 지갑 머리글을 붙이고 서버의 서명 요청을 지갑에 넘긴다
installWalletBridge();

// 넓은 화면은 기본으로 휴대폰 앱 화면 그대로를 띄운다(웹과 앱이 같다). 너비가 860px 선을 넘나들면 다시 연다
const framed = isFramed();
try { window.matchMedia('(min-width: 861px)').addEventListener('change', () => { if (window.self === window.top && !window.navigator.webdriver) location.reload(); }); } catch { /* 옛 브라우저는 그대로 둔다 */ }
if (!framed) mountBackPill();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {framed ? <WebFrame /> : <App />}
  </StrictMode>,
);

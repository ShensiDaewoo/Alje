// R43: 회백색 바탕, 검정 + 로열 블루 굵은 제목, 위쪽 머리줄, 파란 알약 꼬리표, 핵심어만 파랗게, 흰 둥근 카드, 파란 띠, 화살표 단계
const { bars } = require('./common.cjs');

const css = `
.s{--bg:#F2F3F7;--blue:#1E44E0;--blue-l:#B9C6F8;--ink:#17181C;--mute:#646874;--line:#D3D6DE;
  background:linear-gradient(180deg,#F6F7FA,#ECEEF3);color:var(--ink);font-family:"Pretendard",sans-serif;word-break:keep-all}
.head{position:absolute;left:64px;right:64px;top:50px;display:flex;align-items:center;gap:24px;font-size:16px;font-weight:600;color:var(--mute);letter-spacing:.04em}
.head .logo{font-size:21px;font-weight:900;color:var(--ink);letter-spacing:0}
.head .logo i{font-style:normal;color:var(--blue)}
.head .ln{flex:1;height:1px;background:var(--line)}
.tagrow{position:absolute;left:64px;top:104px;display:flex;align-items:center;gap:14px}
.pill{background:var(--blue);color:#fff;border-radius:99px;padding:7px 18px;font-size:16px;font-weight:700}
.tagrow span.l{font-size:17px;font-weight:700;color:var(--blue)}
h2{margin:0;font-size:46px;font-weight:800;letter-spacing:-.025em;line-height:1.28}
h2 em{font-style:normal;color:var(--blue)}
p{margin:0}
.t{font-size:21px;line-height:1.6}
.k{font-size:18px;line-height:1.5;color:var(--mute)}
.card{position:absolute;background:#fff;border-radius:20px;box-shadow:0 10px 30px rgba(40,52,90,.08)}
.band{position:absolute;left:64px;right:64px;border-radius:14px;background:var(--blue);color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;font-size:21px;font-weight:600}
.ax{font-size:17px;fill:var(--mute);font-family:"Pretendard";font-weight:500}
.mini{position:absolute;background:#fff;border-radius:16px;box-shadow:0 8px 24px rgba(40,52,90,.07);padding:24px 28px}
.mini .n{font-size:54px;font-weight:800;letter-spacing:-.03em;line-height:1;margin-top:10px}
.mini .n small{font-size:24px}
.chev{position:absolute;top:300px;height:64px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:21px;font-weight:700;clip-path:polygon(0 0,calc(100% - 26px) 0,100% 50%,calc(100% - 26px) 100%,0 100%,26px 50%)}
.stepc{position:absolute;top:388px;height:318px;padding:30px 30px}
.stepc b{font-size:20px;font-weight:700;display:block;color:var(--mute)}
.stepc .v{font-size:44px;font-weight:800;letter-spacing:-.03em;margin:12px 0 4px;line-height:1.15}
.stepc code{font-family:"IBM Plex Mono";font-size:16.5px;font-weight:600;color:var(--blue)}
.foot{position:absolute;left:64px;right:64px;bottom:28px;display:flex;justify-content:space-between;font-size:15px;color:var(--mute)}
`;
const head = r => `<div class="head"><span class="logo"><i>알제</i> ALJE</span><span class="ln"></span><span>${r}</span></div>`;
const ico = [
  `<path d="M-13 -17 H7 L15 -9 V17 H-13 Z M7 -17 V-9 H15 M-7 -2 H9 M-7 6 H9" fill="none" stroke="#fff" stroke-width="3"/>`,
  `<path d="M-16 -12 H16 M-16 0 H16 M-16 12 H4" fill="none" stroke="#fff" stroke-width="3.4"/><circle cx="13" cy="12" r="3.4" fill="#fff"/>`,
  `<path d="M-16 14 V2 M-5 14 V-6 M6 14 V-12 M17 14 V-18" fill="none" stroke="#fff" stroke-width="5"/>`,
];

function cover() {
  const pil = (x, h, i, t) => `<div style="position:absolute;left:${x}px;bottom:0;width:176px;height:${h}px;border-radius:26px 26px 0 0;background:linear-gradient(180deg,#fff 0%,#fff 62%,rgba(255,255,255,0) 100%);box-shadow:0 -6px 30px rgba(40,52,90,.07)">
    <svg width="176" height="250" viewBox="-88 -70 176 250" style="display:block"><circle r="44" fill="var(--blue)"/>${ico[i]}
    <circle cy="92" r="8" fill="var(--blue)"/><circle cy="124" r="8" fill="#8FA2F0"/><circle cy="156" r="8" fill="#D3DAF8"/></svg>
    <div style="text-align:center;font-size:21px;font-weight:800;margin-top:8px">${t}</div></div>`;
  return `<section class="s">
  ${head('BUSAN RWA 트랙&emsp;&emsp;프로젝트 소개서')}
  <div style="position:absolute;left:96px;top:196px">
    <p style="font-size:38px;font-weight:600;letter-spacing:-.02em">부산항 납품 채권의 증빙과 온체인 기록</p>
    <h1 style="margin:18px 0 0;font-size:180px;font-weight:900;letter-spacing:-.045em;line-height:1">알제<br><span style="color:var(--blue)">ALJE</span></h1>
    <p style="margin-top:40px;font-size:24px;font-weight:600;letter-spacing:-.01em;line-height:1;display:flex;align-items:center;gap:16px;color:var(--ink);font-family:Pretendard,Hanja"><span style="font-family:Hanja,Pretendard;font-weight:700;font-size:20px;line-height:1;color:#fff;background:var(--blue);border-radius:8px;padding:9px 12px 9px 14px;letter-spacing:.14em">斡濟</span><span>거대한 해류와 물줄기(濟)를 자유자재로 조종하고 이끈다</span></p>
  </div>
  <p class="t" style="position:absolute;left:96px;bottom:80px;width:700px;color:var(--mute)">세관 적재허가서 한 장에서 시작합니다. 화면의 거래는 합성 자료이고, 입항 기록은 공개된 실제 자료입니다.</p>
  ${pil(960, 460, 0, '적재허가서')}${pil(1160, 600, 1, '송장')}${pil(1360, 740, 2, '입금일')}
  </section>`;
}

function problem() {
  const W = 690, H = 300;
  const b = bars({ w: W, h: H, gap: 7, r: 5, fill: (i, hr) => hr < 24 ? 'var(--blue)' : 'var(--blue-l)' });
  const mx = b.x(20);
  const ticks = [0, 24, 48, 72, 96].map(t => `<text class="ax" x="${t === 0 ? 0 : b.x(t)}" y="${H + 32}" text-anchor="${t === 0 ? 'start' : t === 96 ? 'end' : 'middle'}">${t}${t === 96 ? '시간' : ''}</text>`).join('');
  return `<section class="s">
  ${head('PORT-MIS 실제 집계&emsp;&emsp;02 / 13')}
  <div class="tagrow"><span class="pill">Problem</span><span class="l">문제</span></div>
  <div style="position:absolute;left:64px;top:160px;width:660px">
    <h2>배는 <em>하루 안팎</em>에 떠나고,<br>돈은 <em>나중에</em> 받습니다</h2>
    <p class="t" style="margin-top:30px">선용품 업체는 그사이에 물건을 싣고, 대금은 배가 떠난 뒤에 받습니다.</p>
    <p class="k" style="margin-top:20px">최근 12개월 출항이 기록된 부산항 외항선 22,058건의 체류 시간입니다. 해양수산부 PORT-MIS 공개 기록을 직접 집계했고, 96시간을 넘는 1,712건은 그리지 않았습니다.</p>
  </div>
  <div class="mini" style="left:64px;top:560px;width:316px;height:164px"><p class="k" style="font-weight:700;color:var(--ink)">24시간 안에 출항</p><div class="n" style="color:var(--blue)">59.1<small>%</small></div></div>
  <div class="mini" style="left:408px;top:560px;width:316px;height:164px"><p class="k" style="font-weight:700;color:var(--ink)">48시간 안에 출항</p><div class="n">84.0<small>%</small></div></div>
  <div class="card" style="left:772px;top:150px;width:764px;height:574px;padding:40px 38px 0">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:22px">부산항 외항선이 머문 시간</b><span class="k">4시간 단위</span></div>
    <svg width="${W}" height="${H + 110}" viewBox="0 -70 ${W} ${H + 110}" style="overflow:visible;margin-top:8px">
      <line x1="0" x2="${W}" y1="${H}" y2="${H}" stroke="var(--line)" stroke-width="2"/>
      ${b.svg}${ticks}
      <line x1="${mx}" x2="${mx}" y1="-30" y2="${H}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="2 5"/>
      <rect x="${mx + 14}" y="-52" width="160" height="42" rx="21" fill="var(--ink)"/>
      <text x="${mx + 94}" y="-24" text-anchor="middle" style="font-family:Pretendard;font-size:19px;font-weight:700;fill:#fff">중앙값 20시간</text>
    </svg>
  </div>
  <div class="band" style="bottom:66px;height:76px">그 거래의 증빙은 업체 서랍 속 세관 적재허가서이고, 부산항만공사도 업체 실적을 그 허가서로만 인정합니다.</div>
  <div class="foot"><span>알제 ALJE</span><span>부산 블록체인 해커톤 2026</span></div>
  </section>`;
}

function scene() {
  const xs = [64, 436, 808, 1180], w = 356;
  const ch = (i, t, bg) => `<div class="chev" style="left:${xs[i]}px;width:${w + 14}px;background:${bg}">${t}</div>`;
  const sc = (i, b, v, body) => `<div class="card stepc" style="left:${xs[i]}px;width:${w}px"><b>${b}</b><div class="v">${v}</div>${body}</div>`;
  return `<section class="s">
  ${head('거래는 합성 자료&emsp;&emsp;06 / 13')}
  <div class="tagrow"><span class="pill">Scene 1</span><span class="l">허가서</span></div>
  <div style="position:absolute;left:64px;top:160px;right:64px;display:flex;justify-content:space-between;align-items:flex-end">
    <h2>허가서 <em>금액합계</em>를 넘는 줄은<br>프로그램이 <em>거절</em>합니다</h2>
    <p class="k" style="width:430px;text-align:right">허가서 한 장에 돈 낼 회사가 다른<br>송장 두 장을 올립니다.</p>
  </div>
  ${ch(0, '허가서 등록', '#0F1E66')}${ch(1, '발주 회사 A 매입', 'var(--blue)')}${ch(2, '외국 법인 B 매입', 'var(--blue)')}${ch(3, '넘는 줄 거절', 'var(--ink)')}
  ${sc(0, '금액합계', '8,000 <span style="font-size:26px">USD</span>', `<p class="k" style="margin-top:14px">선박용품 적재허가서, 합성 예시</p>
     <div style="display:flex;gap:4px;height:26px;margin-top:22px"><i style="flex:4.8;background:var(--blue);border-radius:6px 0 0 6px"></i><i style="flex:3.2;background:var(--blue-l);border-radius:0 6px 6px 0"></i></div>
     <p class="k" style="margin-top:10px;display:flex;justify-content:space-between"><span>A 4,800</span><span>B 3,200</span></p>`)}
  ${sc(1, '발주 회사 A', '4,800<span style="color:var(--line);padding:0 8px">→</span><span style="color:var(--blue)">3,360</span>', `<p class="k" style="margin-top:14px">70% 선지급, 수수료 1.2%</p>`)}
  ${sc(2, '외국 법인 B', '3,200<span style="color:var(--line);padding:0 8px">→</span><span style="color:var(--blue)">2,240</span>', `<p class="k" style="margin-top:14px">70% 선지급, 수수료 1.2%</p>`)}
  ${sc(3, '합계를 넘는 줄', '+1,000', `<p class="k" style="margin-top:14px">올라가지 않습니다</p><p style="margin-top:14px"><code>PermitOverAllocated</code></p><p class="k" style="margin-top:14px">같은 줄을 다시 올려도 거절</p><p style="margin-top:6px"><code>NoteExists</code></p>`)}
  <div class="band" style="bottom:66px;height:76px;font-size:19px">배는 공개 입항 기록의 실제 한 척(부산 신항 컨테이너선, 체류 21.9시간)이고 거래는 합성입니다.</div>
  <div class="foot"><span>알제 ALJE</span><span>부산 블록체인 해커톤 2026</span></div>
  </section>`;
}

module.exports = { id: 'R43', css, slides: [cover(), problem(), scene()] };

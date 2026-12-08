// R42: 아주 밝은 푸른 회색 바탕, 도드라진 흰 둥근 사각형, 진한 남색 굵은 제목, 번호 배지 + 장 제목, 남색 띠
const { bars } = require('./common.cjs');

const css = `
.s{--bg:#E9EDF2;--navy:#143A78;--navy-d:#0C2450;--blue:#2F6FE0;--ink:#1B2433;--mute:#5B6678;--soft:#C9D2DE;
  background:linear-gradient(135deg,#F1F4F8 0%,#E4E9F0 100%);color:var(--ink);font-family:"Pretendard",sans-serif;word-break:keep-all}
.raise{position:absolute;border-radius:34px;background:linear-gradient(145deg,#F6F8FB,#E6EBF1);box-shadow:18px 18px 40px rgba(163,177,198,.55),-16px -16px 36px rgba(255,255,255,.95)}
.card{position:absolute;border-radius:22px;background:#F7F9FC;box-shadow:10px 10px 26px rgba(163,177,198,.45),-10px -10px 24px rgba(255,255,255,.95)}
.hdr{position:absolute;left:64px;top:52px;display:flex;align-items:center;gap:18px}
.badge{width:52px;height:52px;border-radius:10px;background:var(--navy);color:#fff;font-weight:700;font-size:22px;display:flex;align-items:center;justify-content:center}
.hdr b{font-size:30px;font-weight:700;color:var(--ink)}
.kind{position:absolute;right:64px;top:66px;font-size:17px;color:var(--mute)}
h2{margin:0;font-size:40px;font-weight:800;letter-spacing:-.02em;line-height:1.3;color:var(--navy)}
p{margin:0}
.t{font-size:21px;line-height:1.6;color:var(--ink)}
.k{font-size:18px;line-height:1.5;color:var(--mute)}
.band{position:absolute;left:64px;right:64px;border-radius:12px;background:var(--navy);color:#fff;font-size:20px;font-weight:500;display:flex;align-items:center;justify-content:center;text-align:center}
.ax{font-size:17px;fill:var(--mute);font-family:"Pretendard";font-weight:500}
.stat{display:flex;align-items:center;gap:20px}
.stat .chip{flex:none;width:150px;height:44px;border-radius:8px;background:var(--navy);color:#fff;font-size:18px;font-weight:600;display:flex;align-items:center;justify-content:center}
.stat .n{font-size:46px;font-weight:800;letter-spacing:-.03em;color:var(--navy);line-height:1}
.stat .n small{font-size:22px;font-weight:700}
.row{position:absolute;left:64px;right:64px;height:128px;display:flex;gap:22px}
.row .lab{flex:none;width:250px;border-radius:14px;color:#fff;font-size:22px;font-weight:700;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.35;text-align:center}
.row .lab small{font-size:17px;font-weight:500;opacity:.85}
.row .body{flex:1;border-radius:14px;background:#F7F9FC;box-shadow:8px 8px 20px rgba(163,177,198,.4),-8px -8px 20px rgba(255,255,255,.95);display:flex;align-items:center;padding:0 36px;gap:36px}
.row .v{font-size:44px;font-weight:800;letter-spacing:-.03em;color:var(--navy);width:330px;white-space:nowrap}
.row .v i{font-style:normal;color:var(--soft);padding:0 10px}
.row code{font-family:"IBM Plex Mono";font-size:19px;font-weight:600;color:var(--navy)}
`;

function cover() {
  return `<section class="s">
  <div style="position:absolute;right:72px;top:60px;font-size:20px;font-weight:800;color:var(--navy-d);letter-spacing:.02em">알제 ALJE</div>
  <div class="raise" style="right:230px;top:300px;width:340px;height:340px;border-radius:64px"></div>
  <div class="raise" style="right:640px;top:650px;width:150px;height:150px;border-radius:30px"></div>
  <div class="raise" style="right:150px;top:800px;width:70px;height:70px;border-radius:16px"></div>
  <div style="position:absolute;left:120px;top:190px">
    <div style="position:relative;display:inline-block">
      <h1 style="margin:0;font-size:210px;font-weight:800;letter-spacing:-.04em;line-height:1;background:linear-gradient(120deg,#1F58B0 0%,#0C2450 70%);-webkit-background-clip:text;color:transparent">알제</h1>
      <i style="position:absolute;right:-46px;top:-6px;width:30px;height:30px;border-radius:5px;background:var(--blue)"></i>
    </div>
    <p style="font-size:50px;font-weight:300;margin-top:26px;letter-spacing:-.02em;color:var(--ink)">부산항 납품 채권의 <b style="font-weight:800">증빙과 온체인 기록</b></p>
    <p style="margin-top:40px;font-size:24px;font-weight:600;letter-spacing:-.01em;line-height:1;display:flex;align-items:center;gap:16px;color:var(--ink);font-family:Pretendard,Hanja"><span style="font-family:Hanja,Pretendard;font-weight:700;font-size:20px;line-height:1;color:#fff;background:var(--navy-d);border-radius:8px;padding:9px 12px 9px 14px;letter-spacing:.14em">斡濟</span><span>거대한 해류와 물줄기(濟)를 자유자재로 조종하고 이끈다</span></p>
  </div>
  <div style="position:absolute;left:120px;bottom:96px;width:760px">
    <p style="font-size:22px;font-weight:800;color:var(--navy-d)">부산 블록체인 해커톤 2026, Busan RWA 트랙</p>
    <p class="k" style="margin-top:14px;font-size:20px">세관 적재허가서 한 장에서 시작합니다.<br>화면의 거래는 합성 자료이고, 입항 기록은 공개된 실제 자료입니다.</p>
  </div></section>`;
}

function problem() {
  const W = 760, H = 330;
  const b = bars({ w: W, h: H, gap: 8, r: 4, fill: (i, hr) => hr < 24 ? 'var(--navy)' : '#8FB0E6' });
  const mx = b.x(20);
  const ticks = [0, 24, 48, 72, 96].map(t => `<text class="ax" x="${t === 0 ? 0 : b.x(t)}" y="${H + 32}" text-anchor="${t === 0 ? 'start' : t === 96 ? 'end' : 'middle'}">${t}${t === 96 ? '시간' : ''}</text>`).join('');
  return `<section class="s">
  <div class="hdr"><span class="badge">02</span><b>문제</b></div><span class="kind">PORT-MIS 실제 집계</span>
  <div style="position:absolute;left:0;right:0;top:140px;text-align:center">
    <h2>배는 하루 안팎에 떠나고, 돈은 나중에 받습니다</h2>
    <p class="t" style="margin-top:14px">선용품 업체는 그사이에 물건을 싣고, 대금은 배가 떠난 뒤에 받습니다.</p>
  </div>
  <div class="card" style="left:64px;top:290px;width:880px;height:480px;padding:64px 60px 0">
    <svg width="${W}" height="${H + 50}" viewBox="0 0 ${W} ${H + 50}" style="overflow:visible">
      <line x1="0" x2="${W}" y1="${H}" y2="${H}" stroke="var(--soft)" stroke-width="2"/>
      ${b.svg}${ticks}
      <line x1="${mx}" x2="${mx + 150}" y1="40" y2="16" stroke="var(--blue)" stroke-width="2"/>
      <circle cx="${mx + 206}" cy="0" r="58" fill="var(--blue)"/>
      <text x="${mx + 206}" y="-6" text-anchor="middle" style="font-family:Pretendard;font-size:18px;font-weight:600;fill:#fff">중앙값</text>
      <text x="${mx + 206}" y="24" text-anchor="middle" style="font-family:Pretendard;font-size:26px;font-weight:800;fill:#fff">20시간</text>
    </svg>
  </div>
  <div style="position:absolute;left:1000px;top:300px;width:536px;display:flex;flex-direction:column;gap:34px">
    <div class="stat"><span class="chip">집계한 입항</span><span class="n">22,058<small>건</small></span></div>
    <div style="height:1px;background:var(--soft)"></div>
    <div class="stat"><span class="chip">24시간 안</span><span class="n">59.1<small>%</small></span></div>
    <div style="height:1px;background:var(--soft)"></div>
    <div class="stat"><span class="chip">48시간 안</span><span class="n">84.0<small>%</small></span></div>
    <div style="height:1px;background:var(--soft)"></div>
    <p class="k">최근 12개월, 출항이 기록된 부산항 외항선. 해양수산부 PORT-MIS 공개 기록을 직접 집계했고 96시간을 넘는 1,712건은 그리지 않았습니다.</p>
  </div>
  <div class="band" style="bottom:52px;height:60px">그 거래의 증빙은 업체 서랍 속 세관 적재허가서이고, 부산항만공사도 업체 실적을 그 허가서로만 인정합니다.</div>
  </section>`;
}

function scene() {
  const row = (y, bg, lab, sub, v, txt) => `<div class="row" style="top:${y}px"><div class="lab" style="background:${bg}">${lab}<small>${sub}</small></div><div class="body"><div class="v">${v}</div><div class="t">${txt}</div></div></div>`;
  return `<section class="s">
  <div class="hdr"><span class="badge">06</span><b>장면 1, 허가서</b></div><span class="kind">거래는 합성 자료</span>
  <div style="position:absolute;left:64px;top:136px;right:64px;display:flex;align-items:baseline;justify-content:space-between">
    <h2>허가서 금액합계를 넘는 줄은 프로그램이 거절합니다</h2>
  </div>
  <div style="position:absolute;left:64px;right:64px;top:216px;height:74px;display:flex;gap:8px;font-size:21px;font-weight:700;color:#fff">
    <div style="flex:4.8;background:var(--navy-d);border-radius:10px 0 0 10px;display:flex;align-items:center;padding-left:28px">A 4,800 (60%)</div>
    <div style="flex:3.2;background:var(--navy);display:flex;align-items:center;padding-left:28px">B 3,200 (40%)</div>
    <div style="flex:1;border:2px dashed var(--mute);border-radius:0 10px 10px 0;color:var(--mute);display:flex;align-items:center;justify-content:center;font-size:19px">+1,000</div>
  </div>
  <p class="k" style="position:absolute;left:64px;top:300px">금액합계 8,000 USD, 허가서 한 장에 돈 낼 회사가 다른 송장 두 장</p>
  ${row(346, '#7C8AA0', '첫째 줄', '발주 회사 A', '4,800<i>→</i>3,360', '70% 선지급, 수수료 1.2%')}
  ${row(490, 'var(--navy)', '둘째 줄', '외국 법인 B', '3,200<i>→</i>2,240', '70% 선지급, 수수료 1.2%')}
  ${row(634, 'var(--navy-d)', '셋째 줄', '합계를 넘는 줄', '+1,000 거절', '<code>PermitOverAllocated</code>, 같은 줄을 다시 올리면 <code>NoteExists</code>')}
  <div class="band" style="bottom:44px;height:56px;font-size:18px">배는 공개 입항 기록의 실제 한 척(부산 신항 컨테이너선, 체류 21.9시간)이고 거래는 합성입니다.</div>
  </section>`;
}

module.exports = { id: 'R42', css, slides: [cover(), problem(), scene()] };

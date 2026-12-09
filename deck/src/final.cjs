// 제출본(알제 1): 앱과 같은 물빛 바탕, 청록과 분홍, 큰 글씨.
// PDF 보기 프로그램마다 그림자와 투명 처리가 깨져 보여서 단색과 얇은 테두리만 쓴다(opacity, rgba, box-shadow 금지).
// 글씨 크기: 제목 68, 카드 제목 30~34, 본문 26~30, 설명 22~24. 그보다 작은 글씨는 쓰지 않는다.
const { bars, arc } = require('./common.cjs');
const APPW = 'img/app-web.png';
const APPM = 'img/app-phone.png';

const css = `
.s{--blue:#2C6C7B;--blue-l:#B5D8DD;--deep:#D7EAED;--rose:#C65174;--rose-l:#F8D3DD;--ink:#14273D;--mute:#566A78;--line:#CADCE0;--tint:#E3F0F2;--edge:#D6E4E7;--grey:#E6EEF0;
  background:#E9F2F4;color:var(--ink);font-family:"Pretendard",sans-serif;word-break:keep-all}
.s p,.s h1,.s h2{margin:0}
.head{position:absolute;left:64px;right:64px;top:36px;height:40px;display:flex;align-items:center;gap:24px;font-size:22px;font-weight:600;color:var(--mute)}
.head .logo{font-size:32px;font-weight:900;color:var(--ink)}
.head .logo i{font-style:normal;color:var(--rose)}
.head .ln{flex:1;height:1px;background:var(--line)}
.tag{position:absolute;left:64px;top:92px;display:flex;align-items:center;gap:18px;font-size:28px;font-weight:700;line-height:1.2;color:var(--rose)}
.tag b{background:var(--rose-l);color:var(--rose);border-radius:99px;padding:11px 28px;font-weight:700}
h2{position:absolute;left:64px;top:164px;font-size:68px;font-weight:800;letter-spacing:-.03em;line-height:1.22;white-space:nowrap}
h2 em{font-style:normal;color:var(--blue)}
.sub{position:absolute;right:64px;font-size:24px;line-height:1.5;color:var(--mute);text-align:right;white-space:nowrap}
.box{position:absolute}
.card{position:absolute;background:#fff;border-radius:22px;border:1px solid var(--edge)}
.band{position:absolute;left:64px;right:64px;height:84px;border-radius:16px;background:var(--rose);color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;font-size:28px;font-weight:600;white-space:nowrap}
.lab{font-size:26px;font-weight:700;color:var(--mute);line-height:1.3}
.cap{font-size:22px;line-height:1.4;color:var(--mute)}
.big{font-weight:800;letter-spacing:-.035em;line-height:1}
.big small{font-size:.4em;font-weight:700;letter-spacing:-.01em;margin-left:6px}
.code{font-family:"IBM Plex Mono";font-weight:600;font-size:22px;color:var(--blue);background:var(--tint);border-radius:8px;padding:5px 12px;white-space:nowrap;line-height:1.3}
.chev{position:absolute;display:flex;align-items:center;justify-content:center;color:#fff;font-size:28px;font-weight:700;clip-path:polygon(0 0,calc(100% - 26px) 0,100% 50%,calc(100% - 26px) 100%,0 100%,26px 50%)}
.ax{font-size:22px;fill:var(--mute);font-family:"Pretendard";font-weight:500}
.nw{white-space:nowrap}
table.q{width:100%;border-collapse:collapse;font-size:26px}
table.q th{font-size:22px;font-weight:700;color:var(--mute);text-align:left;padding:0 12px;height:44px;border-bottom:2px solid var(--line)}
table.q td{padding:0 12px;height:64px;border-bottom:1px solid var(--line);vertical-align:middle;white-space:nowrap}
table.q tr:last-child td{border-bottom:0}
.no{display:inline-flex;width:42px;height:42px;border-radius:50%;background:var(--blue);color:#fff;font-size:20px;font-weight:700;align-items:center;justify-content:center}
.st{display:inline-flex;align-items:center;border-radius:99px;padding:6px 16px;font-size:23px;font-weight:600;white-space:nowrap}
.st.ok{background:var(--tint);color:var(--blue)}
`;
const TOTAL = 13;
const head = (kind, no) => `<div class="head"><span class="logo"><i>알제</i> ALJE</span><span class="ln"></span><span>${kind}</span>${no ? `<span>${no} / ${TOTAL}</span>` : ''}</div>`;
const tag = (en, ko) => `<div class="tag"><b>${en}</b><span>${ko}</span></div>`;
const ok = `<svg width="38" height="38" viewBox="0 0 38 38" style="flex:none"><circle cx="19" cy="19" r="19" fill="#2C6C7B"/><path d="M10.5 19.5 L16.5 25.5 L27.5 13" fill="none" stroke="#fff" stroke-width="3.4"/></svg>`;
const S = (inner) => `<section class="s">${inner}</section>`;
const BAND = 768; // 띠의 위쪽. 아래 여백 48

// 1 표지
function cover() {
  const ico = [
    `<path d="M-13 -17 H7 L15 -9 V17 H-13 Z M7 -17 V-9 H15 M-7 -2 H9 M-7 6 H9" fill="none" stroke="#fff" stroke-width="3"/>`,
    `<path d="M-16 -12 H16 M-16 0 H16 M-16 12 H4" fill="none" stroke="#fff" stroke-width="3.4"/><circle cx="13" cy="12" r="3.4" fill="#fff"/>`,
    `<path d="M-16 14 V2 M-5 14 V-6 M6 14 V-12 M17 14 V-18" fill="none" stroke="#fff" stroke-width="5"/>`,
  ];
  const pil = (x, h, i, t) => `<div class="box" style="left:${x}px;bottom:0;width:176px;height:${h}px;border-radius:28px 28px 0 0;background:#fff;border:1px solid var(--edge);border-bottom:0">
    <svg width="176" height="250" viewBox="-88 -70 176 250" style="display:block"><circle r="44" fill="#2C6C7B"/>${ico[i]}
    <circle cy="92" r="8" fill="#2C6C7B"/><circle cy="124" r="8" fill="#7FB3BC"/><circle cy="156" r="8" fill="#CFE5E8"/></svg>
    <div style="text-align:center;font-size:30px;font-weight:800;margin-top:10px">${t}</div></div>`;
  return S(`${head('Busan RWA 트랙&emsp;&emsp;프로젝트 소개서')}
  <div class="box" style="left:96px;top:124px">
    <p style="font-size:46px;font-weight:600;letter-spacing:-.02em;line-height:1.25" class="nw">부산항 납품 채권의 증빙과 온체인 기록</p>
    <h1 style="margin-top:10px;font-size:172px;font-weight:900;letter-spacing:-.045em;line-height:1">알제<br><span style="color:var(--blue)">ALJE</span></h1>
    <div style="margin-top:34px;display:flex;align-items:flex-start;gap:20px">
      <span style="flex:none;margin-top:4px;font-family:Hanja,Pretendard;font-weight:700;font-size:28px;line-height:1;color:#fff;background:var(--blue);border-radius:10px;padding:10px 14px 10px 17px;letter-spacing:.14em">斡濟</span>
      <p style="font-size:36px;font-weight:600;letter-spacing:-.015em;line-height:1.3;font-family:Pretendard,Hanja" class="nw">거대한 해류와 물줄기(濟)를<br>자유자재로 조종하고 이끈다</p></div>
  </div>
  <p class="box nw" style="left:96px;bottom:52px;font-size:26px;line-height:1.5;color:var(--mute)">세관 적재허가서 한 장에서 시작합니다.<br>화면의 거래는 합성 자료입니다.<br>입항 기록은 공개된 실제 자료입니다.</p>
  ${pil(960, 440, 0, '적재허가서')}${pil(1160, 590, 1, '송장')}${pil(1360, 740, 2, '입금일')}`);
}

// 2 문제
function problem() {
  const W = 596, H = 300;
  const b = bars({ w: W, h: H, gap: 6, r: 5, fill: (i, hr) => hr < 24 ? '#2C6C7B' : '#B5D8DD' });
  const mx = b.x(20);
  const ticks = [0, 24, 48, 72, 96].map(t => `<text class="ax" x="${t === 0 ? 0 : b.x(t)}" y="${H + 36}" text-anchor="${t === 0 ? 'start' : t === 96 ? 'end' : 'middle'}">${t}${t === 96 ? '시간' : ''}</text>`).join('');
  const mini = (x, l, v, c) => `<div class="card" style="left:${x}px;top:362px;width:368px;height:196px;padding:28px 32px"><p class="lab" style="color:var(--ink)">${l}</p><div class="big" style="font-size:96px;margin-top:14px;color:${c}">${v}<small>%</small></div></div>`;
  return S(`${head('PORT-MIS 실제 집계', '02')}${tag('Problem', '문제')}
  <h2>배는 <em>하루 안팎</em>에 떠나고,<br>돈은 <em>나중에</em> 받습니다</h2>
  ${mini(64, '24시간 안에 출항', '59.1', 'var(--blue)')}${mini(456, '48시간 안에 출항', '84.0', 'var(--ink)')}
  <p class="box cap nw" style="left:64px;top:586px;font-size:24px;line-height:1.5">최근 12개월 부산항 외항선 22,058건의 체류 시간입니다.<br>해양수산부 PORT-MIS 공개 기록을 직접 집계했습니다.<br>96시간을 넘는 1,712건은 그리지 않았습니다.</p>
  <div class="card" style="left:868px;top:164px;width:668px;height:568px;padding:34px 36px 0">
    <div style="display:flex;justify-content:space-between;align-items:baseline" class="nw"><b style="font-size:30px">부산항 외항선이 머문 시간</b><span class="cap">4시간 단위</span></div>
    <svg width="${W}" height="${H + 130}" viewBox="0 -84 ${W} ${H + 130}" style="overflow:visible;margin-top:8px">
      <line x1="0" x2="${W}" y1="${H}" y2="${H}" stroke="#CADCE0" stroke-width="2"/>
      ${b.svg}${ticks}
      <line x1="${mx}" x2="${mx}" y1="-34" y2="${H}" stroke="#14273D" stroke-width="2" stroke-dasharray="2 5"/>
      <rect x="${mx + 14}" y="-66" width="218" height="54" rx="27" fill="#14273D"/>
      <text x="${mx + 123}" y="-29" text-anchor="middle" style="font-family:Pretendard;font-size:28px;font-weight:700;fill:#fff">중앙값 20시간</text>
    </svg>
  </div>
  <div class="band" style="top:${BAND}px">그 거래의 증빙은 업체 서랍 속 세관 적재허가서이고, 부산항만공사도 실적을 그 허가서로만 인정합니다.</div>`);
}

// 3 왜 부산항
function why() {
  const R = [
    ['배는 하루 안팎 머물고 떠납니다', '외항선 체류 중앙값 20시간, 해양수산부 공개 기록', '납품 증빙을 적재허가서 한 장으로 바로 남깁니다'],
    ['대금은 배가 떠난 뒤에 받습니다', '돈 낼 곳은 배가 아니라 발주한 회사입니다', '돈 낼 회사별로 받을 돈과 수금을 추적합니다'],
    ['실적은 적재허가서로만 인정됩니다', '부산항만공사 공고 제2026-142호, 영도 유통센터 입찰', '올린 허가서로 실적표(양식 7)를 바로 만듭니다'],
  ];
  const y = i => 310 + i * 124;
  return S(`${head('공개 기록과 공고, 은행의 답', '03')}${tag('Why Busan', '부산항')}
  <h2>왜 <em>부산항</em>에 필요한가</h2>
  <p class="box lab" style="left:64px;top:262px">부산항의 사정과 근거</p>
  <p class="box lab" style="left:740px;top:262px;color:var(--blue)">그래서 알제가 하는 일</p>
  ${R.map(([a, c, b], i) => `
    <div class="box" style="left:64px;top:${y(i)}px;width:652px;height:110px;border-radius:16px;background:var(--deep);color:var(--ink);padding:0 30px;display:flex;flex-direction:column;justify-content:center">
      <p class="nw" style="font-size:30px;font-weight:700;line-height:1.3">${a}</p><p class="nw" style="font-size:22px;line-height:1.4;color:var(--mute);margin-top:4px">${c}</p></div>
    <div class="card" style="left:740px;top:${y(i)}px;width:796px;height:110px;padding:0 30px;display:flex;align-items:center;gap:20px;font-size:30px;font-weight:700" ><span style="display:flex">${ok}</span><span class="nw">${b}</span></div>`).join('')}
  <div class="card" style="left:64px;top:690px;width:1472px;height:162px;display:flex;align-items:center;gap:36px;padding:0 32px">
    <div class="nw" style="flex:none;width:236px;height:98px;border-radius:16px;background:var(--blue);color:#fff;font-size:30px;font-weight:700;display:flex;align-items:center;justify-content:center">경남은행의 답</div>
    <div><p class="nw" style="font-size:26px;line-height:1.45;font-weight:500">외국 선주(또는 선박관리회사)를 채무자로 하는 단기 외화 매출채권 팩토링을<br>취급한 사례가 현재 없다고 답했습니다.</p>
      <p class="cap nw" style="margin-top:6px">저희 문의의 첫 질문에 대한 답이고, 은행 한 곳이 자기 사례를 말한 것입니다.</p></div></div>`);
}

// 4 누구
function who() {
  const c = (x, l, body, cap) => `<div class="card" style="left:${x}px;top:330px;width:472px;height:268px;padding:28px 34px"><p class="lab nw">${l}</p>${body}<p class="cap nw" style="margin-top:14px">${cap}</p></div>`;
  return S(`${head('공개 조사와 보도', '04')}${tag('Who', '누구')}
  <h2>영도의 <em>선용품 업체 한 곳</em>에서 시작합니다</h2>
  <p class="box nw" style="left:64px;top:264px;font-size:28px;color:var(--mute)">첫 실증은 영도 입주업체가 신항 컨테이너선에 외상으로 납품한 선용품 한 건입니다.</p>
  ${c(64, '선용품공급업체 수', `<div class="big" style="font-size:100px;margin-top:14px">1,395<small>개사</small></div>`, '부산항만공사 실태조사<br>부산, 창원 밖 업체 포함')}
  ${c(564, '융자 등 지원 확대를 고른 업체', `<div style="display:flex;align-items:center;gap:22px;margin-top:10px">
      <svg width="104" height="104" viewBox="-52 -52 104 104" style="flex:none"><circle r="40" fill="none" stroke="#E3F0F2" stroke-width="18"/><path d="${arc(0, 0, 40, 0, 0.545)}" fill="none" stroke="#2C6C7B" stroke-width="18"/></svg>
      <div class="big" style="font-size:100px">54.5<small>%</small></div></div>`, '같은 조사<br>세 개까지 고른 응답')}
  ${c(1064, '부산항 선용품 공급액', `<div class="big" style="font-size:100px;margin-top:14px">0.7<small>조 원</small></div>`, '한 해 어림, 유류 제외<br>언론 보도에서 옮겼습니다')}
  <div class="card" style="left:64px;top:620px;width:1472px;height:124px;display:flex;align-items:center;gap:34px;padding:0 28px">
    <div class="nw" style="flex:none;width:250px;height:76px;border-radius:14px;background:var(--blue);color:#fff;font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center">실증에서 재는 것</div>
    <p class="nw" style="font-size:26px;line-height:1.45">업체가 수수료를 내고 채권을 팔 의사가 있는지를 먼저 잽니다.<br>부산 선용품의 실제 외상 기간과 대손율도 실증에서 모읍니다.</p></div>
  <div class="band" style="top:${BAND}px">그래서 금융 없이 쓰는 증빙 도구부터 엽니다. 실증 기간은 무료입니다.</div>`);
}

// 5 일곱 질문
function seven() {
  const rows = [
    ['그 배가 왔는가', 'PORT-MIS 입출항 기록', '항만 당국', '<span class="st ok">기항 확정</span>'],
    ['적재가 허가됐는가', '적재허가서', '세관', '<span class="st ok">심사 담당 두 사람의 대조 서명</span>'],
    ['무엇을 받았는가', '선장 물품인수 확인란', '선장', '<span class="st ok">인수증 해시와 대조 서명</span>'],
    ['실제로 실렸는가', '선적완료증명서', '세관장', '<b style="font-size:23px">적재 완료 서명</b><span class="cap" style="margin-left:14px">질문별 서명을 켜면 채움</span>'],
    ['누가 내기로 했는가', '발주서, 계약', '발주자', '<span class="st ok">채무자 확정</span>'],
    ['지금 얼마가 남았는가', '송장, 입금 내역', '업체, 은행', '<span class="st ok">은행 입금일과 함께 상환 기록</span>'],
    ['넘길 수 있는 채권인가', '발주서, 구매 약관', '발주자', '<b style="font-size:23px">양도 가능 확인</b><span class="cap" style="margin-left:14px">확인 전에는 앱이 매입 보류</span>'],
  ];
  return S(`${head('설계와 구현', '05')}${tag('Evidence', '일곱 질문')}
  <h2>증빙 한 장은 <em>질문 하나</em>에만 답합니다</h2>
  <p class="box nw" style="left:64px;top:262px;font-size:26px;color:var(--mute)">질문마다 답하는 서류와 만든 쪽이 다릅니다. 확인은 질문별로 따로 남깁니다.</p>
  <div class="card" style="left:64px;top:318px;width:1472px;height:534px;padding:20px 24px 0">
    <table class="q"><thead><tr><th style="width:74px">번호</th><th style="width:310px">심사자의 질문</th><th style="width:320px">답하는 서류</th><th style="width:170px">만든 쪽</th><th>지금 프로그램에 남는가</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td><span class="no">0${i + 1}</span></td><td style="font-weight:700">${r[0]}</td><td>${r[1]}</td><td style="color:var(--mute)">${r[2]}</td><td>${r[3]}</td></tr>`).join('')}</tbody></table>
  </div>`);
}

// 6 장면 1
function scene1() {
  const xs = [64, 436, 808, 1180], w = 356;
  const ch = (i, t, bg) => `<div class="chev" style="left:${xs[i]}px;top:356px;width:${i === 3 ? w : w + 14}px;height:66px;background:${bg}">${t}</div>`;
  const sc = (i, l, body) => `<div class="card" style="left:${xs[i]}px;top:442px;width:${w}px;height:302px;padding:26px 28px"><p class="lab nw">${l}</p>${body}</div>`;
  const buy = (face, adv) => `<p class="nw" style="font-size:28px;font-weight:600;margin-top:12px;color:var(--mute)">액면 ${face}</p>
    <div class="big" style="font-size:68px;margin-top:14px;color:var(--blue)">${adv}</div>
    <p class="cap nw" style="margin-top:16px;font-size:24px">70% 선지급<br>수수료 1.2%</p>`;
  return S(`${head('거래는 합성 자료', '06')}${tag('Scene 1', '허가서')}
  <h2>허가서 <em>금액합계</em>를 넘는 줄은<br>프로그램이 <em>거절</em>합니다</h2>
  <p class="sub" style="top:286px">허가서 한 장에 돈 낼 회사가 다른 송장 두 장을 올립니다.</p>
  ${ch(0, '허가서 등록', '#2C6C7B')}${ch(1, '발주 회사 A 매입', '#3C8D9B')}${ch(2, '외국 법인 B 매입', '#3C8D9B')}${ch(3, '넘는 줄 거절', '#C65174')}
  ${sc(0, '금액합계', `<div class="big" style="font-size:68px;margin-top:14px">8,000<small>USD</small></div>
     <p class="cap nw" style="margin-top:14px">적재허가서, 합성 예시</p>
     <div style="display:flex;gap:4px;height:28px;margin-top:22px"><i style="flex:4.8;background:#2C6C7B;border-radius:6px 0 0 6px"></i><i style="flex:3.2;background:#B5D8DD;border-radius:0 6px 6px 0"></i></div>
     <p class="nw" style="margin-top:10px;display:flex;justify-content:space-between;font-size:24px;font-weight:600"><span>A 4,800</span><span>B 3,200</span></p>`)}
  ${sc(1, '발주 회사 A', buy('4,800', '3,360'))}
  ${sc(2, '외국 법인 B', buy('3,200', '2,240'))}
  ${sc(3, '합계를 넘는 줄', `<div class="big" style="font-size:68px;margin-top:14px">+1,000</div>
     <p class="cap nw" style="margin-top:16px;font-size:24px">올라가지 않습니다</p><p style="margin-top:18px"><span class="code" style="padding:6px 10px">PermitOverAllocated</span></p>`)}
  <div class="band" style="top:${BAND}px;font-size:27px">배는 공개 입항 기록의 실제 한 척(부산 신항 컨테이너선, 체류 21.9시간)이고 거래는 합성입니다.</div>`);
}

// 7 장면 2
function scene2() {
  const ring = (x, who, how, pct, grade, score, fee, col) => `
  <div class="card" style="left:${x}px;top:356px;width:500px;height:388px;padding:28px 32px">
    <p class="nw" style="font-size:30px;font-weight:700">${who}</p><p class="cap nw" style="margin-top:4px;font-size:24px">${how}</p>
    <div style="display:flex;align-items:center;gap:28px;margin-top:22px">
      <svg width="212" height="212" viewBox="-106 -106 212 212" style="flex:none"><circle r="84" fill="none" stroke="#E3F0F2" stroke-width="30"/><path d="${arc(0, 0, 84, 0, pct / 100)}" fill="none" stroke="${col}" stroke-width="30"/>
        <text y="8" text-anchor="middle" style="font-family:Pretendard;font-weight:800;font-size:52px;fill:#14273D">${pct}%</text><text y="42" text-anchor="middle" style="font-family:Pretendard;font-weight:600;font-size:22px;fill:#566A78">선지급</text></svg>
      <div><div class="nw" style="display:inline-flex;border-radius:12px;background:${col};color:#fff;font-size:30px;font-weight:800;padding:8px 20px">${grade}등급</div>
        <div class="big nw" style="font-size:72px;margin-top:16px">${score}<small>점</small></div>
        <p class="nw" style="font-size:28px;margin-top:14px">수수료 ${fee}%</p></div></div></div>`;
  return S(`${head('거래는 합성 자료', '07')}${tag('Scene 2', '다음 송장')}
  <h2>연체는 <em>늦게 낸 회사</em>와<br>그 배에만 남습니다</h2>
  <p class="sub" style="top:250px">매입 금융회사가 은행 내역에서 송금인을 맞춰 상환을 넣습니다.<br>같은 배의 다음 송장은 회사마다 값이 다릅니다.</p>
  ${ring(64, '발주 회사 A 앞 송장', '연체됐다가 늦게 입금', 65, 'C', 440, '1.8', '#566A78')}
  ${ring(588, '외국 법인 B 앞 송장', '만기 전에 입금', 70, 'B', 540, '1.2', '#2C6C7B')}
  <div class="box" style="left:1112px;top:356px;width:424px;height:388px;border-radius:22px;background:var(--deep);color:var(--ink);padding:28px 32px">
    <p class="nw" style="font-size:30px;font-weight:700;line-height:1.3">돈 낼 회사를<br>확인하지 못한 송장</p>
    <div class="big nw" style="font-size:72px;margin-top:26px">사지 않음</div>
    <p style="margin-top:24px"><span class="code" style="background:#fff;color:var(--blue)">DebtorNotConfirmed</span></p>
    <p class="nw" style="margin-top:20px;font-size:22px;color:var(--mute)">프로그램이 매입 요청을 돌려보냅니다.</p></div>
  <div class="band" style="top:${BAND}px">점수와 값은 합성 이력으로 매긴 예시입니다. 연체는 낸 회사와 그 배에만 남습니다.</div>`);
}

// 8 손실
function loss() {
  const L = [['그 밖의 채무자 1곳(한도 2%)', 0.48], ['공급업체 1곳이 전부 허위(5%)', 1.2], ['대형 채무자 1곳(10%)', 2.4], ['허위 1곳과 대형 1곳', 3.6], ['대형 채무자 2곳(20%)', 4.8], ['대형 채무자 3곳(30%)', 7.2]];
  const cw = 1016, labW = 370, max = 8, plotW = 370, top = 52, rh = 42;
  const X = v => labW + (v / max) * plotW;
  const won = v => (v < 1 ? `${Math.round(v * 10000).toLocaleString('en-US')}만 원` : `${v}억 원`);
  let ch = `<line x1="${X(6)}" x2="${X(6)}" y1="${top - 34}" y2="${top + L.length * rh}" stroke="#14273D" stroke-width="1.5" stroke-dasharray="3 5"/>
    <text x="${X(6) - 12}" y="${top - 16}" text-anchor="end" style="font-size:22px;font-weight:600;fill:#566A78">여기까지 후순위 6억 원</text>
    <text x="${X(6) + 12}" y="${top - 16}" style="font-size:22px;font-weight:700;fill:#14273D">넘친 몫은 선순위</text>`;
  L.forEach(([t, v], i) => {
    const cy = top + i * rh + rh / 2, last = i === L.length - 1, jr = Math.min(v, 6);
    ch += `<text x="0" y="${cy + 8}" style="font-size:24px;font-weight:${last ? 700 : 500};fill:#14273D">${t}</text>
      <rect x="${labW}" y="${cy - 14}" width="${(X(jr) - labW).toFixed(1)}" height="28" rx="6" fill="#2C6C7B"/>`;
    if (v > 6) ch += `<rect x="${X(6) + 3}" y="${cy - 14}" width="${(X(v) - X(6) - 3).toFixed(1)}" height="28" rx="6" fill="#C65174"/>`;
    ch += `<rect x="${X(v) + 8}" y="${cy - 16}" width="${last ? 260 : 130}" height="32" fill="#fff"/><text x="${X(v) + 14}" y="${cy + 8}" style="font-size:24px;font-weight:700;fill:#14273D">${won(v)}${last ? ' (선순위 1.2억)' : ''}</text>`;
  });
  return S(`${head('모의실험', '08')}${tag('Loss', '손실')}
  <h2>손실은 업체 유보금, <em>후순위, 선순위</em><br>순서로 집니다</h2>
  <p class="sub" style="top:250px">시범 풀 30억 원을 선순위 24억 원과 후순위 6억 원으로 나눈 모의입니다.<br>약정 자금은 0원입니다.</p>
  <div class="card" style="left:64px;top:356px;width:380px;height:388px;padding:26px 30px">
    <p class="lab">시범 풀</p><div class="big" style="font-size:84px;margin-top:10px">30<small>억 원</small></div>
    <div style="position:absolute;left:30px;right:30px;bottom:28px;height:190px;display:flex;flex-direction:column;gap:6px">
      <div class="nw" style="flex:none;height:54px;border-radius:12px;background:var(--blue);color:#fff;padding:0 18px;display:flex;align-items:center;justify-content:space-between;font-size:26px;font-weight:700"><span>후순위</span><span>6억 원</span></div>
      <div class="nw" style="flex:1;border-radius:12px;background:var(--tint);padding:14px 18px;display:flex;justify-content:space-between;font-size:26px;font-weight:700"><span>선순위</span><span>24억 원</span></div>
    </div></div>
  <div class="card" style="left:468px;top:356px;width:1068px;height:388px;padding:24px 26px 0">
    <p class="nw" style="font-size:28px;font-weight:700">전액 미지급 경우별로 잃는 선지급 원금</p>
    <svg width="${cw}" height="${top + L.length * rh + 6}" viewBox="0 0 ${cw} ${top + L.length * rh + 6}" style="margin-top:8px;font-family:Pretendard">${ch}</svg></div>
  <div class="band" style="top:${BAND}px;font-size:26px">회수 0, 상환청구 없음, 유보금 0으로 본 가장 나쁜 경우입니다. 분배 순서는 프로그램이 강제하고 숫자는 모의입니다.</div>`);
}

// 9 솔라나
function solana() {
  const R = [['같은 허가서의 같은 줄은 한 번만 올린다', 'NoteExists'], ['송장 액면의 합은 허가서 금액합계를 넘지 못한다', 'PermitOverAllocated'], ['돈 낼 회사를 확인하지 못한 송장은 사지 않는다', 'DebtorNotConfirmed'], ['상환은 매입 금융회사만 넣는다', 'Unauthorized'], ['채무자, 선박, 공급업체마다 한도가 있다', 'GroupCapExceeded']];
  const N = [['프로그램 명령', '55', 0], ['통과한 프로그램 시험', '167', 1], ['그중 공격과 구조 시험', '46', 0], ['로컬 흐름의 의도한 거절', '31', 0]];
  return S(`${head('저장소의 시험 결과', '09')}${tag('Solana', '솔라나')}
  <h2>거절과 분배는 서버가 아니라<br><em>솔라나 프로그램</em>이 합니다</h2>
  ${N.map(([l, v, a], i) => `<div class="card" style="left:${64 + i * 375}px;top:356px;width:347px;height:140px;padding:20px 28px;${a ? 'background:var(--blue);border-color:var(--blue);color:#fff' : ''}">
    <p class="lab nw" style="font-size:24px;${a ? 'color:#fff' : ''}">${l}</p><div class="big" style="font-size:68px;margin-top:8px">${v}</div></div>`).join('')}
  <div class="card" style="left:64px;top:516px;width:1000px;height:336px;padding:14px 30px 0">
    <div style="display:flex;justify-content:space-between;align-items:center;height:42px;border-bottom:2px solid var(--line);font-size:22px;font-weight:700;color:var(--mute)"><span>프로그램이 지키는 규칙</span><span>돌려주는 오류</span></div>
    ${R.map(([r, e], i) => `<div class="nw" style="display:flex;justify-content:space-between;align-items:center;height:55px;${i < 4 ? 'border-bottom:1px solid var(--line)' : ''}"><span style="font-size:26px">${r}</span><span class="code">${e}</span></div>`).join('')}
  </div>
  <div class="box" style="left:1088px;top:516px;width:448px;height:336px;border-radius:22px;background:var(--deep);color:var(--ink);padding:28px 30px">
    <p class="nw" style="font-size:32px;font-weight:800;line-height:1.3">체인이 꼭 필요한 자리는<br>공용 등록부입니다</p>
    <p class="nw" style="margin-top:18px;font-size:24px;line-height:1.5;color:#2D4254">금융회사가 둘 이상이 되면<br>같은 허가서의 이중 매입을<br>걸러야 합니다.<br>로컬 시험까지 마쳤습니다.</p>
  </div>`);
}

// 10 Busan RWA
function rwa() {
  const STG = [['단계 1, 증빙', '허가서 한 장으로 채권 기록을 만듭니다', '앱과 프로그램이 돕니다. 자료는 합성입니다', '#2C6C7B'], ['단계 2, 매입', '금융회사가 규칙대로 사고 갚습니다', '프로그램 규칙과 모의 풀로 돌렸습니다', '#3C8D9B'], ['단계 3, 증권', '인가받은 회사가 발행합니다', '설계. 2027-02-04 시행 법령의 하위 규정 대기', '#7B8F99']];
  const sx = [64, 560, 1056];
  const kv = (rows) => rows.map(([k, v, m]) => `<div class="nw" style="display:flex;justify-content:space-between;align-items:center;height:46px;border-top:1px solid var(--line)"><span class="cap" style="font-size:24px">${k}</span><span style="font-size:24px;font-weight:700;${m ? 'font-family:\'IBM Plex Mono\';font-weight:600;font-size:23px' : ''}">${v}</span></div>`).join('');
  return S(`${head('구현과 설계', '10')}${tag('Busan RWA', '실물자산')}
  <h2>부산항의 실물자산은<br>배에 실은 납품의 <em>대금 채권</em>입니다</h2>
  ${STG.map(([s, , , bg], i) => `<div class="chev" style="left:${sx[i]}px;top:356px;width:${i === 2 ? 480 : 494}px;height:60px;background:${bg}">${s}</div>`).join('')}
  ${STG.map(([, d, st], i) => `<div class="card" style="left:${sx[i]}px;top:434px;width:480px;height:118px;padding:20px 24px"><p class="nw" style="font-size:26px;font-weight:700;line-height:1.35">${d}</p><p class="cap nw" style="margin-top:6px">${st}</p></div>`).join('')}
  <div class="card" style="left:64px;top:574px;width:600px;height:164px;padding:16px 26px 0">
    <div class="nw" style="display:flex;justify-content:space-between;align-items:center;height:50px"><b style="font-size:28px">실물 서류</b><span class="cap">체인 밖에 둡니다</span></div>
    ${kv([['적재허가서', '2026-030C0112-01-*****', 1], ['송장', 'INV-40784-1', 1]])}</div>
  <div class="box" style="left:664px;top:574px;width:272px;height:164px;display:flex;align-items:center;justify-content:center">
    <div class="nw" style="border-radius:99px;background:var(--blue);color:#fff;font-size:28px;font-weight:700;padding:14px 30px">같은 지문</div></div>
  <div class="card" style="left:936px;top:574px;width:600px;height:164px;padding:16px 26px 0">
    <div class="nw" style="display:flex;justify-content:space-between;align-items:center;height:50px"><b style="font-size:28px;color:var(--blue)">온체인 기록</b><span class="cap">솔라나 프로그램 계정</span></div>
    ${kv([['허가 지문', '0ad6dfe4…0762f4', 1], ['상태', '등록됨, 수금까지 추적']])}</div>
  <div class="band" style="top:${BAND}px;font-size:25px">채권을 증권으로 싣는 일은 법령 조건이 찬 뒤 인가받은 회사가 합니다. 알제는 그 앞 단계인 증빙과 규칙을 지금 돌립니다.</div>`);
}

// 11 앱
function app() {
  const A = [['역할 다섯', '공급업체, 심사, 운영, 매입, 공개 조회'], ['실제와 합성을 화면마다 표시', '입항 기록은 실제, 거래는 합성'], ['웹과 안드로이드 앱', '인터넷 없이 여는 모의 화면 포함'], ['지갑 서명', '모의 지갑으로 서명 흐름 시험']];
  return S(`${head('로컬 검증기 화면', '11')}${tag('App', '앱')}
  <h2>앱은 <em>로컬 검증기</em> 위에서<br>실제 거래로 돕니다</h2>
  <div class="card" style="left:64px;top:368px;width:730px;height:472px;padding:12px;overflow:hidden">
    <img src="${APPW}" style="display:block;width:704px;height:446px;object-fit:cover;object-position:top left;border-radius:12px"></div>
  <div class="card" style="left:818px;top:368px;width:236px;height:472px;padding:12px;overflow:hidden">
    <img src="${APPM}" style="display:block;width:210px;height:446px;object-fit:cover;object-position:top left;border-radius:14px"></div>
  ${A.map(([a, b], i) => `<div class="card" style="left:1078px;top:${368 + i * 121}px;width:458px;height:109px;padding:0 26px;display:flex;flex-direction:column;justify-content:center">
    <p class="nw" style="font-size:28px;font-weight:700">${a}</p><p class="cap nw" style="margin-top:4px">${b}</p></div>`).join('')}`);
}

// 12 차이
function diff() {
  const D = [['증빙', '선박회사가 확인한 전자인수증', '세관이 허가한 적재허가서의 그 줄과 공개 입항 기록.<br>업체가 만들지 않은 증빙입니다'], ['돈 낼 회사', '구매한 선박회사를 지불자로 봅니다', '같은 배라도 송장마다 채무자를 확인하고<br>이력을 나눕니다'], ['값의 근거', '외부 신용등급이나 보증서', '약정일과 은행이 확인한 입금일을 대조해 쌓은<br>채무자 이력']];
  const y = i => 320 + i * 136;
  return S(`${head('공개 특허와 기사', '12')}${tag('Difference', '차이')}
  <h2>이미 있는 선지급과 <em>다른 점은 세 가지</em>입니다</h2>
  <p class="box lab" style="left:296px;top:270px">이미 있는 방식 (2016년 국내 출원)</p>
  <p class="box lab" style="left:796px;top:270px;color:var(--blue)">알제</p>
  ${D.map(([a, b, c], i) => `
    <div class="box nw" style="left:64px;top:${y(i)}px;width:212px;height:122px;border-radius:16px;background:var(--blue);color:#fff;font-size:30px;font-weight:700;display:flex;align-items:center;justify-content:center">${a}</div>
    <div class="box nw" style="left:296px;top:${y(i)}px;width:480px;height:122px;border-radius:16px;background:var(--grey);padding:0 26px;display:flex;align-items:center;font-size:26px;color:#2D4254">${b}</div>
    <div class="card" style="left:796px;top:${y(i)}px;width:740px;height:122px;padding:0 26px;display:flex;align-items:center;gap:18px;font-size:26px;font-weight:700;line-height:1.4"><span style="display:flex">${ok}</span><span class="nw">${c}</span></div>`).join('')}
  <div class="box" style="left:64px;top:742px;border-left:5px solid var(--blue);padding:2px 0 2px 22px">
    <p class="cap nw" style="font-size:23px;line-height:1.55">회사 신용으로 값을 매기는 기항, 벙커 인보이스 금융(빌헬름센과 라운드포트, 트레이드윈드)은 이미 있습니다.<br>선박별 수리 이력을 블록체인에 기록하는 부산 회사의 등록특허(KR102103553B1)도 있습니다.</p></div>`);
}

// 13 로드맵
function road() {
  const P = [['단계 1', '증빙 도구', '실증 기간은 무료입니다.<br>둘째 달에도 올라오는지 봅니다.<br>서류 맞추는 시간도 잽니다.', '#2C6C7B'], ['단계 2', '매입', '금융회사 한 곳이<br>실제 송장을 심사합니다.<br>사거나 보완 사유를 돌려줍니다.', '#3C8D9B'], ['단계 3', '증권', '손실 실적이 쌓인 뒤에 봅니다.<br>토큰증권은 조건이 차면<br>허가받은 쪽이 발행합니다.', '#7B8F99'], ['단계 4', '공용 등록부', '매입 금융회사가 둘이 될 때<br>같은 허가서의 이중 매입을<br>거릅니다.', '#7B8F99']];
  const xs = [64, 436, 808, 1180];
  const box = (x, bg, l, t, d, lc) => `<div class="box" style="left:${x}px;top:650px;width:724px;height:190px;border-radius:22px;background:${bg};color:#fff;padding:26px 34px">
    <p class="nw" style="font-size:22px;font-weight:700;color:${lc}">${l}</p><p class="nw" style="font-size:42px;font-weight:800;margin-top:8px;letter-spacing:-.02em">${t}</p><p class="nw" style="font-size:25px;margin-top:10px">${d}</p></div>`;
  return S(`${head('계획', '13')}${tag('Roadmap', '로드맵')}
  <h2>증빙에서 시작해 <em>매입과 증권</em>으로 넓힙니다</h2>
  <p class="box nw" style="left:64px;top:262px;font-size:26px;color:var(--mute)">단계마다 다음으로 가는 기준을 정해 두었습니다.</p>
  ${P.map(([s, , , bg], i) => `<div class="chev" style="left:${xs[i]}px;top:320px;width:${i === 3 ? 356 : 370}px;height:64px;background:${bg}">${s}</div>`).join('')}
  ${P.map(([, t, d], i) => `<div class="card" style="left:${xs[i]}px;top:402px;width:356px;height:222px;padding:24px 26px"><p class="nw" style="font-size:32px;font-weight:800;${i === 0 ? 'color:var(--blue)' : ''}">${t}</p><p class="cap nw" style="margin-top:12px;line-height:1.5">${d}</p></div>`).join('')}
  ${box(64, 'var(--blue)', '첫 실증의 업체', '선용품 업체 한 곳', '외항선에 외상으로 납품한 한 건의 허가서, 송장, 입금 내역', '#D3E9EC')}
  ${box(812, 'var(--rose)', '첫 실증의 금융회사', '금융회사 한 곳', '그 건을 심사해 사거나 보완 사유를 돌려줍니다', '#FCE7ED')}`);
}

module.exports = { id: 'FINAL', css, slides: [cover(), problem(), why(), who(), seven(), scene1(), scene2(), loss(), solana(), rwa(), app(), diff(), road()] };

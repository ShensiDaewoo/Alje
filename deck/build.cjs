// 프로젝트 소개서(PDF, 발표 장표 13장)를 굽는다.
//   node deck/build.cjs            → deck/알제_소개서.pdf (제출본, 큰 글씨. src/final.cjs)
//   node deck/build.cjs r43        → deck/알제_소개서_R43.pdf (앞선 작은 글씨 판)
//   node deck/build.cjs r42        → deck/알제_소개서_R42.pdf (다른 시안)
//   --png 를 붙이면 장마다 deck/.preview/<시안>-pNN.png 도 만든다
// 체류 시간 막대는 deck/data/stay_hist.json(deck/stay_hist.py 가 PORT-MIS 집계에서 만든다)에서 그린다.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { fonts, arc } = require('./src/common.cjs');
const DIR = __dirname;
const APPW = 'img/app-web.png';
const APPM = 'img/app-phone.png';

const THEMES = {
  final: { full: require('./src/final.cjs') },
  r43: {
    base: require('./src/r43.cjs'),
    vars: `--accent:#1E44E0;--deep:#0F1E66;--light:#B9C6F8;--rule:#D3D6DE;--tint:#EEF1FD;--dark:#17181C;--hl:#1E44E0;--h2size:46px;--cardbg:#fff;`,
    extra: `
      .card{background:#fff;border-radius:20px;border:1px solid #E2E5EC}
      .ttl{top:168px}
      .band{border-radius:14px}`,
    chrome: (no, title, kind, en) => `
      <div class="head"><span class="logo"><i>알제</i> ALJE</span><span class="ln"></span><span>${kind}&emsp;&emsp;${no} / 13</span></div>
      <div class="tagrow"><span class="pill">${en}</span><span class="l">${title}</span></div>
      <div class="foot"><span>알제 ALJE</span><span>부산 블록체인 해커톤 2026</span></div>`,
  },
  r42: {
    base: require('./src/r42.cjs'),
    vars: `--accent:#143A78;--deep:#0C2450;--light:#8FB0E6;--rule:#C9D2DE;--tint:#E2E8F1;--dark:#1B2433;--hl:#143A78;--h2size:40px;--cardbg:#F7F9FC;`,
    extra: `
      .card{border-radius:22px;background:#F7F9FC;box-shadow:10px 10px 26px rgba(163,177,198,.45),-10px -10px 24px rgba(255,255,255,.95)}
      .ttl{top:136px}
      .ttl h2{color:var(--accent)}
      .band{border-radius:12px;font-weight:500}
      .ttl h2 em{color:inherit}`,
    chrome: (no, title, kind) => `
      <div class="hdr"><span class="badge">${no}</span><b>${title}</b></div><span class="kind">${kind}</span>`,
  },
};

const shared = `
.ttl{position:absolute;left:64px;right:64px;display:flex;justify-content:space-between;align-items:flex-end;gap:40px}
.ttl h2{margin:0;font-size:var(--h2size);font-weight:800;letter-spacing:-.025em;line-height:1.28;flex:none}
.ttl h2 em{font-style:normal;color:var(--hl)}
.ttl .sub{font-size:18px;line-height:1.55;color:var(--mute);text-align:right;max-width:520px}
.box{position:absolute}
.band{position:absolute;left:64px;right:64px;bottom:66px;height:72px;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;font-size:20px;font-weight:600;padding:0 40px;line-height:1.45}
.lab2{font-size:18px;font-weight:700;color:var(--mute)}
.big{font-size:76px;font-weight:800;letter-spacing:-.035em;line-height:1;color:var(--ink)}
.big small{font-size:30px;font-weight:700;letter-spacing:-.01em;margin-left:4px}
.k2{font-size:17px;line-height:1.5;color:var(--mute)}
.t2{font-size:20px;line-height:1.55;color:var(--ink)}
.code{font-family:"IBM Plex Mono";font-weight:600;font-size:17px;color:var(--accent);background:var(--tint);border-radius:8px;padding:5px 12px;white-space:nowrap}
.code.dk{background:var(--dark);color:#fff}
table.q{width:100%;border-collapse:collapse;font-size:19px}
table.q th{font-size:16px;font-weight:700;color:var(--mute);text-align:left;padding:0 16px 14px;border-bottom:2px solid var(--rule)}
table.q td{padding:0 16px;height:66px;border-bottom:1px solid var(--rule);vertical-align:middle;line-height:1.35}
table.q tr:last-child td{border-bottom:0}
.no{display:inline-flex;width:36px;height:36px;border-radius:50%;background:var(--accent);color:#fff;font-size:15px;font-weight:700;align-items:center;justify-content:center}
.st{display:inline-flex;align-items:center;border-radius:99px;padding:6px 16px;font-size:17px;font-weight:600;white-space:nowrap}
.st.ok{background:var(--tint);color:var(--accent)}
.st.un{background:#E6E7EB;color:#5A5E68}
.st.no2{background:var(--dark);color:#fff}
.lst{list-style:none;margin:0;padding:0}
.lst li{display:flex;gap:16px;align-items:flex-start;font-size:21px;line-height:1.5;padding:22px 0;border-bottom:1px solid var(--rule)}
.lst li:last-child{border-bottom:0}
.ic{flex:none;width:28px;height:28px;border-radius:50%;margin-top:2px;display:flex;align-items:center;justify-content:center}
.chev2{position:absolute;height:60px;display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;font-weight:700;clip-path:polygon(0 0,calc(100% - 24px) 0,100% 50%,calc(100% - 24px) 100%,0 100%,24px 50%)}
`;
const ok = `<span class="ic" style="background:var(--accent)"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="#fff" stroke-width="2.4"/></svg></span>`;
const no = `<span class="ic" style="background:#D9DBE1"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 7 H11" stroke="#4A4F5A" stroke-width="2.4"/></svg></span>`;

function slides(T) {
  const C = T.chrome;
  const S = [];


  // 3 왜 부산항에 필요한가
  const WHY = [['배는 하루 안팎 머물고 떠납니다', '납품한 증빙을 세관 적재허가서 한 장으로 바로 남깁니다', '부산항 외항선 체류 중앙값 20시간.<br>해양수산부 공개 입항 기록'], ['대금은 배가 떠난 뒤에 받습니다', '돈 낼 회사별로 받을 돈과 수금을 끝까지 추적합니다', '돈 낼 곳은 배가 아니라 발주한 회사입니다.<br>같은 배라도 회사별로 따로 남깁니다'], ['부산항만공사는 실적을 적재허가서로만 인정합니다', '올린 허가서로 실적표(양식 7)를 바로 만듭니다', '영도 국제선용품유통센터 입찰 기준.<br>공고 제2026-142호']];
  const N = T === THEMES.r43;
  const WH = N ? 104 : 110, WY = (i) => (N ? 300 + i * 120 : 286 + i * 126);
  const WHYS = `<section class="s">${C('03', '부산항', '공개 기록과 공고, 은행의 답', 'Why Busan')}
  <div class="ttl"><h2>왜 <em>부산항</em>에 필요한가</h2></div>
  <div class="box" style="left:64px;top:${N ? 252 : 250}px;width:440px"><div class="lab2">부산항의 사정</div></div>
  <div class="box" style="left:532px;top:${N ? 252 : 250}px;width:560px"><div class="lab2" style="color:var(--accent)">그래서 알제가 하는 일</div></div>
  <div class="box" style="left:1120px;top:${N ? 252 : 250}px;width:416px"><div class="lab2">근거</div></div>
  ${WHY.map(([a, b, c], i) => `
    <div class="box" style="left:64px;top:${WY(i)}px;width:440px;height:${WH}px;border-radius:14px;background:var(--deep);color:#fff;font-size:22px;font-weight:700;line-height:1.4;padding:0 28px;display:flex;align-items:center">${a}</div>
    <div class="card box" style="left:532px;top:${WY(i)}px;width:560px;height:${WH}px;padding:0 28px;display:flex;align-items:center;gap:16px;font-size:21px;font-weight:600;line-height:1.45">${ok}<span>${b}</span></div>
    <div class="box" style="left:1120px;top:${WY(i)}px;width:416px;height:${WH}px;border-radius:14px;background:#E6E8ED;padding:0 24px;display:flex;align-items:center;font-size:17.5px;color:#4C5260;line-height:1.5">${c}</div>`).join('')}
  <div class="card box" style="left:64px;top:${N ? 684 : 680}px;width:1472px;height:${N ? 148 : 170}px;display:flex;align-items:center;gap:36px;padding:0 36px">
    <div style="flex:none;width:190px;height:88px;border-radius:14px;background:var(--accent);color:#fff;font-size:21px;font-weight:700;display:flex;align-items:center;justify-content:center">경남은행의 답</div>
    <div class="t2">외국 선주(또는 선박관리회사)를 채무자로 하는 단기 외화 매출채권 팩토링을 취급한 사례가 현재 없다고 답했습니다.<br><span style="color:var(--mute);font-size:18px">저희 문의의 첫 질문에 대한 답이고, 은행 한 곳이 자기 사례를 말한 것입니다.</span></div></div>
  </section>`;

  // 10 Busan RWA
  const STG = [['단계 1', '증빙', '허가서 한 장에서 채권 기록을 만들고 수금까지 추적합니다', '앱과 프로그램이 돕니다. 자료는 합성입니다'], ['단계 2', '매입', '금융회사가 규칙대로 사고, 나누고, 갚습니다', '프로그램 규칙과 모의 풀로 돌렸습니다'], ['단계 3', '증권', '인가받은 회사가 유동화해 발행합니다', '설계. 2027-02-04 시행 법령의 하위 규정을 기다립니다']];
  const sx = [64, 560, 1056];
  const kv = (rows) => rows.map(([k, v, m]) => `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:${N ? 8 : 9}px 0;border-top:1px solid var(--rule)"><span class="k2">${k}</span><span style="font-size:19px;font-weight:700;text-align:right;${m ? 'font-family:\'IBM Plex Mono\';font-weight:600;font-size:17px' : ''}">${v}</span></div>`).join('');
  const RWAS = `<section class="s">${C('10', '실물자산', '구현과 설계', 'Busan RWA')}
  <div class="ttl"><h2>부산항의 실물자산은<br>배에 실은 납품의 <em>대금 채권</em>입니다</h2><p class="sub" style="${N ? 'max-width:none;white-space:nowrap' : ''}">알제는 그 채권을 업체가 만들지 않은 서류로 증빙해 온체인 기록으로 만듭니다.</p></div>
  ${STG.map(([s, t], i) => `<div class="chev2" style="left:${sx[i]}px;top:${N ? 318 : 272}px;width:494px;height:52px;background:${i === 0 ? 'var(--accent)' : i === 1 ? 'var(--deep)' : '#8C93A3'}">${s}, ${t}</div>`).join('')}
  ${STG.map(([, , d, st], i) => `<div class="card box" style="left:${sx[i]}px;top:${N ? 386 : 340}px;width:480px;height:${N ? 136 : 150}px;padding:${N ? 20 : 22}px 26px"><div style="font-size:20px;font-weight:700;line-height:1.45">${d}</div><p class="k2" style="margin-top:10px">${st}</p></div>`).join('')}
  <div class="card box" style="left:64px;top:${N ? 546 : 514}px;width:600px;height:${N ? 192 : 204}px;padding:${N ? 16 : 20}px 28px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;padding-bottom:10px"><b style="font-size:21px">실물 서류</b><span class="k2">체인 밖에 둡니다</span></div>
    ${kv([['적재허가서', '2026-030C0112-01-*****', 1], ['송장', 'INV-40784-1', 1], ['사본', '허가서 1, 인수증 1']])}</div>
  <div class="box" style="left:664px;top:${N ? 546 : 514}px;width:272px;height:${N ? 192 : 204}px;display:flex;align-items:center;justify-content:center">
    <div style="border-radius:99px;background:var(--accent);color:#fff;font-size:19px;font-weight:700;padding:12px 28px">같은 지문</div></div>
  <div class="card box" style="left:936px;top:${N ? 546 : 514}px;width:600px;height:${N ? 192 : 204}px;padding:${N ? 16 : 20}px 28px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;padding-bottom:10px"><b style="font-size:21px;color:var(--accent)">온체인 기록</b><span class="k2">솔라나 프로그램 계정</span></div>
    ${kv([['허가 지문', '0ad6dfe4…0762f4', 1], ['액면', '5,200 USD', 1], ['상태', '등록됨, 수금까지 추적']])}</div>
  <div class="band" style="font-size:19px">채권을 증권으로 싣는 일은 법령 조건이 찬 뒤 인가받은 회사가 합니다. 알제는 그 앞 단계인 증빙과 규칙을 지금 돌립니다.</div>
  </section>`;

  // 4 누구
  S.push(`<section class="s">${C('04', '누구', '공개 조사와 보도', 'Who')}
  <div class="ttl"><h2>영도의 <em>선용품 업체 한 곳</em>에서 시작합니다</h2></div>
  <p class="t2 box" style="left:64px;top:${N ? 246 : 204}px;width:1100px;color:var(--mute)">첫 실증은 거래 한 건입니다. 영도 국제선용품유통센터 입주업체가 신항 컨테이너선에 외상으로 납품한 선용품 한 건.</p>
  <div class="card box" style="left:64px;top:${N ? 310 : 300}px;width:472px;height:${N ? 244 : 250}px;padding:${N ? 30 : 34}px 36px">
    <div class="lab2">선용품공급업체 수</div><div class="big" style="margin-top:18px">1,395<small>개사</small></div>
    <p class="k2" style="margin-top:22px">부산항만공사 실태조사. 부산, 창원 밖 업체가 섞여 있습니다.</p></div>
  <div class="card box" style="left:564px;top:${N ? 310 : 300}px;width:472px;height:${N ? 244 : 250}px;padding:${N ? 30 : 34}px 36px">
    <div class="lab2">융자 등 지원 확대를 고른 업체</div>
    <div style="display:flex;align-items:center;gap:26px;margin-top:14px">
      <svg width="112" height="112" viewBox="-56 -56 112 112" style="flex:none"><circle r="44" fill="none" stroke="var(--tint)" stroke-width="18"/><path d="${arc(0, 0, 44, 0, 0.545)}" fill="none" stroke="var(--accent)" stroke-width="18"/></svg>
      <div class="big">54.5<small>%</small></div></div>
    <p class="k2" style="margin-top:14px">같은 조사, 세 개까지 고른 응답.</p></div>
  <div class="card box" style="left:1064px;top:${N ? 310 : 300}px;width:472px;height:${N ? 244 : 250}px;padding:${N ? 30 : 34}px 36px">
    <div class="lab2">부산항 선용품 공급액, 한 해 어림</div><div class="big" style="margin-top:18px">0.7<small>조 원</small></div>
    <p class="k2" style="margin-top:22px">유류를 뺀 값. 언론 보도에서 옮겼습니다.</p></div>
  <div class="card box" style="left:64px;top:578px;width:1472px;height:${N ? 160 : 152}px;display:flex;align-items:center;gap:40px;padding:0 40px">
    <div style="flex:none;width:190px;height:88px;border-radius:14px;background:var(--dark);color:#fff;font-size:21px;font-weight:700;display:flex;align-items:center;justify-content:center">실증에서 재는 것</div>
    <div class="t2">업체가 수수료를 내고 채권을 팔 의사가 있는지를 먼저 잽니다.<br>부산 선용품의 실제 외상 기간과 대손율도 실증에서 모읍니다.</div></div>
  <div class="band">그래서 금융 없이 쓰는 증빙 도구부터 엽니다. 실증 기간은 무료입니다.</div>
  </section>`);

  // 4 일곱 질문
  const rows = [
    ['그 배가 왔는가', 'PORT-MIS 입출항 기록', '항만 당국', '<span class="st ok">기항 확정</span>'],
    ['적재가 허가됐는가', '적재허가서', '세관', '<span class="st ok">심사 담당 두 사람의 대조 서명</span>'],
    ['무엇을 받았는가', '선장 물품인수 확인란', '선장', '<span class="st ok">인수증 해시와 대조 서명</span>'],
    ['실제로 실렸는가', '선적완료증명서', '세관장', '<span class="st">적재 완료 서명</span> <span class="k2" style="margin-left:10px">질문별 서명을 켜면 채움</span>'],
    ['누가 내기로 했는가', '발주서, 계약', '발주자', '<span class="st ok">채무자 확정</span>'],
    ['지금 얼마가 남았는가', '송장, 입금 내역', '업체, 은행', '<span class="st ok">은행 입금일과 함께 상환 기록</span>'],
    ['넘길 수 있는 채권인가', '발주서, 구매 약관', '발주자', '<span class="st">양도 가능 확인</span> <span class="k2" style="margin-left:10px">확인 전에는 앱이 매입 보류</span>'],
  ];
  S.push(`<section class="s">${C('05', '일곱 질문', '설계와 구현', 'Evidence')}
  <div class="ttl"><h2>증빙 한 장은 <em>질문 하나</em>에만 답합니다</h2><p class="sub">질문마다 답하는 서류와 만든 쪽이 다릅니다.<br>확인은 질문별로 따로 남깁니다.</p></div>
  <div class="card box" style="left:64px;top:${N ? 272 : 268}px;width:1472px;height:${N ? 566 : 590}px;padding:28px 28px 0">
    <table class="q"><thead><tr><th style="width:70px">번호</th><th style="width:300px">심사자의 질문</th><th style="width:300px">답하는 서류</th><th style="width:170px">만든 쪽</th><th>지금 프로그램에 남는가</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td><span class="no">0${i + 1}</span></td><td style="font-weight:700">${r[0]}</td><td>${r[1]}</td><td style="color:var(--mute)">${r[2]}</td><td>${r[3]}</td></tr>`).join('')}</tbody></table>
  </div></section>`);

  // 6 장면 2
  const ringCard = (x, who, how, pct, frac, grade, score, fee, col) => `
  <div class="card box" style="left:${x}px;top:${N ? 318 : 290}px;width:${N ? 540 : 560}px;height:${N ? 420 : 440}px;padding:${N ? 32 : 36}px 40px">
    <div class="lab2" style="color:var(--ink);font-size:22px">${who}</div><p class="k2" style="margin-top:6px">${how}</p>
    <div style="display:flex;align-items:center;gap:40px;margin-top:30px">
      <svg width="220" height="220" viewBox="-110 -110 220 220" style="flex:none"><circle r="86" fill="none" stroke="var(--tint)" stroke-width="30"/><path d="${arc(0, 0, 86, 0, frac)}" fill="none" stroke="${col}" stroke-width="30"/>
        <text y="10" text-anchor="middle" style="font-family:Pretendard;font-weight:800;font-size:50px;fill:var(--ink)">${pct}%</text><text y="42" text-anchor="middle" style="font-family:Pretendard;font-weight:600;font-size:18px;fill:var(--mute)">선지급</text></svg>
      <div><div style="display:inline-flex;border-radius:12px;background:${col};color:#fff;font-size:26px;font-weight:800;padding:10px 22px">${grade}등급</div>
        <div class="big" style="font-size:60px;margin-top:20px">${score}<small>점</small></div>
        <p class="t2" style="margin-top:14px">수수료 ${fee}%</p></div></div></div>`;
  S.push(`<section class="s">${C('07', '다음 송장', '거래는 합성 자료', 'Scene 2')}
  <div class="ttl"><h2>연체는 <em>늦게 낸 회사</em>와<br>그 배에만 남습니다</h2><p class="sub" style="${N ? 'max-width:none;white-space:nowrap' : ''}">매입 금융회사가 은행 내역에서 송금인을 맞춰 상환을 넣습니다.${N ? '<br>' : ' '}같은 배의 다음 송장은 회사마다 값이 다릅니다.</p></div>
  ${ringCard(64, '발주 회사 A 앞 송장', '연체됐다가 늦게 입금', 65, 0.65, 'C', 440, '1.8', 'var(--dark)')}
  ${ringCard(N ? 628 : 648, '외국 법인 B 앞 송장', '만기 전에 입금', 70, 0.70, 'B', 540, '1.2', 'var(--accent)')}
  <div class="box" style="left:${N ? 1192 : 1232}px;top:${N ? 318 : 290}px;width:${N ? 344 : 304}px;height:${N ? 420 : 440}px;border-radius:20px;background:var(--deep);color:#fff;padding:${N ? 32 : 36}px 34px">
    <div style="font-size:22px;font-weight:700">돈 낼 회사를 확인하지 못한 송장</div>
    <div style="font-size:52px;font-weight:800;letter-spacing:-.03em;margin-top:28px">사지 않음</div>
    <p style="margin-top:22px"><span class="code" style="background:rgba(255,255,255,.14);color:#fff">DebtorNotConfirmed</span></p>
    <p style="${N ? 'margin-top:22px;white-space:nowrap' : 'position:absolute;left:34px;right:34px;bottom:34px'};font-size:17px;line-height:1.5;opacity:.8">프로그램이 매입 요청을 돌려보냅니다.</p></div>
  <div class="band">점수와 값은 합성 이력으로 매긴 예시입니다. 연체는 낸 회사와 그 배에만 남습니다.</div>
  </section>`);

  // 7 손실
  const L = [['그 밖의 채무자 1곳(한도 2%)', 0.48], ['공급업체 1곳의 채권이 전부 허위(5%)', 1.2], ['대형 채무자 1곳(10%)', 2.4], ['허위 1곳과 대형 1곳', 3.6], ['대형 채무자 2곳(20%)', 4.8], ['대형 채무자 3곳(30%)', 7.2]];
  const cw = 1000, labW = 340, max = 8, plotW = 480, top = 54, rh = N ? 48 : 50;
  const X = v => labW + (v / max) * plotW;
  const won = v => (v < 1 ? `${Math.round(v * 10000).toLocaleString('en-US')}만 원` : `${v}억 원`);
  let ch = `<line x1="${X(6)}" x2="${X(6)}" y1="${top - 30}" y2="${top + L.length * rh}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="3 5"/>
    <text x="${X(6) - 12}" y="${top - 14}" text-anchor="end" style="font-size:17px;font-weight:600;fill:var(--mute)">여기까지 후순위 6억 원</text>
    <text x="${X(6) + 12}" y="${top - 14}" style="font-size:17px;font-weight:700;fill:var(--ink)">넘친 몫은 선순위</text>`;
  L.forEach(([t, v], i) => {
    const cy = top + i * rh + rh / 2, last = i === L.length - 1, jr = Math.min(v, 6);
    ch += `<text x="0" y="${cy + 6}" style="font-size:18px;font-weight:${last ? 700 : 500};fill:var(--ink)">${t}</text>
      <rect x="${labW}" y="${cy - 15}" width="${(X(jr) - labW).toFixed(1)}" height="30" rx="6" fill="var(--accent)"/>`;
    if (v > 6) ch += `<rect x="${X(6) + 3}" y="${cy - 15}" width="${(X(v) - X(6) - 3).toFixed(1)}" height="30" rx="6" fill="var(--dark)"/>`;
    ch += `<rect x="${X(v) + 8}" y="${cy - 16}" width="${last ? 200 : 100}" height="32" fill="var(--cardbg)"/><text x="${X(v) + 14}" y="${cy + 6}" style="font-size:18px;font-weight:700;fill:var(--ink)">${won(v)}${last ? ', 선순위 1.2억 원' : ''}</text>`;
  });
  S.push(`<section class="s">${C('08', '손실', '모의실험', 'Loss')}
  <div class="ttl"><h2>손실은 업체 유보금, <em>후순위, 선순위</em><br>순서로 집니다</h2><p class="sub" style="${N ? 'max-width:none;white-space:nowrap' : ''}">시범 풀 30억 원을 선순위 24억 원과 후순위 6억 원으로 나눈 모의입니다.${N ? '<br>' : ' '}약정 자금은 0원입니다.</p></div>
  <div class="card box" style="left:64px;top:${N ? 318 : 300}px;width:400px;height:${N ? 420 : 430}px;padding:${N ? 30 : 34}px 36px">
    <div class="lab2">시범 풀</div><div class="big" style="font-size:60px;margin-top:10px">30<small>억 원</small></div>
    <div style="position:absolute;left:36px;right:36px;bottom:36px;height:228px;display:flex;flex-direction:column;gap:6px">
      <div style="flex:6;border-radius:12px;background:var(--accent);color:#fff;padding:0 18px;display:flex;align-items:center;justify-content:space-between;font-size:18px;font-weight:700"><span>후순위</span><span>6억 원</span></div>
      <div style="flex:24;border-radius:12px;background:var(--tint);color:var(--ink);padding:16px 18px;display:flex;justify-content:space-between;font-size:18px;font-weight:700"><span>선순위</span><span>24억 원</span></div>
    </div></div>
  <div class="card box" style="left:492px;top:${N ? 318 : 300}px;width:1044px;height:${N ? 420 : 430}px;padding:26px 22px 0 22px">
    <div class="lab2" style="color:var(--ink);padding-left:0">전액 미지급 경우별로 잃는 선지급 원금</div>
    <svg width="${cw}" height="${top + L.length * rh + 10}" viewBox="0 0 ${cw} ${top + L.length * rh + 10}" style="margin-top:4px;font-family:Pretendard">${ch}</svg></div>
  <div class="band" style="font-size:18px">회수 0, 상환청구 없음, 유보금 0으로 본 가장 나쁜 경우입니다. 한도와 분배 순서는 프로그램이 강제하고, 숫자는 모의실험에서 옮겼습니다.</div>
  </section>`);

  // 8 솔라나
  const R = [['같은 허가서의 같은 줄은 한 번만 올린다', 'NoteExists'], ['송장 액면의 합은 허가서 금액합계를 넘지 못한다', 'PermitOverAllocated'], ['돈 낼 회사를 확인하지 못한 송장은 사지 않는다', 'DebtorNotConfirmed'], ['상환은 매입 금융회사만 넣는다', 'Unauthorized'], ['채무자, 선박, 공급업체마다 한도가 있다', 'GroupCapExceeded']];
  const NUM = [['프로그램 명령', '55', ''], ['통과한 프로그램 시험', '167', 'ac'], ['그중 공격과 구조 시험', '46', ''], ['로컬 흐름의 의도한 거절', '31', '']];
  S.push(`<section class="s">${C('09', '솔라나', '저장소의 시험 결과', 'Solana')}
  <div class="ttl"><h2>거절과 분배는 서버가 아니라<br><em>솔라나 프로그램</em>이 합니다</h2></div>
  ${NUM.map(([l, v, a], i) => `<div class="card box" style="left:${64 + i * 375}px;top:${N ? 318 : 262}px;width:347px;height:${N ? 120 : 128}px;padding:${N ? 20 : 24}px 30px;${a ? 'background:var(--accent);color:#fff' : ''}">
    <div class="lab2" style="${a ? 'color:#fff;opacity:.85' : ''}">${l}</div><div class="big" style="font-size:52px;margin-top:10px;${a ? 'color:#fff' : ''}">${v}</div></div>`).join('')}
  <div class="card box" style="left:64px;top:${N ? 462 : 414}px;width:960px;height:${N ? 376 : 424}px;padding:${N ? 16 : 18}px 34px">
    <div style="display:flex;justify-content:space-between;padding:8px 0 10px;border-bottom:2px solid var(--rule)" class="lab2"><span>프로그램이 지키는 규칙</span><span>돌려주는 오류</span></div>
    ${R.map(([r, e], i) => `<div style="display:flex;justify-content:space-between;align-items:center;height:${N ? 60 : 70}px;${i < 4 ? 'border-bottom:1px solid var(--rule)' : ''}"><span class="t2">${r}</span><span class="code">${e}</span></div>`).join('')}
  </div>
  <div class="box" style="left:1052px;top:${N ? 462 : 414}px;width:484px;height:${N ? 376 : 424}px;border-radius:20px;background:var(--deep);color:#fff;padding:36px 36px">
    <div style="font-size:26px;font-weight:800;line-height:1.35">체인이 꼭 필요한 자리는<br>공용 등록부입니다</div>
    <p style="margin-top:22px;font-size:19px;line-height:1.6;opacity:.9">금융회사가 둘 이상이 되면, 서로 믿지 않는 회사들 사이에서 같은 허가서의 이중 매입을 걸러야 합니다. 별도 프로그램으로 만들어 로컬 시험까지 마쳤습니다.</p>
  </div></section>`);

  // 9 앱
  const A = [['역할 다섯', '공급업체, 심사, 운영, 매입 금융회사, 공개 조회'], ['실제와 합성을 화면마다 표시', '공개 입항 기록은 실제, 거래는 합성'], ['웹과 안드로이드 앱', '인터넷 없이 여는 모의 화면도 있습니다'], ['지갑 서명', '모의 지갑으로 서명 흐름을 시험했습니다']];
  S.push(`<section class="s">${C('11', '앱', '로컬 검증기 화면', 'App')}
  <div class="ttl"><h2>앱은 <em>로컬 검증기</em> 위에서<br>실제 거래로 돕니다</h2></div>
  <div class="card box" style="left:64px;top:${N ? 318 : 300}px;width:730px;height:${N ? 452 : 470}px;padding:12px;overflow:hidden">
    <img src="${APPW}" style="display:block;width:704px;height:${N ? 426 : 446}px;object-fit:cover;object-position:top left;border-radius:10px"></div>
  <div class="card box" style="left:822px;top:${N ? 318 : 300}px;width:242px;height:${N ? 520 : 562}px;padding:12px;overflow:hidden">
    <img src="${APPM}" style="display:block;width:216px;height:${N ? 494 : 538}px;object-fit:cover;object-position:top left;border-radius:14px"></div>
  <p class="k2 box" style="left:64px;top:${N ? 794 : 786}px;width:730px">웹 대시보드와 안드로이드 앱의 같은 화면입니다. 자료는 합성입니다.</p>
  ${A.map(([a, b], i) => `<div class="card box" style="left:1092px;top:${N ? 318 + i * 134 : 300 + i * 144}px;width:444px;height:${N ? 118 : 128}px;padding:${N ? 20 : 22}px 26px;display:flex;gap:18px;align-items:flex-start">
    <span class="no" style="flex:none;margin-top:2px">${i + 1}</span><div><div style="font-size:21px;font-weight:700">${a}</div><p class="k2" style="margin-top:6px">${b}</p></div></div>`).join('')}
  </section>`);

  // 10 차이
  const D = [['증빙', '선박회사가 확인한 전자인수증', '세관이 허가한 적재허가서의 그 줄과 공개 입항 기록.<br>업체가 만들지 않은 증빙입니다'], ['돈 낼 회사', '구매한 선박회사를 지불자로 봅니다', '같은 배라도 송장마다 채무자를 확인하고 이력을 나눕니다'], ['값의 근거', '외부 신용등급이나 보증서', '약정일과 은행이 확인한 입금일을 대조해 쌓은 채무자 이력']];
  const DH = N ? 100 : 104, DY = (i) => (N ? 358 + i * 116 : 324 + i * 120);
  S.push(`<section class="s">${C('12', '차이', '공개 특허와 기사', 'Difference')}
  <div class="ttl"><h2>이미 있는 선지급과<br><em>다른 점은 세 가지</em>입니다</h2></div>
  <div class="box" style="left:304px;top:${N ? 312 : 288}px;width:500px" ><div class="lab2">이미 있는 방식 (2016년 국내 출원)</div></div>
  <div class="box" style="left:832px;top:${N ? 312 : 288}px;width:704px"><div class="lab2" style="color:var(--accent)">알제</div></div>
  ${D.map(([a, b, c], i) => `
    <div class="box" style="left:64px;top:${DY(i)}px;width:212px;height:${DH}px;border-radius:14px;background:var(--deep);color:#fff;font-size:22px;font-weight:700;display:flex;align-items:center;justify-content:center">${a}</div>
    <div class="box" style="left:304px;top:${DY(i)}px;width:500px;height:${DH}px;border-radius:14px;background:#E6E8ED;padding:0 28px;display:flex;align-items:center;font-size:19px;color:#4C5260;line-height:1.45">${b}</div>
    <div class="card box" style="left:832px;top:${DY(i)}px;width:704px;height:${DH}px;padding:0 30px;display:flex;align-items:center;gap:18px;font-size:20px;font-weight:600;line-height:1.45">${ok}<span>${c}</span></div>`).join('')}
  <div class="box" style="left:64px;top:${N ? 742 : 694}px;width:1472px;border-left:4px solid var(--accent);padding:4px 0 4px 22px">
    <p class="k2" style="font-size:17.5px">회사 신용으로 값을 매기는 기항, 벙커 인보이스 금융(빌헬름센과 라운드포트, 트레이드윈드)과, 선박별 수리 이력을 블록체인에 기록하는 부산 회사의 등록특허(KR102103553B1)도 이미 있습니다.</p></div>
  </section>`);

  // 13 로드맵
  const P = [['단계 1', '증빙 도구', '실증 기간은 무료입니다.<br>둘째 달에도 건이 올라오는지 봅니다.<br>서류 맞추는 시간이 줄어드는지 봅니다.'], ['단계 2', '매입', '금융회사 한 곳이 실제 송장을 심사합니다.<br>사거나 보완 사유를 돌려줍니다.'], ['단계 3', '증권', '시범 풀의 손실 실적이 쌓인 뒤에 봅니다.<br>토큰증권은 제도 조건이 차면<br>허가받은 쪽이 발행합니다.'], ['단계 4', '공용 등록부', '매입 금융회사가 둘이 되는 때입니다.<br>같은 허가서의 이중 매입을 거릅니다.']];
  const xs = [64, 436, 808, 1180];
  S.push(`<section class="s">${C('13', '로드맵', '계획', 'Roadmap')}
  <div class="ttl"><h2>증빙에서 시작해<br><em>매입과 증권</em>으로 넓힙니다</h2><p class="sub" style="white-space:nowrap">단계마다 다음으로 가는 기준을 정해 두었습니다.</p></div>
  ${P.map(([s, t], i) => `<div class="chev2" style="left:${xs[i]}px;top:${N ? 318 : 300}px;width:370px;background:${i === 0 ? 'var(--accent)' : i === 1 ? 'var(--deep)' : '#8C93A3'}">${s}</div>`).join('')}
  ${P.map(([, t, d], i) => `<div class="card box" style="left:${xs[i]}px;top:${N ? 402 : 384}px;width:356px;height:${N ? 196 : 220}px;padding:24px 26px"><div style="font-size:22px;font-weight:800;${i === 0 ? 'color:var(--accent)' : ''}">${t}</div><p class="k2" style="margin-top:10px;font-size:17.5px">${d}</p></div>`).join('')}
  <div class="box" style="left:64px;top:${N ? 628 : 636}px;width:722px;height:${N ? 184 : 176}px;border-radius:18px;background:var(--accent);color:#fff;padding:28px 34px">
    <div style="font-size:15px;font-weight:700;opacity:.8">첫 실증의 업체</div><div style="font-size:30px;font-weight:800;margin-top:10px">선용품 업체 한 곳</div><p style="font-size:20px;margin-top:12px;opacity:.92">외항선에 외상으로 납품한 한 건의 허가서, 송장, 입금 내역</p></div>
  <div class="box" style="left:814px;top:${N ? 628 : 636}px;width:722px;height:${N ? 184 : 176}px;border-radius:18px;background:var(--dark);color:#fff;padding:28px 34px">
    <div style="font-size:15px;font-weight:700;opacity:.7">첫 실증의 금융회사</div><div style="font-size:30px;font-weight:800;margin-top:10px">금융회사 한 곳</div><p style="font-size:20px;margin-top:12px;opacity:.9">그 건을 심사해 사거나 보완 사유를 돌려줍니다</p></div>
  </section>`);
  S.why = WHYS; S.rwa = RWAS;
  return S;
}

(async () => {
  const args = process.argv.slice(2);
  const name = args.find(a => !a.startsWith('--')) || 'final';
  const png = args.includes('--png');
  const T = THEMES[name];
  let all, css;
  if (T.full) { all = T.full.slides; css = T.full.css; } else {
    const B = T.base.slides;
    const S = slides(T);
    all = [B[0], B[1], S.why, S[0], S[1], B[2], S[2], S[3], S[4], S.rwa, S[5], S[6], S[7]];
    css = `${T.base.css}
    .s{${T.vars}}
    ${shared}${T.extra}`;
  }
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf8">${fonts}<style>
    @page{size:1600px 900px;margin:0}
    html,body{margin:0}
    .s{position:relative;width:1600px;height:900px;overflow:hidden;box-sizing:border-box;break-after:page}
    .s *{box-sizing:border-box}
    ${css}</style></head><body>${all.join('\n')}</body></html>`;
  const file = path.join(DIR, '.deck.build.html');
  fs.writeFileSync(file, html);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto('file://' + file);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  const over = await page.evaluate(() => [...document.querySelectorAll('section.s')].map((s, k) => {
    const R = s.getBoundingClientRect(); const bad = [];
    s.querySelectorAll('*').forEach(e => {
      if (e.closest('svg') && e.tagName !== 'text') return;
      if (!e.textContent.trim() || e.children.length) return;
      const r = e.getBoundingClientRect();
      if (r.right > R.right - 60 || r.bottom > R.bottom - 44) bad.push(e.textContent.trim().slice(0, 20) + ` [${Math.round(r.right - R.left)},${Math.round(r.bottom - R.top)}]`);
      // 부모 상자를 넘는 글
      const p = e.parentElement.closest('.card,.box,.band');
      if (p) { const q = p.getBoundingClientRect(); if (r.bottom > q.bottom + 1 || r.right > q.right + 1) bad.push('상자 넘침: ' + e.textContent.trim().slice(0, 20)); }
    }); return [...new Set(bad)];
  }));
  over.forEach((b, k) => b.length && console.log(`slide ${k + 1}:`, b.slice(0, 5)));
  const secs = await page.$$('section.s');
  if (png) { fs.mkdirSync(path.join(DIR, '.preview'), { recursive: true }); for (let i = 0; i < secs.length; i++) await secs[i].screenshot({ path: path.join(DIR, '.preview', `${name}-p${String(i + 1).padStart(2, '0')}.png`) }); }
  await page.pdf({ path: path.join(DIR, name === 'final' ? '알제_소개서.pdf' : `알제_소개서_${name.toUpperCase()}.pdf`), width: '1600px', height: '900px', printBackground: true });
  await browser.close();
  fs.unlinkSync(file);
  console.log(name, all.length, 'slides');
})();

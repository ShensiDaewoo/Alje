// shots_all.cjs 결과를 한 PDF로 묶는다. 역할마다 목차 한 장, 화면마다 한 장(그 화면 길이 그대로).
//   node video/shots_pdf.cjs <캡처 폴더> <출력 pdf>
const { chromium } = require('playwright');
const fs = require('fs');
const IN = process.argv[2] + '/', OUTF = process.argv[3];
const list = JSON.parse(fs.readFileSync(IN + 'list.json', 'utf8'));
const size = (f) => { const b = fs.readFileSync(IN + f); let i = 2; while (i < b.length) { const m = b[i + 1], L = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + L; } return [780, 1688]; };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const secs = [...new Set(list.map((x) => x.sec))];
  const parts = [];
  // 표지
  parts.push({ w: 900, h: 1300, html: `<div class="cov"><h1>알제 앱 화면 전체</h1><p>휴대폰 390 너비, 2배 해상도. 실제 앱을 로컬 검증기에 띄워 자동으로 찍었습니다. 화면의 거래는 합성 자료입니다.</p><ol>${secs.map((s) => `<li><b>${esc(s)}</b><ul>${list.filter((x) => x.sec === s).map((x) => `<li>${esc(x.title)}</li>`).join('')}</ul></li>`).join('')}</ol></div>` });
  let k = 0;
  for (const s of secs) for (const x of list.filter((y) => y.sec === s)) {
    const [iw, ih] = size(x.f), w = iw / 2, h = ih / 2; k++;
    parts.push({ w: w + 80, h: h + 150, html: `<div class="hd"><span>${esc(s)}</span><b>${k}. ${esc(x.title)}</b></div><img src="data:image/jpeg;base64,${fs.readFileSync(IN + x.f).toString('base64')}" style="width:${w}px;height:${h}px">` });
  }
  const pdfs = [];
  for (const [i, pt] of parts.entries()) {
    await p.setContent(`<!doctype html><meta charset="utf-8"><style>@page{margin:0}body{margin:0;font-family:"Pretendard","Noto Sans KR",sans-serif;background:#fff;color:#17181C}
      .hd{padding:22px 40px 16px;box-sizing:border-box;word-break:keep-all}.hd span{display:block;font-size:20px;color:#5F6470}.hd b{display:block;font-size:24px;line-height:1.3;margin-top:6px}
      img{display:block;margin:0 40px 40px;border:1px solid #D3D6DE}.cov{padding:60px}.cov h1{font-size:48px;margin:0 0 12px}.cov p{font-size:20px;color:#5F6470;line-height:1.5}
      .cov ol{font-size:22px;line-height:1.5;padding-left:28px}.cov ul{font-size:17px;color:#5F6470;margin:2px 0 12px;padding-left:20px}</style>
      <style>@font-face{font-family:"Pretendard";font-weight:100 900;src:url("data:font/woff2;base64,${fs.readFileSync(__dirname + '/../deck/fonts/PretendardVariable.woff2').toString('base64')}") format("woff2")}</style>${pt.html}`);
    await p.evaluate(() => document.fonts.ready);
    const h = Math.ceil(await p.evaluate(() => document.body.scrollHeight)) + 4;
    const f = OUTF + '.p' + String(i).padStart(3, '0') + '.pdf'; fs.writeFileSync(f, await p.pdf({ width: pt.w + 'px', height: h + 'px', printBackground: true, pageRanges: '1' })); pdfs.push(f);
  }
  require('child_process').execFileSync('pdfunite', [...pdfs, OUTF]); pdfs.forEach((f) => fs.rmSync(f)); console.log('pdf', OUTF, parts.length, '쪽');
  await b.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });

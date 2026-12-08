// 두 시안(R43, R42)이 같이 쓰는 자료와 도우미
const fs = require('fs');
const path = require('path');
const hist = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/stay_hist.json'), 'utf8'));

// 글꼴은 deck/fonts 에 둔 파일만 쓴다. 굽는 HTML 이 deck/ 에 놓이므로 상대 경로다.
const mono = w => `@font-face{font-family:"IBM Plex Mono";font-weight:${w};src:url("fonts/ibm-plex-mono-latin-${w}-normal.woff2") format("woff2");}`;
const fonts = `<style>
@font-face{font-family:"Pretendard";font-weight:100 900;src:url("fonts/PretendardVariable.woff2") format("woff2");}
${[400, 500, 600].map(mono).join('\n')}
@font-face{font-family:"Hanja";font-weight:700;src:url("fonts/noto-sans-kr-79-700-normal.woff2") format("woff2"),url("fonts/noto-sans-kr-84-700-normal.woff2") format("woff2");}
</style>`;

// 체류 시간 막대. fill(i, hours) 로 색을 정하고 r 은 윗모서리 둥글기
function bars({ w, h, gap = 6, r = 0, fill, base = 0 }) {
  const n = hist.bins.length, max = Math.max(...hist.bins);
  const bw = (w - gap * (n - 1)) / n;
  let out = '';
  hist.bins.forEach((v, i) => {
    const bh = Math.max(2, (v / max) * (h - base));
    const x = i * (bw + gap), y = h - bh;
    const rr = Math.min(r, bw / 2, bh);
    const d = `M${x},${h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + bw - rr} Q${x + bw},${y} ${x + bw},${y + rr} V${h} Z`;
    out += `<path d="${d}" fill="${fill(i, i * hist.bin_hours)}"/>`;
  });
  return { svg: out, bw, gap, x: hr => (hr / hist.bin_hours) * (bw + gap) - gap / 2 };
}

// 고리(도넛) 한 조각. 12시 방향에서 시계 방향으로 a0~a1 (0~1)
function arc(cx, cy, r, a0, a1) {
  const p = a => [cx + r * Math.sin(a * 2 * Math.PI), cy - r * Math.cos(a * 2 * Math.PI)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}

module.exports = { hist, fonts, bars, arc };

// 합성 견본: 적재허가(신청)서 사진 대신 쓰는 그림. 칸 이름만 서식에서 따왔고 배치는 실제 서식과 다르다.
// 적재승선자의 주민등록번호·주소 칸에는 가짜 값이 들어 있다(가리기 연습용).
export type Rect = { x: number; y: number; w: number; h: number };
export type SampleFields = {
  permitNo: string; bizRegNo: string; entryNo: string; vesselName: string; nationality: string; totalUsd: number; supplierLabel: string;
  masterName?: string; receivedAt?: string;
};

const W = 1000, H = 1400;

export function renderSamplePermit(f: SampleFields, opt: { masked?: boolean; scale?: number } = {}): { canvas: HTMLCanvasElement; sensitive: Rect[] } {
  const s = opt.scale ?? 1;
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * s); cv.height = Math.round(H * s);
  const g = cv.getContext('2d')!;
  g.scale(s, s);
  const font = (px: number, w = 400) => `${w} ${px}px "IBM Plex Sans KR", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", "WenQuanYi Zen Hei", sans-serif`;
  // 종이(약간 누런 복사지)와 그림자
  g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(0,0,0,0.035)';
  for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 1);
  g.strokeStyle = '#2b2b2b'; g.fillStyle = '#1d1d1d'; g.lineWidth = 1.4;

  g.font = font(14); g.fillText('[별지 서식] (합성 견본 · 칸 이름만 따옴)', 60, 70);
  g.font = font(34, 700); g.textAlign = 'center';
  g.fillText('외국 선박용품등 적재허가(신청)서', W / 2, 130);
  g.textAlign = 'left';

  const cell = (x: number, y: number, w: number, h: number, label: string, value: string, bold = false) => {
    g.strokeRect(x, y, w, h);
    g.font = font(15); g.fillStyle = '#444'; g.fillText(label, x + 10, y + 24);
    g.font = font(bold ? 22 : 20, bold ? 600 : 400); g.fillStyle = '#111'; g.fillText(value, x + 10, y + h - 16);
  };
  let y = 170;
  cell(60, y, 440, 80, '① 신청번호', f.permitNo, true);
  cell(500, y, 440, 80, '신청일자', f.receivedAt?.slice(0, 10) ?? '2026-12-03');
  y += 80;
  cell(60, y, 440, 80, '신청인 상호', f.supplierLabel || '영도 선용품 A(합성)');
  cell(500, y, 440, 80, '⑥ 사업자등록번호', f.bizRegNo);
  y += 80;
  cell(60, y, 440, 80, '⑨ 최종입항신고번호', f.entryNo, true);
  cell(500, y, 440, 80, '⑩ 선명', f.vesselName, true);
  y += 80;
  cell(60, y, 440, 80, '⑬ 국적', f.nationality);
  cell(500, y, 440, 80, '적재 장소', '부산항(합성)');
  y += 100;

  // 품목 표
  g.font = font(17, 600); g.fillText('적재 물품', 60, y + 4);
  y += 16;
  const cols = [60, 120, 520, 640, 780, 940];
  const head = ['번호', '품명', '수량', '단가(US$)', '금액(US$)'];
  g.strokeRect(60, y, 880, 44);
  head.forEach((h, i) => { g.font = font(15, 600); g.fillText(h, cols[i] + 10, y + 28); if (i) { g.beginPath(); g.moveTo(cols[i], y); g.lineTo(cols[i], y + 44 + 4 * 40); g.stroke(); } });
  const items = [['1', '식료품(합성)', '120 CT', '25.00'], ['2', '갑판 소모품(합성)', '40 EA', '60.00'], ['3', '기관실 소모품(합성)', '18 EA', '110.00'], ['4', '잡화(합성)', '1 LOT', '']];
  const amounts = [3000, 2400, 1980];
  amounts.push(Math.max(0, f.totalUsd - amounts.reduce((a, b) => a + b, 0)));
  items.forEach((it, i) => {
    const yy = y + 44 + i * 40;
    g.strokeRect(60, yy, 880, 40);
    g.font = font(16);
    it.forEach((t, k) => g.fillText(t, cols[k] + 10, yy + 27));
    g.fillText(amounts[i].toLocaleString('en-US', { minimumFractionDigits: 2 }), cols[4] + 10, yy + 27);
  });
  y += 44 + 4 * 40;
  g.strokeRect(60, y, 880, 54);
  g.font = font(18, 700); g.fillText('금액합계(US$)', 70, y + 35);
  g.fillText(f.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 }), cols[4] + 10, y + 35);
  y += 80;

  // 적재승선자(가릴 칸)
  g.font = font(17, 600); g.fillText('적재승선자', 60, y);
  y += 14;
  cell(60, y, 300, 80, '성명', '김합성');
  const idRect = { x: 360, y, w: 580, h: 80 };
  cell(360, y, 580, 80, '주민등록번호', '900101-1234567 (합성 값)');
  y += 80;
  const addrRect = { x: 60, y, w: 880, h: 80 };
  cell(60, y, 880, 80, '주소', '부산광역시 영도구 합성로 00, 000동 000호 (합성 값)');
  y += 110;

  // 선장 물품인수 확인란
  g.font = font(17, 600); g.fillText('선장 물품인수 확인란', 60, y);
  y += 14;
  cell(60, y, 220, 80, '직책', '선장(Master)');
  cell(280, y, 330, 80, '성명', f.masterName ?? 'MASTER (합성)');
  cell(610, y, 330, 80, '인수일시', f.receivedAt ?? '2026-12-03 10:20');
  y += 80;
  g.strokeRect(60, y, 880, 130);
  g.font = font(15); g.fillStyle = '#444'; g.fillText('서명 · 본선 스탬프', 70, y + 24);
  // 서명 흉내
  g.strokeStyle = '#1b3a7a'; g.lineWidth = 2.4; g.beginPath();
  g.moveTo(120, y + 95); g.bezierCurveTo(160, y + 40, 200, y + 120, 240, y + 70); g.bezierCurveTo(270, y + 40, 300, y + 110, 360, y + 80); g.stroke();
  // 본선 스탬프
  g.strokeStyle = '#a3243b'; g.lineWidth = 3; g.beginPath(); g.arc(760, y + 66, 50, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(760, y + 66, 38, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#a3243b'; g.font = font(14, 700); g.textAlign = 'center';
  g.fillText(f.vesselName.replace('합성선 ', ''), 760, y + 62); g.fillText('SHIP STAMP', 760, y + 82); g.textAlign = 'left';
  g.strokeStyle = '#2b2b2b'; g.lineWidth = 1.4; g.fillStyle = '#1d1d1d';
  y += 160;

  g.font = font(15); g.fillStyle = '#555';
  g.fillText('세관장 귀하 · 이 그림은 시연용 합성 견본이며 실제 서류가 아닙니다.', 60, Math.min(y, H - 40));

  // 대각선 워터마크
  g.save(); g.translate(W / 2, H / 2); g.rotate(-0.5);
  g.font = font(96, 700); g.fillStyle = 'rgba(160, 31, 107, 0.10)'; g.textAlign = 'center';
  g.fillText('합성 견본', 0, 0); g.restore();

  const sensitive = [idRect, addrRect];
  if (opt.masked) {
    g.fillStyle = '#000';
    sensitive.forEach((r) => g.fillRect(r.x + 4, r.y + 30, r.w - 8, r.h - 34));
  }
  return { canvas: cv, sensitive: sensitive.map((r) => ({ x: r.x + 4, y: r.y + 30, w: r.w - 8, h: r.h - 34 })) };
}

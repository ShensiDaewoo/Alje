// 선 아이콘(24px, currentColor). 알제 V3 시안의 탭·메뉴 아이콘 모양을 따른다.
// on=true면 시안의 '고른 탭'처럼 채운 모양(집·겹친 채권·막대)으로 그린다.
const P: Record<string, string> = {
  home: 'M3.5 11.2 12 4l8.5 7.2V19a1.5 1.5 0 0 1-1.5 1.5h-4.2v-5.6H9.2v5.6H5A1.5 1.5 0 0 1 3.5 19z',
  doc: 'M7 2.8h7.2L19 7.6V20a1.4 1.4 0 0 1-1.4 1.4H7A1.4 1.4 0 0 1 5.6 20V4.2A1.4 1.4 0 0 1 7 2.8zM14 3v4.8h4.8M9 12.6h6.4M9 16.4h6.4',
  layers: 'M12 3.5 21 8l-9 4.5L3 8zM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5',
  bars: 'M4 20.5V13h4v7.5zM10 20.5V8h4v12.5zM16 20.5V3.5h4v17z',
  search: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15.6 15.6 21 21',
  upload: 'M12 16V4m0 0-5 5m5-5 5 5M5 20h14',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  file: 'M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5M9 13h6M9 17h6',
  check: 'M4.5 12.5 9.5 17.5 19.5 6.5',
  ship: 'M4 13.5h16l-2 4.8a1.4 1.4 0 0 1-1.3.9H7.3a1.4 1.4 0 0 1-1.3-.9zM7 13.5V10h10v3.5M9.5 10V7.2h5V10',
  bank: 'M3 10h18L12 4zM5 10v8m4.5-8v8m5-8v8M19 10v8M3 20h18',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-6 9a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3 5.5',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z',
  pool: 'M3 17c2 0 2-1.5 4.5-1.5S10 17 12 17s2.5-1.5 4.5-1.5S19 17 21 17M3 12c2 0 2-1.5 4.5-1.5S10 12 12 12s2.5-1.5 4.5-1.5S19 12 21 12M7 8V4m5 4V3m5 5V5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  replay: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4M10 9l5 3-5 3z',
  advance: 'M4 12h12m0 0-4-4m4 4-4 4M20 5v14',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 1.8H4.4zM10 20.6a2.2 2.2 0 0 0 4 0',
  coins: 'M12 4c4.4 0 7.5 1.3 7.5 3S16.4 10 12 10 4.5 8.7 4.5 7 7.6 4 12 4zM4.5 7v4.5c0 1.7 3.1 3 7.5 3s7.5-1.3 7.5-3V7M4.5 11.5V16c0 1.7 3.1 3 7.5 3s7.5-1.3 7.5-3v-4.5',
  sheet: 'M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4zM4 8.5h16M8 12.5h8M8 16h8',
  chevR: 'M9 5l7 7-7 7',
  chevD: 'M6 9l6 6 6-6',
  user: 'M12 12.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4zM4.5 20.5c.8-4 3.8-6.3 7.5-6.3s6.7 2.3 7.5 6.3z',
};
const FILLED: Record<string, string> = {
  home: P.home,
  layers: 'M12 3.5 21 8l-9 4.5L3 8zM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5',
  bars: P.bars,
  user: P.user,
};
export function Icon({ name, size = 20, on = false, stroke = 1.8 }: { name: keyof typeof P | string; size?: number; on?: boolean; stroke?: number }) {
  const fill = on && FILLED[name] ? 'currentColor' : 'none';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={on && name === 'search' ? 2.6 : stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={(on && FILLED[name]) || P[name] || P.list} />
    </svg>
  );
}

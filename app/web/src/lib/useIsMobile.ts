import { useEffect, useState } from 'react';

const Q = '(max-width: 860px)';
/** 휴대폰 너비(860px 이하)인가. 휴대폰 전용 간단 화면을 그릴지 정할 때 쓴다. */
export function useIsMobile(): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(Q).matches);
  useEffect(() => {
    const mq = window.matchMedia(Q); const f = () => setM(mq.matches);
    f(); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

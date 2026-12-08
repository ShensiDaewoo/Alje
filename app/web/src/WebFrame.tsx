import { useEffect, useRef, useState } from 'react';

// 넓은 화면의 기본 모습: 휴대폰 앱 화면을 그대로(390x844) 가운데에 한 대 띄운다. 웹과 앱의 화면이 같다.
// 표로 넓게 보는 예전 화면은 「표로 넓게 보기」로 연다(localStorage 'alje-wide'). 자동 시험(webdriver)은 넓은 화면을 그대로 쓴다.
const ROLES: [string, string, string][] = [
  ['supplierA', '업체', '/s'], ['att1', '심사 담당', '/a'], ['admin', '금융회사', '/o'], ['investor', '투자자', '/i'], ['public', '공개 조회', '/p'],
];
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 저장 못 해도 화면은 돈다 */ } };

export function isFramed(): boolean {
  try {
    return window.matchMedia('(min-width: 861px)').matches && window.self === window.top && !window.navigator.webdriver && get('alje-wide') !== '1';
  } catch { return false; }
}

export function WebFrame() {
  const ref = useRef<HTMLIFrameElement>(null);
  const [role, setRole] = useState(() => get('hj-role') || 'supplierA');
  const [scale, setScale] = useState(1);
  const [src] = useState(() => { const q = new URLSearchParams(location.search); q.set('app', '1'); return `${location.pathname}?${q.toString()}${location.hash}`; });

  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerHeight - 64) / 866));
    fit(); window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = 'light'; document.body.classList.add('wf-body'); return () => document.body.classList.remove('wf-body'); }, []);

  // 안쪽 화면이 옮겨 가면 바깥 주소도 같은 길을 가리킨다
  const onLoad = () => {
    const w = ref.current?.contentWindow; if (!w) return;
    const sync = () => { try { history.replaceState(null, '', location.pathname + location.search + w.location.hash); setRole(get('hj-role') || 'supplierA'); } catch { /* 주소를 못 바꿔도 화면은 돈다 */ } };
    w.addEventListener('hashchange', sync); sync();
  };
  const pick = (id: string, home: string) => {
    set('hj-role', id); set('alje-started', '1'); setRole(id);
    const w = ref.current?.contentWindow; if (!w) return;
    w.location.hash = '#' + home; w.location.reload();
  };
  const wide = () => { set('alje-wide', '1'); location.reload(); };

  return (
    <div className="wf">
      <div className="wf-in">
        <section className="wf-copy">
          <img className="wf-mark" src="./brand/wordmark_navy.png" alt="알제" width={204} height={143} />
          <h1>바다의 거래<br />신뢰의 기록</h1>
          <span className="wf-bar" aria-hidden="true" />
          <p className="wf-lead">부산항에 들어온 배에 납품하고 받을 돈을<br />세관 허가서로 증빙하고 수금까지 추적합니다</p>
          <div className="wf-roles" role="group" aria-label="역할 고르기">
            {ROLES.map(([id, label, home]) => (
              <button key={id} type="button" className={id === role ? 'on' : ''} aria-pressed={id === role} onClick={() => pick(id, home)}>{label}</button>
            ))}
          </div>
          <p className="wf-foot">화면 속 값은 모두 합성 자료<button type="button" onClick={wide}>표로 넓게 보기</button></p>
        </section>
        <section className="wf-stage" style={{ height: 866 * scale }}>
          <div className="wf-phone" style={{ transform: `scale(${scale})` }}>
            <iframe ref={ref} title="알제 앱 화면" src={src} onLoad={onLoad} />
          </div>
        </section>
      </div>
    </div>
  );
}

/** 넓게 보기에서 앱 화면으로 돌아가는 단추. 사람이 넓게 보기를 고른 때만 보인다. */
export function mountBackPill() {
  if (get('alje-wide') !== '1' || window.self !== window.top) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'wf-back'; b.textContent = '앱 화면으로 보기';
  b.addEventListener('click', () => { try { localStorage.removeItem('alje-wide'); } catch { /* 그대로 다시 연다 */ } location.reload(); });
  document.body.appendChild(b);
}

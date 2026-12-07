// 공개·투자자 화면과 공용 등록부 시연의 경로. app.ts 가 한 줄로 등록한다(registerPublicRoutes).
//   POST /api/vessels/:key/departure     출항 서명(attest_departure). 운영자는 자리 0, 심사 담당은 자기 자리
//   POST /api/vessels/:key/public-calls  운영자(시연): 합성 공개 입항 기록 한 줄 넣기 / 출항 시각 넣기(체인 밖)
//   GET  /api/alerts/arrival[?vessel=]   입항 경보(ArrivalAlert 이벤트)
//   GET  /api/pool/extra                 후순위 예치·준비금 적립 나누기, 값 0인 지분 정리 가능 여부, 한도 설정값
//   POST /api/pool/write-down            값 0인 지분 정리(write_down_worthless). 누구나
//   GET  /api/public/real-record         실제 기록 한 줄(시연선 V-01, 체류 시간만)
//   GET  /api/registry                   공용 등록부(설계 시연) 상태
//   POST /api/registry/claim · /release  합성 금융회사 키로 잡기·놓기
import type { Ctx } from './ctx.ts';
import type { RoleId } from './keys.ts';
import { addPublicCall, arrivalAlerts, attestDeparture, poolExtra, realRecord, writeDown } from './publicx.ts';
import * as reg from './registry.ts';

type Req = { params: Record<string, string>; query: URLSearchParams; body: any; role: RoleId };
type RouteFn = (method: string, pattern: string, h: (r: Req) => Promise<unknown>) => void;

export function registerPublicRoutes(route: RouteFn, ctx: Ctx, h: { notSeeding: () => void; tx: (r: unknown) => unknown }) {
  route('POST', '/api/vessels/:key/departure', async (r) => { h.notSeeding(); return h.tx(await attestDeparture(ctx, r.role, r.params.key, r.body ?? {})); });
  route('POST', '/api/vessels/:key/public-calls', async (r) => addPublicCall(ctx, r.role, r.params.key, r.body ?? {}));
  route('GET', '/api/alerts/arrival', async (r) => arrivalAlerts(ctx, r.query.get('vessel')));
  route('GET', '/api/pool/extra', async () => poolExtra(ctx));
  route('POST', '/api/pool/write-down', async (r) => { h.notSeeding(); return h.tx(await writeDown(ctx, r.role, r.body ?? {})); });
  route('GET', '/api/public/real-record', async () => realRecord() ?? { label: '시연선 V-01', dwellHours: 0, source: '없음(data/portmis/calls.csv 를 찾지 못했습니다)', hidden: '' });
  route('GET', '/api/registry', async () => reg.registryView(ctx));
  route('POST', '/api/registry/claim', async (r) => h.tx(await reg.claim(ctx, r.role, r.body ?? {})));
  route('POST', '/api/registry/release', async (r) => h.tx(await reg.release(ctx, r.role, r.body ?? {})));
}

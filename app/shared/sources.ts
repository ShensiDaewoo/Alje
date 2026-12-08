// 공개 원천 대역과 경보(체인 밖)의 서버–화면 계약. 서버 app/server/src/sources.ts, 화면 app/web/src/api/sources.ts.
//   PORT-MIS 가져오기(G-030)   POST /api/public-calls/import    운영자. 줄마다 origin 실제|합성
//   가져온 줄                   GET  /api/public-calls/imported  실제 줄은 체류 시간만
//   대조 후보(G-032)           GET  /api/public-calls/match      tools/portcall_match.py. 서명은 하지 않는다
//   자기 채권 경보(G-029)      POST /api/sources/own-alerts      업체. tools/reconcile.py + tools/own_alerts.py
//   채무자 단위 경보(G-027)    GET  /api/alerts/debtor           매입 금융회사(관리자)만
//   선석 배정 단계 경보(G-028) GET  /api/alerts/berth            매입 금융회사·운영자. tools/berth_alert.py, 합성 선석 표
//   실제 줄의 출처 상태        GET  /api/public-calls/source     실시간(PORT-MIS OpenAPI, 키가 있을 때) 또는 파일 갱신, 마지막 갱신 시각
//   지금 갱신                  POST /api/public-calls/refresh    운영자. 실시간 조회를 한 번 하고, 안 되면 파일 갱신으로 돌아간다
import type { Money } from './types';
import type { LedgerInput } from './gate1';

export type CallOrigin = '실제' | '합성';

/** 가져오기 입력: CSV 글(origin 칸이 없으면 origin 으로 정한다) 또는 portmis_import.py 결과의 줄 */
export type ImportInput = {
  csv?: string; origin?: CallOrigin; since?: string;
  rows?: { vessel: string; callsign: string; name?: string; flag?: string; arr: string; dep?: string; berth?: string; agent?: string; origin: CallOrigin }[];
};
export type ImportRefusal = { line: number; code: string; reason: string };
export type ImportResult = {
  ok: true; tx: '';
  accepted: Record<CallOrigin, number>;
  /** 합성 줄 가운데 앱의 합성선(호출부호·선명이 같다)에 공개 입항 기록으로 붙은 수 */
  attached: number;
  /** 이미 있던 줄에 출항 시각이 새로 들어온 수(정박 중이던 배가 떠났다) */
  updated: number;
  refused: ImportRefusal[];
  message: string;
};

/** 가져온 줄. 실제 줄은 체류 시간만 내보낸다(날짜·시각·선석·선명·대리점은 화면에 보이지 않는다) */
export type ImportedCall =
  | { id: number; origin: '합성'; vessel: string; callsign: string; name: string; flag: string; arr: string; dep: string; arrUnix: number; depUnix: number | null;
      berth: string; agent: string; dwellHours: number | null; appVessel: { key: string; label: string } | null }
  | { id: number; origin: '실제'; label: string; dwellHours: number | null; hidden: string };
export type ImportedView = { rows: ImportedCall[]; counts: Record<CallOrigin, number>; note: string };

export type MatchCandidate = {
  arr: string; arrUnix: number; dep: string; name: string; callsign: string; berth: string; entryNo: string; origin: CallOrigin | ''; source: string;
  diffHours: number; notes: string[];
};
export type MatchResult = {
  vessel: string; label: string; name: string; callsign: string; arrival: number; confirmed: boolean;
  result: 'match' | 'none' | 'many'; candidates: MatchCandidate[]; reasons: string[];
};
export type MatchView = {
  windowHours: number; results: MatchResult[]; summary: { match: number; none: number; many: number }; note: string;
  source: 'tools/portcall_match.py' | 'mock';
};

export type OwnAlert = { invoice: string; debtor: string; remaining: string; due: string; vessel: string; arrival: string; origin: string; source: string; text: string };
export type OwnAlertsView = {
  asof: string; alerts: OwnAlert[]; refused: { invoice: string; vessel: string; code: string; reason: string }[]; note: string;
  callsUsed: number; source: 'tools/own_alerts.py' | 'mock';
};
export type OwnAlertsInput = LedgerInput;

export type DebtorAlert = {
  debtorKey: string; debtorName: string | null; overdueOpen: number; overdueOutstanding: Money;
  overdueVessels: { key: string; label: string | null }[];
  vessel: { key: string; label: string | null; name: string | null }; arrival: number;
  text: string;
};
export type DebtorAlertsView = {
  alerts: DebtorAlert[];
  /** 확인된 채무자 ↔ 그 채무자가 발주한 채권의 배 */
  index: { debtorKey: string; debtorName: string | null; vessels: { key: string; label: string | null }[]; overdueOpen: number }[];
  windowDays: number; note: string;
};

export type BerthAlert = { vessel: string; name: string; callsign: string; berth: string; eta: string; etaUnix: number; hours: number; overdueOpen: number; origin: string; text: string };
export type BerthAlertsView = {
  asof: string; days: number; alerts: BerthAlert[]; skipped: { vessel: string; code: string; reason: string }[]; caveat: string;
  watched: number; source: 'tools/berth_alert.py' | 'mock';
};

/** 실제 PORT-MIS 줄이 어디서 오는가. 키(PORTMIS_SERVICE_KEY)가 있고 부르기가 되면 실시간, 아니면 파일 갱신(내려받은 CSV) */
export type LiveSourceMode = '실시간' | '파일 갱신';
export type LiveSourceStatus = {
  mode: LiveSourceMode;
  /** 마지막으로 실제 줄을 갱신한 시각(unix 초, 실제 시간). 아직 없으면 null */
  lastUpdated: number | null;
  /** 마지막 갱신이 어디서 왔나 */
  lastFrom: LiveSourceMode | null;
  keyConfigured: boolean;
  /** 실시간 조회가 실패한 까닭(키 없음·연결 실패·결과 코드·필드 이름) */
  lastError: string | null;
  lastCount: { accepted: number; updated: number; read: number } | null;
  intervalMin: number;
  port: '부산(020)';
  /** 합성 견본 응답으로 시험 중이면 true(실제 응답이 아니다) */
  fixture: boolean;
  fallbackFile: string;
  note: string;
};
export const LIVE_NOTE = '실시간 조회는 공공데이터포털 PORT-MIS OpenAPI 키가 있을 때만 합니다. 실제 응답은 아직 받아 보지 못했습니다(필드 이름 미확인). 키가 없거나 부르기가 실패하면 내려받은 파일로 갱신합니다.';

export const MATCH_NOTE = '대조 스크립트가 후보를 찾았습니다. 서명은 운영자가 합니다.';
export const BERTH_CAVEAT = '합성 선석 표(포트아이 접근은 확인하지 못했습니다)';
export const IMPORT_NOTE = '실제 줄의 배에는 합성 채권, 연체, 경보를 붙이지 않습니다. 실제 줄은 체류 시간만 보입니다.';
export const REAL_HIDDEN = '날짜, 시각, 선석, 선명, 신고 대리점은 보이지 않습니다';
export const OWN_NOTE = '업체 자신의 장부에서 만든 경보입니다. 체인에 보내지 않고 점수에 들어가지 않습니다.';
export const DEBTOR_NOTE = '확인된 채무자(서류 대조로 정한 발주 회사)가 발주한 채권의 배만 잇습니다. 대리점이 같다는 것만으로는 잇지 않습니다. 매입 금융회사 화면에만 보입니다.';
/** 채무자 단위 경보가 보는 입항: 최근 14일(최대 정박 기간, 실제 시간) 안에 확정된 입항 */
export const DEBTOR_WINDOW_DAYS = 14;

/** data/portis/berth_schedule_synth.csv 와 같은 글(오프라인 모의가 쓴다. 서버 시험이 파일과 같은지 본다) */
export const BERTH_SCHEDULE_SYNTH = `# 합성 선석 표(포트아이 접근은 확인하지 못했습니다). 시연용으로 만든 표이고 실제 선석 배정이 아니다.
# eta_offset_h = 이 표를 읽은 시각(기준 시각)에서 몇 시간 뒤에 입항 예정인지(합성 상대 시각). 배는 앱의 합성선(호출부호, 선명)이다.
callsign,name,berth,eta_offset_h,origin
SYN1X,합성선 S-01,신선대 3선석(합성),96,합성
SYN2X,합성선 S-02,감만 2선석(합성),20,합성
SYN3X,합성선 S-03,자성대 1선석(합성),30,합성
SYN4X,합성선 S-04,북항 5부두(합성),150,합성
SYN5X,합성선 S-05,남항 묘박지(합성),40,합성
SYN8X,합성선 S-08,신항 2부두(합성),52,합성
`;

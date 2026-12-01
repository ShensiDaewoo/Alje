Busan (KRPUS) vessel-level foreign-going arrivals - PORT-MIS public inquiry
===========================================================================

SOURCE
  Korean Ministry of Oceans and Fisheries PORT-MIS, menu
  "항만민원 > 정보이용 > 선박운항 > 선박입출항현황" (UI-PM-SP-104-02.xml, nonLoginSvcMenuAt=Y, no login).
  JSON endpoint behind the page:
    POST https://new.portmis.go.kr/portmis/sp/vssl/vsch/selectSpVsslAllPagingList.do
    body {"dmaParam":{"prtAgCd":"020","ibobprtSe":"1","srchBeginEtryndDt":"YYYYMMDD",
                      "srchEndEtryndDt":"YYYYMMDD","reqstSe":"all","loginAt":"N",
                      "currentPageNo":"1","recordCount":"5000"}}
  (A JSESSIONID cookie from the websquare index page is obtained first.)
  prtAgCd 020 = 부산 (Busan regional office; covers 북항, 감천, 신항, 남외항 anchorages - berth names
  in laidupFcltyNm confirm 신항 and 감천 berths appear under 020; codes 021/022 return nothing).
  ibobprtSe 1 = 외항입항 (foreign-going arrivals). Date filter is on arrival date.
  reqstSe "all" returns one row per call carrying its latest report status (최초/변경/최종).
  Server limit: query span <= 730 days.

RETRIEVAL
  2026-12-01/02 UTC (see "retrieved_utc" in each JSON file). Window 2024-12-01 .. 2026-11-30.
  data/busan_arr_YYYYMM.json    monthly chunks (2024-12 .. 2025-10)
  data/busan_arr_YYYYMMDD.json  7-day chunks starting that date (2025-11-01 .. 2026-11-30)
  Each file: {"source", "params", "retrieved_utc", "rows": [...]} ; rows = raw records.
  The server intermittently resets connections; fetch_portmis.py retries.

KEY FIELDS (raw rows; Korean names from the page's own column definitions)
  vsslInnb        선박고유번호 (PORT-MIS vessel key; used as vessel id)
  clsgn           호출부호 (call sign)          vsslNm  선박명
  etryptYear/etryptCo  입항년도 / 입항횟수 (call counter; (vsslInnb,etryptYear,etryptCo) = unique call)
  etryptDt        입항일시 YYYYMMDDhhmm
  tkoffDt         출항일시 YYYYMMDDhhmm. Always filled; for vessels still in port it holds the declared
                  (planned) departure, sometimes months ahead - analyze.py drops those from stay stats.
  vsslNltyCd/Nm   선박국적 (flag, ISO-2)        bbcKorYn 국적취득조건부나용선 여부 (Korean BBCHP)
  vsslKndCd/vsslKindNm  선박종류 (vessel type)  grtg / intrlGrtg 총톤수 / 국제총톤수
  etryptPurpsNm   입항목적 (양적하, 급유, 선박수리, 선용품적재, 승무원교대 ...)
  laidupFcltyNm   계선시설명 (berth/anchorage)  prvsDpmprtPrtNm / nxlnptPrtNm 전출항지 / 차항지
  satmntEntrpsNm  신고업체명 (reporting agent)  satmntKorNmC 선사명
  reqstSeNm       신고구분 (최초/변경/최종)       ldadngFrghtClNm 화물명, ldadngTon 적재톤수
  crewCo, koranCrewCo, frgnrCrewCo  승무원수 (total / Korean / foreign)

DERIVED
  calls.csv   one row per unique call (written by analyze.py): vessel, callsign, name, flag, flag_nm,
              kind, group (type group used in analysis), gt, bbc, arr, dep, purpose, berth, prev,
              next, agent. Times are local (KST) as reported.
  results.txt output of analyze.py.

SCRIPTS (rerun)
  python3 -I fetch_portmis.py data 20241201 20251031            # monthly
  python3 -I fetch_portmis.py data 20251101 20261130 week       # weekly
  python3 -I analyze.py data calls.csv > results.txt

CAVEATS
  - Covers only foreign-going (외항) arrivals in Busan. Domestic (내항) calls excluded.
  - Vessel identity = PORT-MIS vsslInnb; a flag/call-sign change may or may not keep the key.
  - Stay = tkoffDt - etryptDt = time inside Busan port limits including anchorage waiting.
  - Re-entries after a short trip outside port limits count as separate calls (see sensitivity
    with >=14-day minimum gap in results.txt).

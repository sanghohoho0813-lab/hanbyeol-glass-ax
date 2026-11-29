# HANBYEOL GLASS AX

㈜한별강화(강화·배강도·접합 판유리 가공)를 위한 **Business AX + B2B 거래처 플랫폼**입니다. 개발: 미래에이아이랩

한 줄 요약: **견적 요청이 들어오는 순간 제조가능성·원판 배치·원가·납기·통합 생산을 계산해 수주 조건을 정하고, 같은 사건번호로 생산·검사·출하·청구·입금·원가 정산까지 이어서, 예상과 실제의 차이로 다음 판단을 보정하는 시스템**입니다.

> 이 저장소의 데모 데이터(회사·거래처·주문·금액)는 모두 가상입니다. 제조조건·원가는 "가설(수정 가능한 데모 설정값)"이며 한별강화 공장의 실제 값이 아닙니다. 실증 성과는 운영(LIVE) 데이터와 Baseline이 쌓인 뒤에만 말할 수 있습니다 — [EVIDENCE_PLAN.md](EVIDENCE_PLAN.md).

## 무엇이 들어 있나

| 영역 | 화면 | 핵심 |
|---|---|---|
| 운영 | 오늘의 업무 · 견적·수주 · 생산계획 · 품질·재작업 | 견적 엔진 판정(RECOMMEND/CONDITIONAL/REVIEW/BLOCKED) · 승인 스냅샷 · 유한용량 일정 · 긴급 주문 영향 미리보기 · 검사/재작업 · 정정은 대체 기록 |
| AX·최적화 | 원판·잔재 최적화 · 원가·수익성 · AX 코치 · 실증·성과 | 같은 조건 비교(일반 방식 vs 최적화 vs +잔재, 자동 검증) · 예상 vs 실제 원가 · 보정 제안(대표 승인) · 본인 업무 이벤트로만 검증되는 미션 · Proof Event · KPI 계약 |
| 고객·매출 | 거래처 · 출하·매출 | 거래처별 전환·마진·미수·재주문 주기 · 출하/인수/청구/입금 분리 |
| 관리 | 설정 · 운영 관리 | 제조조건·원가 버전(가설/확인) · 사용자·권한 · 운영 상태 · 백업 · 감사 기록 · CSV 내보내기 |
| 거래처 포털 | `/portal` | 견적 요청(도면 첨부) · 견적 수락/변경/거절 · 9단계 진행 · 인수 확인 · 재주문 · 문의 |
| 공개 | `/` `/products/*` `/quote` | 거래처 등록 문의 · 가공 범위(현재 제조조건) |

공통: Noto Sans KR · 테마 7종 · PC / Mobile / PC+Mobile(실제 390px 화면, 같은 로그인·같은 데이터, 주소 양방향 동기화) · 실시간 시계 · 투어·시연 모드(데모) · 왼쪽 아래 로그인 사용자와 개발사 표시.

## 빠른 시작 (로컬 데모)

```bash
npm install --legacy-peer-deps
APP_MODE=demo npm run dev        # http://localhost:3000 — 첫 요청 때 데모 데이터를 실제 명령으로 생성(약 6초)
```

로그인 화면이나 상단 데모 바에서 역할(대표·사무실·생산·거래처 5곳)을 골라 바로 들어갑니다. 실제 세션·실제 서버 권한이 그대로 적용됩니다.

로컬 DB는 프로젝트 밖 `~/.hanbyeol-glass-ax/pg-<APP_MODE>`(PGlite)에 저장됩니다. 운영 배포는 [SETUP.md](SETUP.md).

## 검사·테스트

| 명령 | 내용 | 마지막 결과 |
|---|---|---|
| `npm run typecheck` | TypeScript | 통과 |
| `npm run lint` | 프로젝트 규칙 7종 (거래처 조회 `select *` 금지, 쓰기 API 출처 확인, 엔진 결정성, 외부 이미지 금지 등) | 통과 |
| `npm test` | 단위 37 + 통합 73 (RLS·열 권한·멱등·충돌·사이클·백업/복원·코치·실증·검토 재발 방지) | 110/110 |
| 통합 — 실제 Postgres 16 | `TEST_DATABASE_URL=postgres://…` (운영 드라이버 · 비 슈퍼유저 소유자) | 73/73 |
| `npm run e2e` | Playwright 24 (운영 빌드 + 임시 DB): 실제 화면 폐쇄 루프, 격리, BLOCK 우회 불가, 첨부 보안, PC+Mobile 동기화, 테마, 390px, 접근성(색 대비 포함), 데모 초기화 | 24/24 (PGlite · Postgres) |
| `npm run e2e:live` | 운영 모드 빈 DB 최초 설정 → 첫 견적 (데모 기능 없음 확인) | 1/1 (PGlite · Postgres) |
| `npm run build` | 운영 빌드 | 통과 |
| `node scripts/smoke.mjs <URL>` | 배포 후 연기 시험 (읽기 위주) | 로컬 18/18 |

자세한 결과·점수·미검증 항목: [QA_REPORT.md](QA_REPORT.md)

## 구조

```
src/lib/engine/      계산 엔진 (순수 함수·시드 고정): 제조조건 검사 · 네스팅(Guillotine 다중 탐색 + 일반 방식 비교 + 검증) · 강화로 적재 · 유한용량 일정 · 원가 · 견적 판정 · KPI 계약
src/server/          DB(PGlite/Postgres 공용) · 마이그레이션 + 행 보안(RLS) · 명령 커널(멱등·낙관적 잠금·감사·이벤트) · 도메인 명령 · 조회 DTO · 백업 · 인증
src/app/ax/          내부 Business AX 화면
src/app/portal/      거래처 포털
src/app/api/         query · commands · files · auth · setup · backup · cron · demo · public
tests/unit|integration|e2e
supabase/migrations/ Supabase SQL Editor용 전체 스키마 (npm run db:sql 로 생성)
```

## 문서

- [PROJECT_SPEC.md](PROJECT_SPEC.md) — 전략·핵심 문제(가설)·KPI 계약·기능 연결·화면 구조
- [DECISIONS.md](DECISIONS.md) — 주요 결정과 이유 (기준서 v5.0 미첨부 포함)
- [PROJECT_STATE.md](PROJECT_STATE.md) — 지금 되는 것 / 가설 / 미검증 / 다음 할 일
- [QA_REPORT.md](QA_REPORT.md) — 테스트 결과 · 악마의 변호인 검토 · 점수(근거)
- [SETUP.md](SETUP.md) — 운영 배포(Vercel + Supabase) · 최초 설정 · 백업/복원 · 매일 점검
- [EVIDENCE_PLAN.md](EVIDENCE_PLAN.md) · [PROOF_EVENT_SCHEMA.md](PROOF_EVENT_SCHEMA.md) · [AX_COACH_PLAN.md](AX_COACH_PLAN.md)
- [RECOMMENDATIONS.md](RECOMMENDATIONS.md) — 한별강화 현장 확인 질문 · 다음 단계 제안

## 기밀

PROJECT_SPEC.md 등 일부 문서에는 고객사 내부 정보(재무 수치 등)가 들어 있습니다. 이 저장소는 비공개로 유지하고, 데모 화면·공개 화면에는 그런 수치를 넣지 않았습니다.

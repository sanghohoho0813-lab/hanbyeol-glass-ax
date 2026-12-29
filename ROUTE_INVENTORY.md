# ROUTE_INVENTORY — 화면·API 목록

화면 접근은 두 번 확인한다: 화면(메뉴·역할 안내)과 서버(조회·명령 권한). 메뉴에 없는 역할이 주소를 직접 쳐도 서버가 데이터를 주지 않는다.
- `/ax/**` 내부 화면 — 로그인한 내부 직원 (거래처 계정은 포털로 보냄)
- `/portal/**` 거래처 포털 — 거래처 계정 · 대표·사무실은 `?preview=<거래처>` 읽기 전용 미리보기
- 공개 화면 — 로그인 전 (회사·제품 소개 · 견적 문의)

아래 표는 `src/app` 파일에서 자동으로 만든다 (`npm run docs:gen`).

## 화면

<!-- GEN:pages -->
화면 35개

| 경로 | 메뉴 | 볼 수 있는 역할 |
|---|---|---|
| `/` |  | 누구나 (로그인 전) |
| `/ax` | 오늘의 업무 | 대표, 사무실(영업), 생산 |
| `/ax/admin` | 운영 관리 | 대표, 사무실(영업) |
| `/ax/coach` | AX 코치 | 대표, 사무실(영업), 생산 |
| `/ax/customers` | 거래처 | 대표, 사무실(영업) |
| `/ax/customers/[customerId]` |  | 내부 (상위 메뉴 권한) |
| `/ax/evidence` | 실증·성과 | 대표, 사무실(영업), 생산 |
| `/ax/finance` | 출하·매출 | 대표, 사무실(영업), 생산 |
| `/ax/finance/shipments/[shipmentId]/print` |  | 내부 (상위 메뉴 권한) |
| `/ax/optimize` | 원판·잔재 최적화 | 대표, 사무실(영업), 생산 |
| `/ax/orders/[orderId]` |  | 내부 (상위 메뉴 권한) |
| `/ax/production` | 생산계획 | 대표, 사무실(영업), 생산 |
| `/ax/production/plans/[planId]` |  | 내부 (상위 메뉴 권한) |
| `/ax/production/plans/[planId]/print` |  | 내부 (상위 메뉴 권한) |
| `/ax/profit` | 원가·수익성 | 대표 |
| `/ax/quality` | 품질·재작업 | 대표, 사무실(영업), 생산 |
| `/ax/quotes` | 견적·수주 | 대표, 사무실(영업), 생산 |
| `/ax/quotes/[rfqId]` |  | 내부 (상위 메뉴 권한) |
| `/ax/quotes/[rfqId]/print/[quoteId]` |  | 내부 (상위 메뉴 권한) |
| `/ax/quotes/new` |  | 내부 (상위 메뉴 권한) |
| `/ax/settings` | 설정 | 대표, 사무실(영업), 생산 |
| `/ax/why` | 왜 이 시스템인가 | 대표, 사무실(영업), 생산 |
| `/login` |  | 누구나 (로그인 전) |
| `/portal` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/account` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/history` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/inquiries` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/orders/[orderId]` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/orders/[orderId]/print/[shipmentId]` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/request` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/rfq/[rfqId]` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/portal/rfq/[rfqId]/print/[quoteId]` |  | 거래처 (내부 대표·사무실은 읽기 전용 미리보기) |
| `/products/[slug]` |  | 누구나 (로그인 전) |
| `/quote` |  | 누구나 (로그인 전) |
| `/setup` |  | 누구나 (로그인 전) |
<!-- /GEN:pages -->

## API

모든 쓰기 API는 같은 출처(origin) 확인 · 로그인 세션 · 요청 번호(Idempotency-Key)를 요구한다. 명령은 `/api/commands`, 조회는 `/api/query` 하나로 받아 등록부 이름으로 실행한다 (등록되지 않은 이름은 거부).

<!-- GEN:api -->
API 22개

| 경로 | 메서드 |
|---|---|
| `/api/auth/login` | POST |
| `/api/auth/logout` | POST |
| `/api/auth/me` | GET |
| `/api/auth/password` | POST |
| `/api/auth/prefs` | GET, POST |
| `/api/backup` | GET |
| `/api/commands` | POST |
| `/api/cron/daily` | GET |
| `/api/demo/accounts` | GET · 데모 배포 전용(운영 404) |
| `/api/demo/course` | POST · 데모 배포 전용(운영 404) |
| `/api/demo/login` | POST · 데모 배포 전용(운영 404) |
| `/api/demo/reset` | POST · 데모 배포 전용(운영 404) |
| `/api/files/[id]` | GET |
| `/api/files` | POST |
| `/api/gw/[...path]` | GET, POST |
| `/api/health` | GET |
| `/api/ops` | GET |
| `/api/public/capabilities` | GET |
| `/api/public/lead` | POST |
| `/api/query` | POST |
| `/api/setup/restore` | POST |
| `/api/setup` | GET, POST |
<!-- /GEN:api -->

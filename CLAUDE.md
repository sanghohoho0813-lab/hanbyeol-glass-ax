# CLAUDE.md — HANBYEOL GLASS AX 작업 지침 (영구)

> 이 저장소에서 일하는 사람·AI가 **매번 먼저 읽는** 문서입니다. 길게 쓰지 않고, 자세한 내용은 아래 문서로 연결합니다.
> 개발: 미래에이아이랩 · 고객사: ㈜한별강화 (단일 회사 · 판유리 강화·배강도·접합 가공) · 기준: AX Platform Unified Design & Development System **v5.2 (최상위)** + v5.1 요약 반영 (원문은 다른 고객사 자료가 섞여 있어 저장소에 넣지 않음)

## 1. 목표 (바꾸지 않는다)

㈜한별강화를 **데이터로 판단하는 판유리 가공 회사**로 만드는 Business AX + B2B 거래처 플랫폼.

| 가치 | 뜻 |
|---|---|
| A. 제조 경쟁력 | 수주 전 원가·생산능력·납기를 계산해 손해 보는 주문·납기 사고를 줄인다 |
| B. B2B 플랫폼 매출 | 거래처가 전화 없이 요청·견적 확인·발주·진행 확인 → 회신 속도·재주문 |
| C. 자체 제조 판단 기술 | 원판·잔재 배치, 통합 생산, 강화로·다공정 제약, 예상 vs 실제 정산을 같은 사건번호로 쌓아 판단 기준을 계속 보정 |

동일 조건 비교와 현장 검증 없이 경쟁 제품·상용 SW보다 낫다고 말하지 않는다. 업종(회사 유형)을 바꾸거나 다른 업종 기능을 넣지 않는다.

## 2. 필수 문서 (작업 전 확인 · 작업 후 갱신)

| 문서 | 용도 |
|---|---|
| [PROJECT_MASTER_PLAN.md](PROJECT_MASTER_PLAN.md) | 장기 목표·핵심 기술 로드맵·마일스톤·품질 목표 |
| [PROJECT_STATE.md](PROJECT_STATE.md) | 지금 무엇이 되어 있고 무엇이 안 되어 있는가 (릴리스 단계) |
| [BACKLOG.md](BACKLOG.md) | 다음 일 (가치·우선순위·수락 시험·필요한 외부 입력) |
| [DECISIONS.md](DECISIONS.md) | 결정과 이유 (D-xx) |
| [QA_REPORT.md](QA_REPORT.md) | 시험 결과·점수 (실행 기록 근거만) |
| [RECOMMENDATIONS.md](RECOMMENDATIONS.md) | 남은 위험·권고 |
| [EVIDENCE_PLAN.md](EVIDENCE_PLAN.md) | 실증 방법 (Baseline·KPI·표본) |
| [AI_ACTION_REGISTRY.md](AI_ACTION_REGISTRY.md) | AI 버튼 등록부 (작동 방식·권한·시험) |
| [VIEW_MODE_MATRIX.md](VIEW_MODE_MATRIX.md) | 기본 보기 / 간편하게 보기 화면별 차이 |
| [MOBILE_PARITY_MATRIX.md](MOBILE_PARITY_MATRIX.md) | v5.2 역할별 PC 기능 ↔ 실제 휴대폰 경로 (빠짐 없어야 함) |
| [DEVICE_VIEW_MATRIX.md](DEVICE_VIEW_MATRIX.md) | v5.2 기기 보기 4종 × 넓은/좁은 화면 · 전환·복귀 경로 |
| [HEADER_NAV_SETTINGS_CONTRACT.md](HEADER_NAV_SETTINGS_CONTRACT.md) | v5.2 상단 바(시계)·왼쪽 전체 메뉴·화면 설정·보기 색 계약 |
| [PROJECT_SPEC.md](PROJECT_SPEC.md) · [SETUP.md](SETUP.md) · [GO_LIVE.md](GO_LIVE.md) · [DEMO_SCRIPT.md](DEMO_SCRIPT.md) | 사양 · 설치/배포 · 운영 전환 · 시연 |
| 자동 생성: PERMISSION_MATRIX · ROUTE_INVENTORY · DATA_DICTIONARY · STATE_MACHINE | `npm run docs:gen` (시험이 코드와 대조) |

## 3. 명령

```bash
npm install --legacy-peer-deps
APP_MODE=demo npm run dev            # 로컬 데모 (로그인 화면 없이 AX ↔ 거래처 포털 전환)
npm run typecheck && npm run lint    # 타입 · 프로젝트 규칙 8종 (편측 테두리 포함)
npm test                             # 단위 + 통합 (PGlite)
npm run test:db                      # 실제 Postgres (TEST_DATABASE_URL)
npm run e2e && npm run e2e:live      # 데모·운영 E2E (Playwright)
npm run e2e:split                    # 같은 데모 E2E를 3묶음으로 동시에 (내용·기준 같음 · 빠름)
npm run perf                         # 3년치 규모 조회·명령 속도 (실제 Postgres · 이 컴퓨터 기준)
npm run qa:all -- --db               # 전부 + 실행 기록 (test-results/qa-runs)
npm run docs:gen && npm run db:sql   # 생성 문서 · Supabase 스키마 SQL
npm run verify:deploy -- --wait 300  # v5.2 Q24: 배포 커밋 = 로컬 HEAD · 주요 화면 200 (읽기만)
```

## 4. 짧은 요청이 오면 (예: "다음 단계 고도화해줘", "추가 고도화해줘", "완성도를 더 높여줘")

아래 8단계를 차례로 실행한다. 단계를 건너뛰었으면 보고에 그렇게 적는다.

1. **현황 조사** — 최신 커밋·CI·PROJECT_STATE·BACKLOG·QA_REPORT·실제 화면(배포 데모 포함) 확인
2. **차이 분석** — 목표(§1)·v5.1 게이트(Q13~Q17)·**v5.2 게이트(Q18~Q24, §8)**·사용자 최근 피드백 대비 부족한 점 — 모바일 동등성·기기 보기 복귀는 매번 먼저 확인
3. **범위 결정** — 우선순위: 보안·데이터 손실·허위 결과·핵심 업무 실패 → 제조 계산·데이터 정합성 → 업무 흐름·운영 안정성 → 핵심 제조 기술·경제 가치 → 고객 플랫폼·매출 → 디자인·UX → 성능·유지보수·확장성
4. **구현** — 기존 기능·데이터 보존, 전면 재개발 금지, 작은 단위로
5. **독립 레드팀** — 보안·데이터·정직성·UX 관점으로 따로 검토 (자기 검토를 외부 전문가 검증이라고 부르지 않는다)
6. **수정·재검토** — 발견 결함마다 재발 방지 시험 추가
7. **전체 회귀** — 타입·lint·빌드·단위/통합·실제 Postgres·권한·E2E·**실제 휴대폰 컨텍스트(09-v52)와 PC 안의 모바일 미리보기를 따로**·테마 7종·데이터 정합성·시각·AI 버튼·두 보기 · 푸시 후 `verify:deploy`(Q24)
8. **문서·인계** — PROJECT_STATE·QA_REPORT·BACKLOG·DECISIONS 갱신 → 커밋·푸시 → 한국어 보고(결론 먼저: 개선 전후·구현·결함·시험·완성도·한계·다음 우선순위·커밋·소요 시간)

## 5. 금지 (예외 없음)

- **화면 크기를 이유로 기능 삭제·숨김** (표현은 달라도 같은 권한이면 같은 기능 — PC에만 있는 버튼·설정 금지) · 기기 보기 전환 후 **복귀 버튼이 사라지는 구조** · 전체 메뉴를 아래에서 올라오는 시트·오른쪽 서랍으로 · **시계를 메뉴 안에만** 두기 · 휴대폰 기능을 "나중에" 미루는 개발 (v5.2)
- 동작하는 기능의 불필요한 삭제·전면 재개발 · 데이터·이력 손실 · 회사 유형 변경 · 관련 없는 기능 추가
- 제조조건·원가·실측값·개선율을 지어내기 · 데모 데이터를 실적처럼 표시 · Baseline 없이 개선율 표시 · 실측/재현시험/시뮬레이션/목표값 혼합
- 규칙 기반 계산을 학습 AI처럼 표현 · 장식용 AI 버튼 · 근거 없는 안전·기술 우위·인증·자금·투자 보장
- 편측 강조 테두리 (카드 한쪽 색 띠·두꺼운 한쪽 테두리·inset 띠)
- 보기 전환 때 기능·데이터 손실 · AI·첨부·API로 서버 권한 우회 · 거래처에 원가·마진·다른 거래처·내부 생산전략 노출 (화면 숨김이 아니라 서버·DB에서 차단)
- 운영 오류 시 데모 데이터로 자동 전환
- 시험 삭제·기준 완화·통과 허위 보고 · 알려진 치명 결함을 둔 채 완료 선언 · 점수 부풀리기
- 개인정보·영업비밀·자격증명 노출 · 다른 고객사 코드·데이터 복사 · 참고 이미지를 한별강화 실제 시설·실적처럼 표시

## 6. 승인이 필요한 일 (먼저 묻는다)

실제(운영) DB 변경 · 운영 배포 설정 변경 · 유료 API·과금 · 파괴적 작업(삭제·덮어쓰기 복원) · 큰 범위 변경 · 되돌릴 수 없는 작업 · LLM 연동(키·비용 한도). 이 저장소의 작업 브랜치에 커밋·푸시하는 것은 평소 작업에 포함된다 (데모 배포가 이 브랜치를 따라감).

## 7. 품질 기준

- 목표: Strategy · Product · Production Readiness 각 95 이상, P0 = 0, 핵심 P1 = 0 — **부풀리지 않는다**. Q13~Q24 필수 게이트 중 하나라도 실패하면 점수와 상관없이 완료가 아니다 (모바일 업무 접근 누락·기기 보기 복귀 불가 = 핵심 P1 이상). 코드 완성도 · 운영 준비도 · 현장 성과는 따로 적는다 (현장 성과는 실측 전까지 "미검증").
- 릴리스 단계: PILOT READY(코드·로컬, 조건부)까지. LIVE VERIFIED · IMPACT VERIFIED는 현장 운영·실측 후에만.

## 8. v5.2 UI 표준 (영구 · 새 화면·기능에도 처음부터 적용)

| 항목 | 기준 | 코드 · 시험 |
|---|---|---|
| 기기 보기 | 실제 기기에 맞게(기본) · PC · 모바일 · PC+모바일 — PC와 휴대폰 모두 선택 가능 · 탭별 기억 · 새 링크는 '기기에 맞게' | `src/lib/shared/deviceViews.ts` · `DeviceStage.tsx` · Q19 |
| 공통 제어 | 데모 바·기기 보기 도구 막대는 화면 내용 바깥(위)에 항상 · 미리보기 iframe 안 설정은 부모에 요청 · `?frame=`을 새 창으로 열어도 갇히지 않음 · 재귀 미리보기 금지 | DEVICE_VIEW_MATRIX · Q19 |
| 상단 시계 | 내부 AX·거래처 포털 상단에 `2026.11.30 (월) 12:40:08` (KST·초 단위) — PC·휴대폰 모두, 메뉴를 열지 않아도 | `src/lib/shared/clock.ts` · `LiveClock` · Q20 |
| 왼쪽 전체 메뉴 | 휴대폰 ☰ = 하단 '전체' = 같은 왼쪽 서랍 · PC 사이드바와 같은 그룹·순서·권한 · 현재 위치 표시 · 폭 min(88vw,340px) | AxShell·PortalShell · Q21 |
| 화면 설정 | PC·휴대폰 같은 항목: 보기 방식 · 기기 보기 · 테마 7 · 글자 크기 · 움직임 · 도움말·시연(투어·설명·시연 코스·고객 화면 미리보기) | `PrefsModal` · Q18·Q22 |
| 보기 색 | 기본 보기 블루(#EAF1FF/#315B9D) · 간편하게 보기 민트(#E5F5EF/#17654F) · 선택은 색+테두리+굵기+aria | `view.tsx` · Q22 |
| 휴대폰 화면 | 360·390·430px 가로 넘침 0 · 주요 조작 44px 이상 · 시계·현재 위치 잘림 없음 | Q23 |
| 코드 대신 이름 | 재질·원판·이벤트 코드를 화면에 내보내지 않는다 (거래처: 서버에서 · 내부: `useGlass()` · 이벤트: `EVENT_LABEL`) | D-48 · `14·15-walk` |
| 같은 숫자는 계산 하나 | 출하 예상 `shipForecast` · 거래처 날짜 문장 `shipOutlook` · 원판 소요 `materialPlan` · 남은 공정 `remainingWork` · 늦음 판단 `atRisk` · 대안 사양 `specFix` · 거래처별 실제 마진 `customerMargins` — 화면마다 따로 계산하지 않는다 | D-47 · D-50 · D-51 · D-53 · D-55 |
| 일정·재고를 바꾸는 명령 | `command({ planning: "RESCHEDULE" \| "LOCK" })`을 단다 (잠금 → 전후 비교 → 전체 재계산) · 명령 안에서 따로 잠그지 않는다 | D-51 · `redteam7.test.ts` |
| 입력 창·숫자 칸 | 커서 이동은 창이 열릴 때 한 번만 (`useOverlay`) · 입력칸이 있는 `Modal`에는 `discard`(지우는 방법), 아래 닫기 버튼은 `CloseButton` · 숫자는 `Input` 하나로 (휠 무시) · 음수를 치게 하지 않는다 · 새 입력 화면은 E2E에서 `fill`만 쓰지 말고 자판으로도 친다 | D-56 · `walker.ts` · `20-screens` |
| 조사 | 값 뒤의 조사는 `josa(값, "을")` — '을(를)'을 직접 쓰지 않는다 | `josa.test.ts` |
| 날짜 표기 | 표 칸 `day()` · 문장 `dayText()` · 원본 `2026-12-30` 형식을 화면에 내보내지 않는다 | `20-screens` |
| 배포 대조 | 푸시 후 배포 커밋 = 로컬 HEAD 확인 · 확인 못 하면 NOT RUN으로 보고 (로컬 통과를 배포 검증이라 쓰지 않음) | `scripts/verify-deploy.mjs` · Q24 |

새 기능을 추가할 때는 MOBILE_PARITY_MATRIX에 PC 진입·휴대폰 진입을 함께 적는다.

# CLAUDE.md — HANBYEOL GLASS AX 작업 지침 (영구)

> 이 저장소에서 일하는 사람·AI가 **매번 먼저 읽는** 문서입니다. 길게 쓰지 않고, 자세한 내용은 아래 문서로 연결합니다.
> 개발: 미래에이아이랩 · 고객사: ㈜한별강화 (단일 회사 · 판유리 강화·배강도·접합 가공) · 기준: AX Platform Unified Design & Development System v5.1 요약 반영 (원문은 다른 고객사 자료가 섞여 있어 저장소에 넣지 않음)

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
npm run qa:all -- --db               # 전부 + 실행 기록 (test-results/qa-runs)
npm run docs:gen && npm run db:sql   # 생성 문서 · Supabase 스키마 SQL
```

## 4. 짧은 요청이 오면 (예: "다음 단계 고도화해줘", "추가 고도화해줘", "완성도를 더 높여줘")

아래 8단계를 차례로 실행한다. 단계를 건너뛰었으면 보고에 그렇게 적는다.

1. **현황 조사** — 최신 커밋·CI·PROJECT_STATE·BACKLOG·QA_REPORT·실제 화면(배포 데모 포함) 확인
2. **차이 분석** — 목표(§1)·v5.1 게이트(Q13~Q17)·사용자 최근 피드백 대비 부족한 점
3. **범위 결정** — 우선순위: 보안·데이터 손실·허위 결과·핵심 업무 실패 → 제조 계산·데이터 정합성 → 업무 흐름·운영 안정성 → 핵심 제조 기술·경제 가치 → 고객 플랫폼·매출 → 디자인·UX → 성능·유지보수·확장성
4. **구현** — 기존 기능·데이터 보존, 전면 재개발 금지, 작은 단위로
5. **독립 레드팀** — 보안·데이터·정직성·UX 관점으로 따로 검토 (자기 검토를 외부 전문가 검증이라고 부르지 않는다)
6. **수정·재검토** — 발견 결함마다 재발 방지 시험 추가
7. **전체 회귀** — 타입·lint·빌드·단위/통합·실제 Postgres·권한·E2E·모바일·테마 7종·데이터 정합성·시각·AI 버튼·두 보기
8. **문서·인계** — PROJECT_STATE·QA_REPORT·BACKLOG·DECISIONS 갱신 → 커밋·푸시 → 한국어 보고(결론 먼저: 개선 전후·구현·결함·시험·완성도·한계·다음 우선순위·커밋·소요 시간)

## 5. 금지 (예외 없음)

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

- 목표: Strategy · Product · Production Readiness 각 95 이상, P0 = 0, 핵심 P1 = 0 — **부풀리지 않는다**. 코드 완성도 · 운영 준비도 · 현장 성과는 따로 적는다 (현장 성과는 실측 전까지 "미검증").
- 릴리스 단계: PILOT READY(코드·로컬, 조건부)까지. LIVE VERIFIED · IMPACT VERIFIED는 현장 운영·실측 후에만.

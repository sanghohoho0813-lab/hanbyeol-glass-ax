# SETUP — 설치 · 운영 배포 · 최초 설정 · 백업/복원

## 1. 배포 종류 (섞이지 않게)

| | 데모(demo) | 운영(live) |
|---|---|---|
| 목적 | 영업·시연·교육 | 한별강화 실제 업무 |
| 데이터 | 빈 DB면 첫 요청에서 가상 데이터 자동 생성 | 최초 설정 화면에서 회사·대표 계정 1회 생성 |
| 데모 로그인·초기화 API | 있음 | **없음 (404)** |
| 실증 표본 | DEMO (성과로 쓸 수 없음) | LIVE만 |

`APP_MODE`와 DB에 기록된 배포 종류(`system_meta.deployment_kind`)가 다르면 **모든 요청을 503(MODE_MISMATCH)으로 거부**합니다. 오류가 나도 가상 데이터로 자동 전환하지 않습니다. 데모 DB와 운영 DB는 반드시 다른 DB를 쓰세요.

## 2. 로컬

```bash
npm install --legacy-peer-deps
APP_MODE=demo npm run dev          # 데모
APP_MODE=live npm run dev          # 운영 모드 시험 → http://localhost:3000/setup
```

`DATABASE_URL`을 비우면 `~/.hanbyeol-glass-ax/pg-<APP_MODE>`(PGlite 파일 DB)를 씁니다. 프로젝트 폴더 안에 두지 않는 이유: 개발 서버가 DB 파일 쓰기를 코드 변경으로 보고 화면을 계속 새로 고칩니다.

> 주의: `next build`를 개발 서버와 같은 폴더(`.next`)에서 돌린 뒤 개발 서버를 켜면 화면이 계속 새로 고쳐질 수 있습니다. 이때는 `.next`를 지우고 다시 켜세요. E2E는 `.next-e2e`를 따로 씁니다.

## 3. 운영 배포 (Vercel + Supabase)

1. **Supabase 프로젝트** 생성 (리전: 서울 권장) → Project Settings → Database → **Transaction pooler(포트 6543)** 연결 문자열 복사.
2. (선택) Supabase SQL Editor에 `supabase/migrations/001_hanbyeol_glass_ax.sql` 붙여넣고 실행. 하지 않아도 서버가 처음 연결할 때 같은 SQL을 자동 적용합니다(멱등).
3. **Vercel 프로젝트** 연결 → Environment Variables:

| 이름 | 값 |
|---|---|
| `APP_MODE` | `live` |
| `DATABASE_URL` | `postgres://...:6543/postgres?sslmode=require` |
| `SETUP_CODE` | 충분히 긴 임의 문자열 (최초 설정·복원 보호 · 운영 필수) |
| `CRON_SECRET` | 임의 문자열 (매일 점검 호출 보호) |
| `FILE_LINK_SECRET` | 16자 이상 임의 문자열 (첨부 공유 링크 서명 · 운영에서 없으면 링크 발급 거부) |
| `DB_POOL_MAX` | 기본 5 |

4. 배포 → `https://<도메인>/api/health` 가 `{"ok":true,"mode":"live"}` 인지 확인.
5. `https://<도메인>/setup` → 설정 코드·회사명·대표 이메일·비밀번호 → 생성 후 자동 로그인.
6. **설정 → 제조조건/원가**를 공장 기준으로 바꾸고 "공장 확인 완료"/"실제 원가표와 대조" 체크로 새 버전 저장. **운영 관리 → 사용자 추가**로 사무실·생산 계정, **거래처 → 계정 발급**으로 거래처 계정을 만듭니다 (임시 비밀번호는 한 번만 표시 · 첫 로그인 때 변경 강제).
7. `node scripts/smoke.mjs https://<도메인>` 으로 연기 시험.

`vercel.json`: 리전 `icn1`(서울), 매일 00:10(KST) `/api/cron/daily` — 유효기간 지난 견적 만료 · 업무 이벤트 → Proof Event 반영. Vercel Cron은 `Authorization: Bearer $CRON_SECRET` 을 자동으로 붙입니다.

## 4. 데모 배포

위와 같되 `APP_MODE=demo` 와 **별도의 DB**. 빈 DB면 첫 요청에서 데모 데이터가 만들어집니다. 상단 데모 바의 "초기화"는 데모 DB에서만 동작합니다 (운영 회사가 있으면 거부).

## 5. 백업 · 복원

- 백업: 대표 계정 → 운영 관리 → 운영 상태·백업 → **백업 내려받기** (`.json.gz`, 표마다 sha256 · 첨부 포함 · 감사 기록에 남음). 주 1회 이상 + 큰 설정 변경 전 권장.
- 복원: **빈 DB에서만** — 새 Supabase DB로 배포 → `/setup` → "백업 파일로 복원" (설정 코드 필요). 무결성이 맞지 않거나, 데모 백업을 운영에(또는 반대) 넣으면 거부합니다. 운영 DB 덮어쓰기 복원은 지원하지 않습니다(실수로 인한 손실 방지).
- 검증: `tests/integration/ops.test.ts` 의 백업 → 변조 감지 → 빈 DB 복원 → 복원 DB에서 행 보안·새 명령 동작.

## 6. 운영 점검

- `/api/health` (공개, 민감정보 없음): DB 연결 · 마이그레이션 누락 · 모드 일치
- 운영 관리 → 운영 상태: 배포 모드 · 스키마·보안 정책 적용 · 세션 · 매일 점검/설정 코드 설정 여부 · 최근 서버 오류(대표만)
- 서버 오류는 사용자에게 일반 메시지만 보이고 상세는 `error_log`에 남습니다.

## 7. 알려진 운영 제약

- 요청 횟수 제한은 서버 인스턴스 메모리 기준입니다 (Vercel 여러 인스턴스에서는 느슨함). 공개 문의 폼 남용이 보이면 Vercel Firewall 규칙이나 공유 저장소 기반 제한을 추가하세요.
- 첨부는 DB(bytea)에 저장합니다 (파일당 10MB). 첨부가 많아지면 Supabase Storage로 옮기는 것을 검토하세요.
- 문자·알림톡·이메일 발송, 전자세금계산서 국세청 연동, 결제는 포함하지 않습니다.

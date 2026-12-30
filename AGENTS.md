# Project Agent Rules — Lotto 6/45 Science & EV Optimizer

> 이 파일은 새 PC나 새 세션에서 프로젝트를 이어서 작업할 때 에이전트가 가장 먼저 참조하는 **운영 지침서(Always-On Context)** 이다.
> 상세 수학 공식, 2026 동행복권 API 역분석 배경, 설계 철학 원본은 프로젝트 루트의 `readme.md`를 필요 시 직접 읽어(`read_file`) 참조한다. (컨텍스트 잘림 방지를 위해 `readme.md` 전문은 인라인하지 않는다.)

---

## 1. 절대 준수 가드레일 (Execution Guardrails)

1. **확률 과장 금지**: 특정 번호·전략·필터가 1등 당첨 확률을 `1 / 8,145,060`보다 높인다는 허위·과장 문구를 UI, API, 문서 어디에도 절대 넣지 않는다. 이 플랫폼의 최적화 대상은 오직 패리뮤추얼(공동 분배) 구조에서의 **예상 세후 실수령액 및 게임당 기댓값(EV)** 이다.
2. **동행복권 2026 API 프록시 & 폴백 강제**: 프론트엔드에서 `dhlottery.co.kr`을 직접 호출하지 않고 반드시 FastAPI 백엔드(`backend/app/crawler/dhlottery.py`)를 경유한다. 모든 외부 응답은 JSON 파싱 전 `Content-Type: application/json` 포함 여부를 선검증(접속 대기열 HTML 차단 방어)하고, `selectPstLt645Info.do?srchLtEpsd=all` 실패 시 `selectPstLt645InfoNew.do?srchDir=center` 폴백을 사용한다(`srchDir=latest` 사용 금지).
3. **수학적 불변식 테스트 유지**: 핵심 수학 로직(`C(45,6) = 8,145,060`, AC값 0~10, 카이제곱 적합도 검정 $df=44$, 2026년 세법 제1128회 세전 `419,930,000원` → 세후 `314,353,320원`, 혼합모형 균등 기준선 EV `500.0원`, 워크포워드 백테스트 미래 데이터 누수 0건)은 항상 `pytest`로 검증한다.
4. **차트 시각화 원칙**: 대시보드 차트에 이중 Y축(Dual-Axis)이나 레이더 차트를 사용하지 않고, 단일 Y축의 명확한 막대·선·히트맵 차트만 사용한다.

---

## 2. 현재 구현 상태 및 파일 맵 (Phase 1~4 + GitHub Pages PWA + 간편 추천 탭 완료)

**초기 뼈대(Phase 1~4) + 100% 정적 GitHub Pages 웹/PWA 배포 + 매주 토요일 자동 동기화 + 모바일 간편 1조합 레시피 탭까지 구현·검증·라이브 배포 완료 상태다.** 새 환경에서 작업을 이어갈 때는 기존 코드를 덮어쓰지 말고 현재 아키텍처 위에서 확장·수정한다.

- **Live Web / PWA**: `https://datasmithp.github.io/lottoProject/` (GitHub Actions 자동 배포, `VITE_DATA_MODE=static`)
- **Backend (`backend/`)** — Python 3.11+, FastAPI, Uvicorn, HTTPX, SQLite3, NumPy, SciPy, scikit-learn, Pytest
  - `backend/app/main.py` — FastAPI 앱 생성, CORS, 시작 시 오프라인 시드 자동 적재
  - `backend/app/db.py` — SQLite(`backend/data/lotto.db`) 스키마 및 업서트/조회
  - `backend/app/crawler/dhlottery.py` — 2026 개편 API 3단계 폴백 수집기
  - `backend/app/analytics/stats.py` — 조합론 전수 분포(AC·홀짝·이월수·연번·총합), 카이제곱 검정, Z-score, 7×7 용지 좌표
  - `backend/app/analytics/tax_ev.py` — 2026년 한국 세법 세후 계산기 및 혼합 선택 모형 EV 시뮬레이터
  - `backend/app/analytics/popularity.py` — 수동 편향 휴리스틱 + `winType2` 기반 Ridge 회귀 인기도 추정기
  - `backend/app/analytics/recommender.py` — 6대 가중치 모델 + 10,000개 후보 몬테카를로 기각 샘플링 + 전략 A/B 비교 + 간편 1조합 레시피(`generate_simple_recipe_pick`)
  - `backend/app/analytics/backtest.py` — Strict Expanding-Window 워크포워드 백테스트 엔진
  - `backend/app/api/routes.py` — REST API 8종 (`/api/health`, `/api/sync`, `/api/stats/overview`, `/api/recommend`, `/api/compare`, `/api/simple-pick`, `/api/analyze-combo`, `/api/backtest`)
  - `backend/scripts/sync_static_draws.py` — 로컬 SQLite 내보내기(`--from-db`) 및 동행복권 3단계 폴백 증분 수집(`--mode latest|full`) → `frontend/public/data/draws.json` 갱신 스크립트
  - `backend/data/sample_draws.json` — 오프라인 구동·검증용 시드 데이터(제1003~1252회 250회차, 제1019·1128·1208·1252회 포함)
  - `backend/tests/` — `test_dhlottery.py`, `test_stats_and_tax.py`, `test_recommender.py`, `test_api.py`, `test_static_sync.py` (총 28개 테스트)
- **Frontend (`frontend/`)** — React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide React, Vitest
  - `frontend/vite.config.ts` — `/api` 개발 프록시 + `VITE_BASE_PATH` 지원(`/lottoProject/`)
  - `frontend/src/App.tsx`, `src/api.ts`(API/정적 이중 모드), `src/types.ts`, `src/vite-env.d.ts`
  - `frontend/src/engine/` — Python 분석 엔진 1:1 TypeScript 이식(`rng.ts`, `stats.ts`, `taxEv.ts`, `popularity.ts`, `recommender.ts`, `backtest.ts`, `simpleRecipe.ts`, `localService.ts`) 및 교차 검증 테스트(`__tests__/engine.test.ts`, 총 13개 Vitest 테스트)
  - `frontend/src/components/` — `SimpleRecipePanel`(기본 1조합 간편 탭), `RandomnessBanner`, `WeightStudio`, `RecommendationCards`, `BallHeatmap`, `FilterAnatomy`, `BacktestPanel`, `LottoBall`
  - `frontend/public/` — `data/draws.json`(제1~1256회 공식 전 회차), `manifest.webmanifest`, `sw.js`(Network-First 데이터 갱신), `icons/`(192/512/apple-touch/favicon)
- **CI / CD (`.github/workflows/`)**
  - `.github/workflows/deploy-pages.yml` — `main` 푸시 및 `workflow_call` 시 Vitest 검증 → 정적 빌드 → GitHub Pages 자동 배포
  - `.github/workflows/weekly-sync.yml` — 매주 토요일 21:00 / 21:30 / 일요일 00:00 KST 최신 회차 자동 수집 → `draws.json` 커밋·푸시 → Pages 자동 재배포

---

## 3. 새 PC / 클론 직후 환경 복원 절차 (Bootstrap)

`backend/.venv/`와 `frontend/node_modules/`는 `.gitignore`로 제외되어 있다. 다른 PC에서 `git clone` 또는 `git pull` 후 작업 요청을 받으면, 먼저 환경 존재 여부를 확인하고 누락된 의존성만 복원한다.

### Backend 의존성 복원
```powershell
# Windows (uv 사용 권장 — 없으면 python -m venv backend/.venv 사용)
uv venv backend\.venv
uv pip install --python backend\.venv\Scripts\python.exe -r backend\requirements.txt
```
```bash
# macOS / Linux
uv venv backend/.venv
uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
```

### Frontend 의존성 복원
```powershell
# Windows PowerShell (실행 정책 오류 시 npm 대신 npm.cmd 사용)
npm.cmd --prefix frontend install
```
```bash
# macOS / Linux
npm --prefix frontend install
```

---

## 4. 로컬 실행 및 필수 검증 명령

코드 변경 후 작업을 마치기 전 반드시 아래 검증을 통과시킨다.

```powershell
# 1) Backend 전체 단위·통합 테스트 (0 failed 필수)
backend\.venv\Scripts\pytest.exe -v backend\tests

# 2) Frontend TypeScript 엔진 수학 불변식·교차 검증 테스트 (Vitest, 0 failed 필수)
npm.cmd --prefix frontend test

# 3) Frontend TypeScript 타입 체크 + 프로덕션 빌드 (에러 0건 필수)
npm.cmd --prefix frontend run build

# 4) 로컬 개발 서버 실행 (포트 8000 / 5173)
# Backend:  cd backend && .\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
# Frontend: cd frontend && npm.cmd run dev
```

*(macOS/Linux에서는 `backend/.venv/bin/pytest`, `backend/.venv/bin/uvicorn`, `npm`을 사용한다.)*

---

## 5. Git 운영 규칙

- **브랜치 구조**:
  - `main`: 검증 완료된 안정 릴리스 브랜치
  - `dev`: 일상 기능 통합 브랜치
  - `feat/<name>`, `fix/<name>`: 개별 기능/수정 작업 브랜치 (`dev`에서 분기)
- **커밋 컨벤션**: Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `refactor(scope): ...`, `test(scope): ...`, `docs: ...`, `chore: ...`)
- **추적 파일 주의**: 런타임 SQLite DB(`backend/data/*.db`), `.venv`, `node_modules`, `dist`는 커밋하지 않는다. 오프라인 테스트 시드(`backend/data/sample_draws.json`)와 GitHub Pages 정적 웹 데이터(`frontend/public/data/draws.json`)는 계속 Git으로 관리한다.

---

## 6. 다음 작업 계획 (추후 확장 Backlog)

> 아래 항목은 필요 시 `dev`에서 `feat/*` 브랜치를 분기해 진행할 확장 계획이다.

### 완료된 웹/모바일화 항목 (2026-12-30)
- **GitHub Pages 100% 정적 웹 + PWA + 주간 자동 갱신 (`feat/github-pages-pwa`)**: 완료 (`https://datasmithp.github.io/lottoProject/` 배포)
- **모바일 간편 1조합 레시피 탭 (`feat/simple-recipe-tab`)**: 완료 (역대 1등 5~6개 중복 제외, 최근 연속·반복 출현 제외, 인기 패턴 회피, 균형 구조 유지)

### 추후 확장 옵션 (Backlog)
- **주간 수집 해외 IP 검증 및 우회(필요 시)**: GitHub Actions(`weekly-sync.yml`)에서 `dhlottery.co.kr` 해외 IP 차단 여부 1회 확인 후, 차단 시 서울 리전 서버리스(Cloud Run `asia-northeast3`) 또는 로컬 원클릭 푸시 스크립트 보강.
- **PC 원클릭 데스크톱 앱 (`feat/desktop-app`)**: `backend/app/main.py` 정적 서빙 + `desktop.py` Chrome/Edge `--app` 원클릭 실행기.
- **Windows 독립 `.exe` 배포판 (`feat/windows-exe`)**: `pywebview` + `PyInstaller` 패키징.
- **안드로이드 `.apk` (`feat/capacitor-android`)**: 이미 이식 완료된 TypeScript 엔진 기반 Capacitor 패키징.
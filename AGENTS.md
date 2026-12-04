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

## 2. 현재 구현 상태 및 파일 맵 (Phase 1~4 구현 완료)

**초기 뼈대(Phase 1~4)는 이미 완성되어 테스트·빌드·E2E 검증을 통과한 상태다.** 새 환경에서 작업을 이어갈 때는 기존 코드를 덮어쓰지 말고 현재 아키텍처 위에서 확장·수정한다.

- **Backend (`backend/`)** — Python 3.11+, FastAPI, Uvicorn, HTTPX, SQLite3, NumPy, SciPy, scikit-learn, Pytest
  - `backend/app/main.py` — FastAPI 앱 생성, CORS, 시작 시 오프라인 시드 자동 적재
  - `backend/app/db.py` — SQLite(`backend/data/lotto.db`) 스키마 및 업서트/조회
  - `backend/app/crawler/dhlottery.py` — 2026 개편 API 3단계 폴백 수집기
  - `backend/app/analytics/stats.py` — 조합론 전수 분포(AC·홀짝·이월수·연번·총합), 카이제곱 검정, Z-score, 7×7 용지 좌표
  - `backend/app/analytics/tax_ev.py` — 2026년 한국 세법 세후 계산기 및 혼합 선택 모형 EV 시뮬레이터
  - `backend/app/analytics/popularity.py` — 수동 편향 휴리스틱 + `winType2` 기반 Ridge 회귀 인기도 추정기
  - `backend/app/analytics/recommender.py` — 6대 가중치 모델 + 10,000개 후보 몬테카를로 기각 샘플링 + 전략 A/B 비교
  - `backend/app/analytics/backtest.py` — Strict Expanding-Window 워크포워드 백테스트 엔진
  - `backend/app/api/routes.py` — REST API 7종 (`/api/health`, `/api/sync`, `/api/stats/overview`, `/api/recommend`, `/api/compare`, `/api/analyze-combo`, `/api/backtest`)
  - `backend/data/sample_draws.json` — 오프라인 구동·검증용 시드 데이터(제1003~1252회 250회차, 제1019·1128·1208·1252회 포함)
  - `backend/tests/` — `test_dhlottery.py`, `test_stats_and_tax.py`, `test_recommender.py`, `test_api.py` (총 24개 테스트)
- **Frontend (`frontend/`)** — React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide React
  - `frontend/vite.config.ts` — `/api` → `http://127.0.0.1:8000` 개발 프록시
  - `frontend/src/App.tsx`, `src/api.ts`, `src/types.ts`
  - `frontend/src/components/` — `RandomnessBanner`, `WeightStudio`, `RecommendationCards`, `BallHeatmap`, `FilterAnatomy`, `BacktestPanel`, `LottoBall`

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

# 2) Frontend TypeScript 타입 체크 + 프로덕션 빌드 (에러 0건 필수)
npm.cmd --prefix frontend run build

# 3) 로컬 개발 서버 실행 (포트 8000 / 5173)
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
- **추적 파일 주의**: 런타임 SQLite DB(`backend/data/*.db`), `.venv`, `node_modules`, `dist`는 커밋하지 않는다. 오프라인 테스트 시드인 `backend/data/sample_draws.json`은 계속 Git으로 관리한다.

---

## 6. 다음 작업 계획 (Phase 5+ 앱화 로드맵)

> 아래 항목은 **다음 세션에서 이어서 구현할 예정**인 확장 계획이다. 작업 착수 시 `dev`에서 해당 `feat/*` 브랜치를 분기해 진행한다.

### Phase 5 (1순위 예정) — PC 원클릭 데스크톱 앱 (`feat/desktop-app`)
- **목표**: 터미널 2개를 직접 띄우지 않고 아이콘 더블클릭 한 번으로 독립 앱 창에서 바로 사용.
- **구현 범위**:
  1. `backend/app/main.py`에서 빌드된 `frontend/dist` 정적 파일 및 SPA 폴백 서빙 추가 (`/api/*` 라우터 우선, 기존 테스트·Vite 개발 프록시 호환 유지).
  2. `backend/app/desktop.py` 실행기 구현: 미사용 로컬 포트 자동 할당 → `uvicorn` 백그라운드 스레드 구동 → `/api/health` 대기 → Chrome/Edge `--app=http://127.0.0.1:{port}` 독립 프로필 앱 창 실행 → 창 종료 시 백엔드 서버 자동 정상 종료.
  3. 콘솔 창 없는 원클릭 런처(`start_app.vbs`, `start_app.cmd`), 커스텀 아이콘(`desktop/lotto_ev.ico`), 바탕화면 바로가기 생성 스크립트(`scripts/create_desktop_shortcut.ps1`) 추가.
  4. `pytest` 정적 서빙 테스트 추가 및 실제 앱 창 기동·종료 검증.

### 추후 확장 옵션 (Backlog)
- **Option 2 — Windows 독립 `.exe` 배포판 (`feat/windows-exe`)**: Python/Node 미설치 PC용 `pywebview` + `PyInstaller` 패키징.
- **Option 3 — 모바일·PC 공용 웹 배포 + PWA (`feat/pwa-deploy`)**: Web App Manifest/아이콘 추가 + Docker/클라우드(Render·Fly.io 등) 배포로 아이폰·안드로이드 "홈 화면에 추가" 지원.
- **Option 4 — 안드로이드 `.apk` (`feat/capacitor-android`)**: Capacitor로 React 앱 패키징 (클라우드 백엔드 연결 또는 분석 엔진 TypeScript 이식 선택).


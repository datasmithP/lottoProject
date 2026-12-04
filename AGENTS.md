# Project Agent Rules

이 프로젝트의 전체 요구사항, 동행복권 2026 API 명세, 수학적 알고리즘, UI 설계, 단계별 실행 프롬프트 및 완료 기준은 아래 `readme.md`에 정의되어 있다. 모든 작업은 반드시 이 명세를 단일 진실 공급원(Single Source of Truth)으로 삼아 수행한다.

@[Project Master Specification and Prompt](readme.md)

## Execution Guardrails

1. 특정 번호나 전략이 당첨 확률을 `1/8,145,060`보다 높인다는 허위·과장 문구를 UI나 문서에 절대 넣지 않는다.
2. 동행복권 외부 API는 프론트엔드에서 직접 호출하지 않고 반드시 FastAPI 백엔드 프록시를 경유하며, `Content-Type: application/json` 검증 및 `selectPstLt645InfoNew.do` 폴백 로직을 강제한다.
3. 핵심 수학 함수(조합 확률, 카이제곱 검정, AC값, 2026년 세후 실수령액, 혼합모형 EV 계산)는 모두 `pytest` 단위 테스트로 수치 정합성을 검증한다.
4. 대시보드 차트는 이중 Y축(Dual-Axis)이나 레이더 차트를 사용하지 않고, 단일 Y축의 명확한 막대·선·히트맵 차트로 구현한다.

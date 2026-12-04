"""Unit & Mock integration tests for Donghaeng Lottery 2026 API crawler and SQLite persistence."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from app.crawler.dhlottery import (
    BlockedHtmlResponseError,
    DhlotteryCrawler,
    extract_draw_list,
    parse_api_draw,
)
from app.db import DEFAULT_SEED_PATH, LottoDatabase


def _make_api_item(round_no: int) -> dict:
    # Deterministic valid 6 distinct numbers + bonus in 1..45
    base = (round_no * 3) % 35 + 1
    nums = [base, base + 1, base + 3, base + 5, base + 7, base + 9]
    bonus = 45 if 45 not in nums else 44
    return {
        "ltEpsd": round_no,
        "ltRflYmd": f"202601{(round_no % 28) + 1:02d}",
        "tm1WnNo": nums[0],
        "tm2WnNo": nums[1],
        "tm3WnNo": nums[2],
        "tm4WnNo": nums[3],
        "tm5WnNo": nums[4],
        "tm6WnNo": nums[5],
        "bnsWnNo": bonus,
        "rnk1WnNope": 12,
        "rnk1WnAmt": 2_200_000_000,
        "rnk1SumWnAmt": 26_400_000_000,
        "rnk2WnNope": 85,
        "rnk2WnAmt": 52_000_000,
        "rnk3WnNope": 3100,
        "rnk3WnAmt": 1_450_000,
        "winType1": 8,
        "winType2": 3,
        "winType3": 1,
        "wholEpsdSumNtslAmt": 112_000_000_000,
    }


def test_parse_api_draw_maps_all_2026_fields() -> None:
    raw = _make_api_item(1128)
    raw.update(
        {
            "ltRflYmd": "20240713",
            "tm1WnNo": 33,
            "tm2WnNo": 1,
            "tm3WnNo": 16,
            "tm4WnNo": 5,
            "tm5WnNo": 28,
            "tm6WnNo": 8,
            "bnsWnNo": 45,
            "rnk1WnNope": 63,
            "rnk1WnAmt": 419_930_000,
            "winType1": 11,
            "winType2": 52,
            "winType3": 0,
        }
    )
    parsed = parse_api_draw(raw)
    assert parsed is not None
    assert parsed["round_no"] == 1128
    assert parsed["draw_date"] == "20240713"
    assert parsed["numbers"] == [1, 5, 8, 16, 28, 33]
    assert parsed["bonus"] == 45
    assert parsed["rank1_winners"] == 63
    assert parsed["rank1_prize"] == 419_930_000
    assert parsed["auto_winners"] == 11
    assert parsed["manual_winners"] == 52
    assert parsed["semi_auto_winners"] == 0
    assert parsed["total_sales"] == 112_000_000_000


def test_extract_draw_list_handles_null_or_empty_unpublished_round() -> None:
    assert extract_draw_list({"data": {"list": None}}) == []
    assert extract_draw_list({"data": {"list": []}}) == []
    assert extract_draw_list({"data": None}) == []
    assert extract_draw_list({}) == []


@pytest.mark.asyncio
async def test_html_waiting_room_response_is_blocked() -> None:
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        return httpx.Response(
            200,
            headers={"content-type": "text/html; charset=UTF-8"},
            text="<html><body>접속 대기열 안내 페이지</body></html>",
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        crawler = DhlotteryCrawler(
            rate_limit_delay=0.0, max_retries=2, backoff_base=0.0, client=client
        )
        with pytest.raises(BlockedHtmlResponseError):
            await crawler.fetch_latest()

    assert len(seen_headers) == 2
    assert seen_headers[0]["referer"] == "https://www.dhlottery.co.kr/lt645/result"
    assert seen_headers[0]["x-requested-with"] == "XMLHttpRequest"
    assert "Chrome" in seen_headers[0]["user-agent"]


@pytest.mark.asyncio
async def test_full_sync_falls_back_to_selectPstLt645InfoNew_on_html_block(tmp_path: Path) -> None:
    """When selectPstLt645Info.do?srchLtEpsd=all returns HTML block (or 1 row),
    crawler MUST fall back to selectPstLt645InfoNew.do?srchDir=center without ever using srchDir=latest.
    """
    calls: list[tuple[str, dict[str, str]]] = []
    total_rounds = 25

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        params = dict(request.url.params)
        calls.append((path, params))

        # Fast path blocked by HTML waiting room
        if path.endswith("selectPstLt645Info.do") and params.get("srchLtEpsd") == "all":
            return httpx.Response(
                200,
                headers={"content-type": "text/html; charset=utf-8"},
                text="<html>Queue Waiting Room</html>",
            )

        # Latest single draw endpoint works
        if path.endswith("selectPstLt645Info.do") and not params:
            return httpx.Response(
                200,
                headers={"content-type": "application/json; charset=utf-8"},
                content=json.dumps({"data": {"list": [_make_api_item(total_rounds)]}}).encode(),
            )

        # Fallback endpoint: must use srchDir=center (NEVER srchDir=latest)
        if path.endswith("selectPstLt645InfoNew.do"):
            assert params.get("srchDir") == "center", f"Forbidden srchDir: {params}"
            center = int(params["srchLtEpsd"])
            lo = max(1, center - 4)
            hi = min(total_rounds, center + 5)
            items = [_make_api_item(r) for r in range(lo, hi + 1)]
            return httpx.Response(
                200,
                headers={"content-type": "application/json"},
                content=json.dumps({"data": {"list": items}}).encode(),
            )

        return httpx.Response(404)

    db = LottoDatabase(tmp_path / "test_fallback.db")
    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        crawler = DhlotteryCrawler(
            rate_limit_delay=0.0,
            max_retries=1,
            backoff_base=0.0,
            fast_path_min_rows=20,
            client=client,
        )
        result = await crawler.sync_draws(db, mode="full")

    assert result["fallback_triggered"] is True
    assert result["strategy_used"] == "fallback_center_sweep"
    assert result["upserted_count"] == total_rounds
    assert db.count_draws() == total_rounds
    assert db.get_round_numbers() == set(range(1, total_rounds + 1))
    assert any(path.endswith("selectPstLt645InfoNew.do") for path, _ in calls)
    assert all(params.get("srchDir") != "latest" for _, params in calls)


@pytest.mark.asyncio
async def test_full_sync_fast_path_succeeds_when_enough_rows(tmp_path: Path) -> None:
    all_items = [_make_api_item(r) for r in range(1, 51)]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("selectPstLt645Info.do") and request.url.params.get("srchLtEpsd") == "all":
            return httpx.Response(
                200,
                headers={"content-type": "application/json"},
                content=json.dumps({"data": {"list": all_items}}).encode(),
            )
        return httpx.Response(500)

    db = LottoDatabase(tmp_path / "test_fast.db")
    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        crawler = DhlotteryCrawler(
            rate_limit_delay=0.0,
            max_retries=1,
            backoff_base=0.0,
            fast_path_min_rows=50,
            client=client,
        )
        result = await crawler.sync_draws(db, mode="full")

    assert result["fallback_triggered"] is False
    assert result["strategy_used"] == "fast_path_all"
    assert db.count_draws() == 50


def test_sqlite_seed_if_empty_loads_offline_seed(tmp_path: Path) -> None:
    db = LottoDatabase(tmp_path / "seed_test.db")
    loaded = db.seed_if_empty(DEFAULT_SEED_PATH)
    assert loaded >= 150
    assert db.count_draws() == loaded

    # Landmark round 1128 is present with exact documented data
    r1128 = db.get_draw(1128)
    assert r1128 is not None
    assert r1128["numbers"] == [1, 5, 8, 16, 28, 33]
    assert r1128["rank1_winners"] == 63
    assert r1128["manual_winners"] == 52
    assert r1128["rank1_prize"] == 419_930_000

    # Calling seed_if_empty again is a no-op
    assert db.seed_if_empty(DEFAULT_SEED_PATH) == 0

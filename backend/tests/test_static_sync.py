"""Tests for backend/scripts/sync_static_draws.py static JSON export and crawler sync."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import httpx
import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.crawler.dhlottery import DhlotteryCrawler
from app.db import DEFAULT_SEED_PATH, LottoDatabase
from scripts.sync_static_draws import (
    export_from_db,
    format_draws_json,
    load_draws_from_json,
    sync_static_json,
)


def _make_api_item(round_no: int, nums: list[int], bonus: int, draw_date: str = "20261205") -> dict[str, Any]:
    return {
        "ltEpsd": round_no,
        "ltRflYmd": draw_date,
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
        "rnk2WnNope": 75,
        "rnk2WnAmt": 58_000_000,
        "rnk3WnNope": 2900,
        "rnk3WnAmt": 1_500_000,
        "winType1": 8,
        "winType2": 3,
        "winType3": 1,
        "wholEpsdSumNtslAmt": 115_000_000_000,
    }


def test_export_from_db_produces_compact_sorted_json(tmp_path: Path) -> None:
    db_path = tmp_path / "test.db"
    db = LottoDatabase(db_path)
    db.seed_if_empty(DEFAULT_SEED_PATH)

    out_path = tmp_path / "draws.json"
    result = export_from_db(db_path, out_path)

    assert result["status"] == "exported"
    assert result["rounds_count"] == 250
    assert result["latest_round"] == 1252
    assert out_path.exists()

    text = out_path.read_text(encoding="utf-8")
    parsed = json.loads(text)
    assert parsed["rounds_count"] == 250
    assert parsed["latest_round"] == 1252
    assert len(parsed["draws"]) == 250
    # Verify one draw object per line for clean git diffs
    draw_lines = [line for line in text.splitlines() if line.strip().startswith('{"round_no":')]
    assert len(draw_lines) == 250


@pytest.mark.asyncio
async def test_sync_static_json_appends_new_round_and_is_idempotent(tmp_path: Path) -> None:
    out_path = tmp_path / "draws.json"
    seed_draws = load_draws_from_json(DEFAULT_SEED_PATH)
    out_path.write_text(format_draws_json(seed_draws, updated_at="2026-12-01T00:00:00Z"), encoding="utf-8")

    new_item = _make_api_item(1253, [4, 15, 22, 34, 39, 43], bonus=7, draw_date="20261205")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"content-type": "application/json;charset=UTF-8"},
            json={"data": {"list": [new_item]}},
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as client:
        crawler = DhlotteryCrawler(client=client, rate_limit_delay=0.0, backoff_base=0.0)
        res1 = await sync_static_json(output_path=out_path, mode="latest", crawler=crawler)
        assert res1["status"] == "updated"
        assert res1["new_rounds"] == [1253]
        assert res1["rounds_count"] == 251
        assert res1["latest_round"] == 1253

        # Re-running with identical API response must report no_change and not churn the file
        res2 = await sync_static_json(output_path=out_path, mode="latest", crawler=crawler)
        assert res2["status"] == "no_change"
        assert res2["changed"] is False
        assert res2["wrote_file"] is False
        assert res2["new_rounds"] == []

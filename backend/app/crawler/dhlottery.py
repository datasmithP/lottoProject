"""Donghaeng Lottery 2026 redesigned API crawler with 3-step fallback and defensive parsing."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from app.db import LottoDatabase

BASE_URL = "https://www.dhlottery.co.kr"
LATEST_ENDPOINT = f"{BASE_URL}/lt645/selectPstLt645Info.do"
FALLBACK_ENDPOINT = f"{BASE_URL}/lt645/selectPstLt645InfoNew.do"

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Referer": f"{BASE_URL}/lt645/result",
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
}


class DhlotteryAPIError(RuntimeError):
    """Base error for Donghaeng Lottery API failures."""


class BlockedHtmlResponseError(DhlotteryAPIError):
    """Raised when the server returns an HTML waiting-room or block page instead of JSON."""


def _safe_int(value: Any, default: int = 0) -> int:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return int(value)
    cleaned = str(value).replace(",", "").strip()
    try:
        return int(float(cleaned))
    except ValueError:
        return default


def parse_api_draw(item: dict[str, Any]) -> dict[str, Any] | None:
    """Map a 2026 dhlottery JSON item (data.list[]) into internal DB schema."""
    round_no = _safe_int(item.get("ltEpsd"), 0)
    if round_no <= 0:
        return None

    nums = [
        _safe_int(item.get("tm1WnNo")),
        _safe_int(item.get("tm2WnNo")),
        _safe_int(item.get("tm3WnNo")),
        _safe_int(item.get("tm4WnNo")),
        _safe_int(item.get("tm5WnNo")),
        _safe_int(item.get("tm6WnNo")),
    ]
    bonus = _safe_int(item.get("bnsWnNo"))

    if len(set(nums)) != 6 or any(n < 1 or n > 45 for n in nums) or not (1 <= bonus <= 45):
        return None

    nums.sort()
    draw_date = str(item.get("ltRflYmd") or "").replace("-", "").replace(".", "").strip()[:8]
    if not draw_date:
        draw_date = "19700101"

    rank1_winners = _safe_int(item.get("rnk1WnNope"))
    rank1_prize = _safe_int(item.get("rnk1WnAmt"))
    rank1_total = _safe_int(item.get("rnk1SumWnAmt"))
    if rank1_total == 0 and rank1_winners > 0 and rank1_prize > 0:
        rank1_total = rank1_winners * rank1_prize

    return {
        "round_no": round_no,
        "draw_date": draw_date,
        "n1": nums[0],
        "n2": nums[1],
        "n3": nums[2],
        "n4": nums[3],
        "n5": nums[4],
        "n6": nums[5],
        "numbers": nums,
        "bonus": bonus,
        "rank1_winners": rank1_winners,
        "rank1_prize": rank1_prize,
        "rank1_total_prize": rank1_total,
        "rank2_winners": _safe_int(item.get("rnk2WnNope")),
        "rank2_prize": _safe_int(item.get("rnk2WnAmt")),
        "rank3_winners": _safe_int(item.get("rnk3WnNope")),
        "rank3_prize": _safe_int(item.get("rnk3WnAmt")),
        "auto_winners": _safe_int(item.get("winType1")),
        "manual_winners": _safe_int(item.get("winType2")),
        "semi_auto_winners": _safe_int(item.get("winType3")),
        "total_sales": _safe_int(item.get("wholEpsdSumNtslAmt")),
        "data_source": "api",
    }


def extract_draw_list(payload: Any) -> list[dict[str, Any]]:
    """Safely extract and normalize draw records from API JSON payload."""
    if not isinstance(payload, dict):
        return []
    data = payload.get("data")
    if not isinstance(data, dict):
        return []
    raw_list = data.get("list")
    if not isinstance(raw_list, list) or len(raw_list) == 0:
        return []

    parsed: list[dict[str, Any]] = []
    for item in raw_list:
        if isinstance(item, dict):
            draw = parse_api_draw(item)
            if draw is not None:
                parsed.append(draw)
    return parsed


class DhlotteryCrawler:
    """Async 3-step fallback collector for Donghaeng Lottery 2026 internal API."""

    def __init__(
        self,
        *,
        timeout: float = 12.0,
        rate_limit_delay: float = 0.25,
        max_retries: int = 3,
        backoff_base: float = 0.5,
        fast_path_min_rows: int = 1000,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.timeout = timeout
        self.rate_limit_delay = rate_limit_delay
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.fast_path_min_rows = fast_path_min_rows
        self._external_client = client

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            headers=DEFAULT_HEADERS,
            timeout=self.timeout,
            follow_redirects=True,
        )

    async def _request_json(
        self,
        client: httpx.AsyncClient,
        url: str,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        last_error: Exception | None = None
        for attempt in range(self.max_retries):
            try:
                response = await client.get(url, params=params, headers=DEFAULT_HEADERS)
                response.raise_for_status()

                content_type = response.headers.get("content-type", "").lower()
                if "application/json" not in content_type:
                    snippet = response.text[:160].replace("\n", " ").strip()
                    raise BlockedHtmlResponseError(
                        f"Expected application/json but received '{content_type}' from {url}: {snippet}"
                    )

                try:
                    data = response.json()
                except ValueError as exc:
                    raise DhlotteryAPIError(f"Invalid JSON payload from {url}: {exc}") from exc

                if not isinstance(data, dict):
                    raise DhlotteryAPIError(f"Unexpected JSON root type {type(data).__name__}")
                return data
            except BlockedHtmlResponseError:
                # Waiting room / HTML block page: do not treat as valid JSON; retry with backoff
                last_error = BlockedHtmlResponseError(
                    f"Blocked/HTML waiting-room response detected from {url}"
                )
            except (httpx.HTTPError, DhlotteryAPIError) as exc:
                last_error = exc

            if attempt < self.max_retries - 1:
                sleep_sec = self.backoff_base * (2**attempt)
                if sleep_sec > 0:
                    await asyncio.sleep(sleep_sec)

        assert last_error is not None
        raise last_error

    async def fetch_latest(self, client: httpx.AsyncClient | None = None) -> list[dict[str, Any]]:
        """Step 1: Fetch the latest published draw (no query parameters)."""
        if client is not None:
            payload = await self._request_json(client, LATEST_ENDPOINT)
            return extract_draw_list(payload)
        if self._external_client is not None:
            payload = await self._request_json(self._external_client, LATEST_ENDPOINT)
            return extract_draw_list(payload)
        async with self._build_client() as local_client:
            payload = await self._request_json(local_client, LATEST_ENDPOINT)
            return extract_draw_list(payload)

    async def fetch_all_fast_path(
        self, client: httpx.AsyncClient | None = None
    ) -> list[dict[str, Any]]:
        """Step 2 (Fast Path): Try srchLtEpsd=all; validate returned length >= fast_path_min_rows."""
        params = {"srchLtEpsd": "all"}
        if client is not None:
            payload = await self._request_json(client, LATEST_ENDPOINT, params=params)
        elif self._external_client is not None:
            payload = await self._request_json(self._external_client, LATEST_ENDPOINT, params=params)
        else:
            async with self._build_client() as local_client:
                payload = await self._request_json(local_client, LATEST_ENDPOINT, params=params)
        return extract_draw_list(payload)

    async def fetch_center_window(
        self,
        center_round: int,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        """Step 3 (Stateless Fallback): Query ~10 surrounding rounds via selectPstLt645InfoNew.do?srchDir=center."""
        params = {
            "srchDir": "center",
            "srchLtEpsd": int(center_round),
            "_": int(time.time() * 1000),
        }
        if client is not None:
            payload = await self._request_json(client, FALLBACK_ENDPOINT, params=params)
        elif self._external_client is not None:
            payload = await self._request_json(
                self._external_client, FALLBACK_ENDPOINT, params=params
            )
        else:
            async with self._build_client() as local_client:
                payload = await self._request_json(local_client, FALLBACK_ENDPOINT, params=params)
        return extract_draw_list(payload)

    async def fetch_range_fallback(
        self,
        start_round: int,
        end_round: int,
        *,
        existing_rounds: set[int] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        """Sweep missing rounds in [start_round, end_round] with cursor += 10 using srchDir=center."""
        if start_round > end_round:
            return []

        collected: dict[int, dict[str, Any]] = {}
        known = set(existing_rounds or set())

        async def _sweep(active_client: httpx.AsyncClient) -> None:
            cursor = max(1, start_round)
            first_request = True
            while cursor <= end_round:
                # Skip a 10-round block if every round in the block is already collected
                block_end = min(end_round, cursor + 9)
                missing_in_block = [
                    r for r in range(cursor, block_end + 1) if r not in known and r not in collected
                ]
                if not missing_in_block:
                    cursor += 10
                    continue

                if not first_request and self.rate_limit_delay > 0:
                    await asyncio.sleep(self.rate_limit_delay)
                first_request = False

                center = (missing_in_block[0] + missing_in_block[-1]) // 2
                draws = await self.fetch_center_window(center, client=active_client)
                for draw in draws:
                    rno = draw["round_no"]
                    if start_round <= rno <= end_round:
                        collected[rno] = draw
                cursor += 10

        if client is not None:
            await _sweep(client)
        elif self._external_client is not None:
            await _sweep(self._external_client)
        else:
            async with self._build_client() as local_client:
                await _sweep(local_client)

        return [collected[r] for r in sorted(collected.keys())]

    async def sync_draws(
        self,
        db: LottoDatabase,
        *,
        mode: str = "latest",
    ) -> dict[str, Any]:
        """Synchronize latest or full draw history into SQLite using 3-step fallback."""
        warnings: list[str] = []
        fallback_triggered = False
        strategy_used = "latest"
        fetched: list[dict[str, Any]] = []

        async def _run(active_client: httpx.AsyncClient) -> None:
            nonlocal fallback_triggered, strategy_used, fetched

            if mode == "full":
                try:
                    fast_draws = await self.fetch_all_fast_path(client=active_client)
                    if len(fast_draws) >= self.fast_path_min_rows:
                        fetched = fast_draws
                        strategy_used = "fast_path_all"
                        return
                    warnings.append(
                        f"Fast path returned only {len(fast_draws)} rows "
                        f"(< {self.fast_path_min_rows}); switching to selectPstLt645InfoNew.do fallback."
                    )
                except DhlotteryAPIError as exc:
                    warnings.append(
                        f"Fast path failed ({exc}); switching to selectPstLt645InfoNew.do fallback."
                    )

                fallback_triggered = True
                strategy_used = "fallback_center_sweep"
                latest_draws = await self.fetch_latest(client=active_client)
                if not latest_draws:
                    warnings.append("Latest draw endpoint returned empty list; nothing to sweep.")
                    return
                latest_round = max(d["round_no"] for d in latest_draws)
                existing_api_rounds = {
                    d["round_no"] for d in db.get_all_draws() if d.get("data_source") == "api"
                }
                swept = await self.fetch_range_fallback(
                    1,
                    latest_round,
                    existing_rounds=existing_api_rounds,
                    client=active_client,
                )
                merged = {d["round_no"]: d for d in latest_draws}
                for d in swept:
                    merged[d["round_no"]] = d
                fetched = [merged[r] for r in sorted(merged.keys())]
                return

            # Default mode == "latest"
            latest_draws = await self.fetch_latest(client=active_client)
            if not latest_draws:
                warnings.append("No published draw found from latest endpoint.")
                return

            latest_round = max(d["round_no"] for d in latest_draws)
            current_latest = db.get_latest_draw()
            current_round = int(current_latest["round_no"]) if current_latest else 0

            merged = {d["round_no"]: d for d in latest_draws}
            if current_round > 0 and latest_round > current_round + 1:
                fallback_triggered = True
                strategy_used = "latest_with_gap_fallback"
                gap_draws = await self.fetch_range_fallback(
                    current_round + 1,
                    latest_round,
                    existing_rounds=db.get_round_numbers(),
                    client=active_client,
                )
                for d in gap_draws:
                    merged[d["round_no"]] = d
            else:
                strategy_used = "latest_single"

            fetched = [merged[r] for r in sorted(merged.keys())]

        if self._external_client is not None:
            await _run(self._external_client)
        else:
            async with self._build_client() as local_client:
                await _run(local_client)

        upserted = db.upsert_draws(fetched, source="api")
        latest_after = db.get_latest_draw()
        return {
            "mode": mode,
            "strategy_used": strategy_used,
            "fallback_triggered": fallback_triggered,
            "fetched_count": len(fetched),
            "upserted_count": upserted,
            "total_draws_in_db": db.count_draws(),
            "latest_round": latest_after["round_no"] if latest_after else None,
            "warnings": warnings,
        }

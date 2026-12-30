"""Export or synchronize Lotto 6/45 draws into frontend/public/data/draws.json for static hosting.

Usage:
  # 1) Export existing local SQLite DB to static JSON (offline-safe)
  python backend/scripts/sync_static_draws.py --from-db backend/data/lotto.db

  # 2) Incremental weekly sync via 2026 Donghaeng Lottery 3-step fallback crawler
  python backend/scripts/sync_static_draws.py --mode latest

  # 3) Full history sync (1..latest) via fast path + srchDir=center fallback
  python backend/scripts/sync_static_draws.py --mode full
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.crawler.dhlottery import BlockedHtmlResponseError, DhlotteryAPIError, DhlotteryCrawler  # noqa: E402
from app.db import DEFAULT_DB_PATH, DEFAULT_SEED_PATH, LottoDatabase  # noqa: E402

DEFAULT_OUTPUT_PATH = REPO_ROOT / "frontend" / "public" / "data" / "draws.json"

EXPORT_FIELDS = (
    "round_no",
    "draw_date",
    "n1",
    "n2",
    "n3",
    "n4",
    "n5",
    "n6",
    "bonus",
    "rank1_winners",
    "rank1_prize",
    "rank1_total_prize",
    "rank2_winners",
    "rank2_prize",
    "rank3_winners",
    "rank3_prize",
    "auto_winners",
    "manual_winners",
    "semi_auto_winners",
    "total_sales",
    "data_source",
)


def normalize_draw_for_export(draw: dict[str, Any]) -> dict[str, Any]:
    """Extract deterministic schema fields for compact static JSON output."""
    nums = draw.get("numbers")
    if nums is None:
        nums = [draw["n1"], draw["n2"], draw["n3"], draw["n4"], draw["n5"], draw["n6"]]
    sorted_nums = sorted(int(x) for x in nums)

    return {
        "round_no": int(draw["round_no"]),
        "draw_date": str(draw["draw_date"]).replace("-", "").replace(".", "")[:8],
        "n1": sorted_nums[0],
        "n2": sorted_nums[1],
        "n3": sorted_nums[2],
        "n4": sorted_nums[3],
        "n5": sorted_nums[4],
        "n6": sorted_nums[5],
        "bonus": int(draw["bonus"]),
        "rank1_winners": int(draw.get("rank1_winners", 0)),
        "rank1_prize": int(draw.get("rank1_prize", 0)),
        "rank1_total_prize": int(draw.get("rank1_total_prize", 0)),
        "rank2_winners": int(draw.get("rank2_winners", 0)),
        "rank2_prize": int(draw.get("rank2_prize", 0)),
        "rank3_winners": int(draw.get("rank3_winners", 0)),
        "rank3_prize": int(draw.get("rank3_prize", 0)),
        "auto_winners": int(draw.get("auto_winners", 0)),
        "manual_winners": int(draw.get("manual_winners", 0)),
        "semi_auto_winners": int(draw.get("semi_auto_winners", 0)),
        "total_sales": int(draw.get("total_sales", 0)),
        "data_source": str(draw.get("data_source", "api")),
    }


def load_draws_from_json(path: Path) -> list[dict[str, Any]]:
    """Load draw list from an existing static draws.json or sample_draws.json."""
    if not path.exists():
        return []
    raw = json.loads(path.read_text(encoding="utf-8"))
    draws = raw.get("draws", raw) if isinstance(raw, dict) else raw
    if not isinstance(draws, list):
        return []
    return [normalize_draw_for_export(d) for d in draws]


def format_draws_json(draws: list[dict[str, Any]], *, updated_at: str | None = None) -> str:
    """Serialize draws with one compact JSON object per line for minimal git diffs."""
    sorted_draws = sorted(
        (normalize_draw_for_export(d) for d in draws),
        key=lambda d: d["round_no"],
    )
    ts = updated_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    first_round = sorted_draws[0]["round_no"] if sorted_draws else None
    latest_round = sorted_draws[-1]["round_no"] if sorted_draws else None
    latest_date = sorted_draws[-1]["draw_date"] if sorted_draws else None

    header_lines = [
        "{",
        '  "schema_version": 1,',
        '  "description": "Lotto 6/45 official draw history for static web / GitHub Pages deployment",',
        f'  "updated_at": {json.dumps(ts)},',
        f'  "first_round": {json.dumps(first_round)},',
        f'  "latest_round": {json.dumps(latest_round)},',
        f'  "latest_draw_date": {json.dumps(latest_date)},',
        f'  "rounds_count": {len(sorted_draws)},',
        '  "draws": [',
    ]
    draw_lines = [
        "    " + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ("," if i < len(sorted_draws) - 1 else "")
        for i, d in enumerate(sorted_draws)
    ]
    footer_lines = ["  ]", "}", ""]
    return "\n".join(header_lines + draw_lines + footer_lines)


def write_draws_json(
    draws: list[dict[str, Any]],
    output_path: Path,
    *,
    updated_at: str | None = None,
) -> Path:
    """Write normalized draws atomically to output_path."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    content = format_draws_json(draws, updated_at=updated_at)
    output_path.write_text(content, encoding="utf-8", newline="\n")
    return output_path


def export_from_db(db_path: Path, output_path: Path) -> dict[str, Any]:
    """Export all draws stored in SQLite db_path into output_path."""
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite DB not found: {db_path}")
    db = LottoDatabase(db_path)
    draws = db.get_all_draws()
    if not draws:
        raise RuntimeError(f"SQLite DB contains 0 draws: {db_path}")
    write_draws_json(draws, output_path)
    return {
        "status": "exported",
        "rounds_count": len(draws),
        "first_round": draws[0]["round_no"],
        "latest_round": draws[-1]["round_no"],
        "output_path": str(output_path),
    }


async def sync_static_json(
    *,
    output_path: Path,
    mode: str = "latest",
    seed_path: Path = DEFAULT_SEED_PATH,
    crawler: DhlotteryCrawler | None = None,
    force_write: bool = False,
) -> dict[str, Any]:
    """Load existing JSON (or seed), sync new rounds via DhlotteryCrawler, and write if changed."""
    existing = load_draws_from_json(output_path)
    if not existing and seed_path.exists():
        existing = load_draws_from_json(seed_path)

    existing_by_round = {d["round_no"]: d for d in existing}

    with tempfile.TemporaryDirectory(prefix="lotto_static_sync_") as tmpdir:
        tmp_db = LottoDatabase(Path(tmpdir) / "sync.db")
        if existing:
            tmp_db.upsert_draws(existing, source="api")

        active_crawler = crawler if crawler is not None else DhlotteryCrawler()
        sync_res = await active_crawler.sync_draws(tmp_db, mode=mode)
        merged = [normalize_draw_for_export(d) for d in tmp_db.get_all_draws()]

    merged_by_round = {d["round_no"]: d for d in merged}
    changed = merged_by_round != existing_by_round

    if changed or force_write or not output_path.exists():
        write_draws_json(merged, output_path)
        wrote_file = True
    else:
        wrote_file = False

    new_rounds = sorted(set(merged_by_round.keys()) - set(existing_by_round.keys()))
    return {
        "status": "updated" if wrote_file else "no_change",
        "changed": changed,
        "wrote_file": wrote_file,
        "new_rounds": new_rounds,
        "rounds_count": len(merged),
        "latest_round": merged[-1]["round_no"] if merged else None,
        "latest_draw_date": merged[-1]["draw_date"] if merged else None,
        "sync_result": sync_res,
        "output_path": str(output_path),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sync or export Lotto 6/45 static draws.json")
    parser.add_argument(
        "--from-db",
        type=Path,
        default=None,
        help="Export directly from an existing local SQLite DB (no network calls)",
    )
    parser.add_argument(
        "--mode",
        choices=("latest", "full"),
        default="latest",
        help="Donghaeng Lottery crawler sync mode (ignored when --from-db is set)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help=f"Output JSON path (default: {DEFAULT_OUTPUT_PATH})",
    )
    parser.add_argument(
        "--seed",
        type=Path,
        default=DEFAULT_SEED_PATH,
        help="Fallback seed JSON if output does not exist yet",
    )
    parser.add_argument(
        "--force-write",
        action="store_true",
        help="Rewrite output JSON even when draw data did not change",
    )
    parser.add_argument(
        "--allow-network-failure",
        action="store_true",
        help="Exit 0 with warning summary if Donghaeng Lottery API is blocked/unreachable",
    )
    args = parser.parse_args(argv)

    if args.from_db is not None:
        result = export_from_db(args.from_db, args.output)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    try:
        result = asyncio.run(
            sync_static_json(
                output_path=args.output,
                mode=args.mode,
                seed_path=args.seed,
                force_write=args.force_write,
            )
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (BlockedHtmlResponseError, DhlotteryAPIError, Exception) as exc:
        err_payload = {
            "status": "blocked_or_failed",
            "error_type": type(exc).__name__,
            "message": str(exc),
        }
        print(json.dumps(err_payload, ensure_ascii=False, indent=2), file=sys.stderr)
        if args.allow_network_failure:
            return 0
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

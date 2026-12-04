"""SQLite persistence layer for Lotto 6/45 draw history."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DEFAULT_DB_PATH = Path(os.environ.get("LOTTO_DB_PATH", str(DEFAULT_DATA_DIR / "lotto.db")))
DEFAULT_SEED_PATH = DEFAULT_DATA_DIR / "sample_draws.json"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS draws (
    round_no INTEGER PRIMARY KEY,
    draw_date TEXT NOT NULL,
    n1 INTEGER NOT NULL,
    n2 INTEGER NOT NULL,
    n3 INTEGER NOT NULL,
    n4 INTEGER NOT NULL,
    n5 INTEGER NOT NULL,
    n6 INTEGER NOT NULL,
    bonus INTEGER NOT NULL,
    rank1_winners INTEGER NOT NULL DEFAULT 0,
    rank1_prize INTEGER NOT NULL DEFAULT 0,
    rank1_total_prize INTEGER NOT NULL DEFAULT 0,
    rank2_winners INTEGER NOT NULL DEFAULT 0,
    rank2_prize INTEGER NOT NULL DEFAULT 0,
    rank3_winners INTEGER NOT NULL DEFAULT 0,
    rank3_prize INTEGER NOT NULL DEFAULT 0,
    auto_winners INTEGER NOT NULL DEFAULT 0,
    manual_winners INTEGER NOT NULL DEFAULT 0,
    semi_auto_winners INTEGER NOT NULL DEFAULT 0,
    total_sales INTEGER NOT NULL DEFAULT 0,
    data_source TEXT NOT NULL DEFAULT 'seed',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_draws_date ON draws(draw_date);
"""


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    d["numbers"] = [d["n1"], d["n2"], d["n3"], d["n4"], d["n5"], d["n6"]]
    return d


class LottoDatabase:
    """Thread-safe lightweight SQLite wrapper for Lotto draws."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self.db_path = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)

    def upsert_draws(self, draws: list[dict[str, Any]], source: str = "api") -> int:
        if not draws:
            return 0

        rows_to_insert = []
        for item in draws:
            nums = item.get("numbers")
            if nums is None:
                nums = [item["n1"], item["n2"], item["n3"], item["n4"], item["n5"], item["n6"]]
            sorted_nums = sorted(int(x) for x in nums)
            if len(sorted_nums) != 6 or len(set(sorted_nums)) != 6:
                raise ValueError(f"Invalid draw numbers for round {item.get('round_no')}: {nums}")
            if any(x < 1 or x > 45 for x in sorted_nums):
                raise ValueError(f"Draw numbers out of 1..45 range: {sorted_nums}")

            rows_to_insert.append(
                (
                    int(item["round_no"]),
                    str(item["draw_date"]).replace("-", "")[:8],
                    sorted_nums[0],
                    sorted_nums[1],
                    sorted_nums[2],
                    sorted_nums[3],
                    sorted_nums[4],
                    sorted_nums[5],
                    int(item["bonus"]),
                    int(item.get("rank1_winners", 0)),
                    int(item.get("rank1_prize", 0)),
                    int(item.get("rank1_total_prize", 0)),
                    int(item.get("rank2_winners", 0)),
                    int(item.get("rank2_prize", 0)),
                    int(item.get("rank3_winners", 0)),
                    int(item.get("rank3_prize", 0)),
                    int(item.get("auto_winners", 0)),
                    int(item.get("manual_winners", 0)),
                    int(item.get("semi_auto_winners", 0)),
                    int(item.get("total_sales", 0)),
                    item.get("data_source", source),
                )
            )

        sql = """
        INSERT INTO draws (
            round_no, draw_date, n1, n2, n3, n4, n5, n6, bonus,
            rank1_winners, rank1_prize, rank1_total_prize,
            rank2_winners, rank2_prize, rank3_winners, rank3_prize,
            auto_winners, manual_winners, semi_auto_winners,
            total_sales, data_source, updated_at
        ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, CURRENT_TIMESTAMP
        )
        ON CONFLICT(round_no) DO UPDATE SET
            draw_date = excluded.draw_date,
            n1 = excluded.n1,
            n2 = excluded.n2,
            n3 = excluded.n3,
            n4 = excluded.n4,
            n5 = excluded.n5,
            n6 = excluded.n6,
            bonus = excluded.bonus,
            rank1_winners = excluded.rank1_winners,
            rank1_prize = excluded.rank1_prize,
            rank1_total_prize = excluded.rank1_total_prize,
            rank2_winners = excluded.rank2_winners,
            rank2_prize = excluded.rank2_prize,
            rank3_winners = excluded.rank3_winners,
            rank3_prize = excluded.rank3_prize,
            auto_winners = excluded.auto_winners,
            manual_winners = excluded.manual_winners,
            semi_auto_winners = excluded.semi_auto_winners,
            total_sales = excluded.total_sales,
            data_source = excluded.data_source,
            updated_at = CURRENT_TIMESTAMP
        """
        with self.connect() as conn:
            conn.executemany(sql, rows_to_insert)
        return len(rows_to_insert)

    def get_all_draws(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM draws ORDER BY round_no ASC").fetchall()
        return [_row_to_dict(r) for r in rows]

    def get_latest_draw(self) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM draws ORDER BY round_no DESC LIMIT 1").fetchone()
        return _row_to_dict(row) if row is not None else None

    def get_draw(self, round_no: int) -> dict[str, Any] | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM draws WHERE round_no = ?", (round_no,)).fetchone()
        return _row_to_dict(row) if row is not None else None

    def get_round_numbers(self) -> set[int]:
        with self.connect() as conn:
            rows = conn.execute("SELECT round_no FROM draws").fetchall()
        return {int(r["round_no"]) for r in rows}

    def count_draws(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM draws").fetchone()
        return int(row["cnt"]) if row else 0

    def count_by_source(self) -> dict[str, int]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT data_source, COUNT(*) AS cnt FROM draws GROUP BY data_source"
            ).fetchall()
        return {str(r["data_source"]): int(r["cnt"]) for r in rows}

    def seed_if_empty(self, seed_path: Path | str | None = None) -> int:
        if self.count_draws() > 0:
            return 0
        path = Path(seed_path) if seed_path is not None else DEFAULT_SEED_PATH
        if not path.exists():
            return 0
        raw = json.loads(path.read_text(encoding="utf-8"))
        draws = raw.get("draws", raw) if isinstance(raw, dict) else raw
        if not isinstance(draws, list):
            return 0
        return self.upsert_draws(draws, source="seed")

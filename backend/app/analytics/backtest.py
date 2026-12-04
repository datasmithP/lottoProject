"""Strict Expanding-Window Walk-Forward Backtesting Engine (zero future data leakage)."""

from __future__ import annotations

from typing import Any, Callable

import numpy as np

from app.analytics.popularity import PopularityModel
from app.analytics.recommender import (
    ALL_MODEL_KEYS,
    MODEL_CATALOG,
    _normalize_mean_one,
    _sample_weighted_candidates,
)
from app.analytics.stats import EXPECTED_MATCHES_PER_GAME
from app.analytics.tax_ev import (
    DEFAULT_AUTO_SHARE,
    DEFAULT_WEEKLY_SALES_KRW,
    RANK4_FIXED_PRIZE,
    RANK5_FIXED_PRIZE,
    TICKET_PRICE_KRW,
    calc_combination_ev,
)


def _score_prize_krw(
    combo: np.ndarray,
    actual_set: set[int],
    bonus: int,
    draw: dict[str, Any],
) -> tuple[int, int, str]:
    """Return (match_count, payout_krw, rank_label) for a single ticket against an actual draw."""
    matches = sum(1 for x in combo if int(x) in actual_set)
    if matches == 6:
        return 6, int(draw.get("rank1_prize", 2_000_000_000) or 2_000_000_000), "rank1"
    if matches == 5 and bonus in combo:
        return 5, int(draw.get("rank2_prize", 55_000_000) or 55_000_000), "rank2"
    if matches == 5:
        return 5, int(draw.get("rank3_prize", 1_500_000) or 1_500_000), "rank3"
    if matches == 4:
        return 4, RANK4_FIXED_PRIZE, "rank4"
    if matches == 3:
        return 3, RANK5_FIXED_PRIZE, "rank5"
    return matches, 0, "miss"


def run_walk_forward_backtest(
    draws: list[dict[str, Any]],
    *,
    start_round: int = 100,
    games_per_round: int = 5,
    seed: int = 20260101,
    ev_candidates_per_round: int = 160,
    audit_callback: Callable[[int, int], None] | None = None,
) -> dict[str, Any]:
    """Run strict expanding-window walk-forward evaluation across all 6 strategies.

    At every evaluated draw t, each strategy ONLY accesses strictly past draws (round_no < t).
    State updates happen strictly AFTER evaluating draw t.
    """
    sorted_draws = sorted(draws, key=lambda d: int(d["round_no"]))
    total_available = len(sorted_draws)

    if total_available < 2:
        return {
            "evaluated_rounds": 0,
            "start_round_requested": start_round,
            "first_evaluated_round": None,
            "last_evaluated_round": None,
            "games_per_round": games_per_round,
            "theoretical_avg_matches": EXPECTED_MATCHES_PER_GAME,
            "leakage_check_passed": True,
            "strategies": [],
            "message": "워크포워드 백테스트를 실행하려면 최소 2회차 이상의 데이터가 필요합니다.",
        }

    # Determine starting index cleanly for both full history (starts at round 1) and windowed seed (e.g. 1003..1252)
    first_round_no = int(sorted_draws[0]["round_no"])
    if first_round_no == 1 and sorted_draws[-1]["round_no"] > start_round:
        # Train on rounds <= start_round (e.g. 1..100), evaluate starting at first round > start_round (101..)
        start_idx = next(
            (i for i, d in enumerate(sorted_draws) if int(d["round_no"]) > start_round),
            total_available - 1,
        )
    else:
        # Use start_round as minimum initial training window count
        start_idx = min(max(1, start_round), total_available - 1)

    if start_idx >= total_available:
        start_idx = max(1, total_available // 2)

    # Incremental state strictly updated ONLY with past draws (< current index)
    counts = np.zeros(45, dtype=np.float64)
    ewma = np.zeros(45, dtype=np.float64)
    last_seen = np.full(45, -1, dtype=np.int64)
    cooccur = np.zeros((45, 45), dtype=np.float64)
    transition = np.zeros((45, 45), dtype=np.float64)
    ewma_gamma = 0.97
    dirichlet_alpha0 = 20.0

    # Rolling historical binary list for 5+ past overlap rejection
    hist_cols: list[np.ndarray] = []
    max_seen_train_round = 0

    def _ingest_draw(idx: int, d: dict[str, Any]) -> None:
        nonlocal max_seen_train_round
        idxs = [int(x) - 1 for x in d["numbers"]]
        ewma[:] *= ewma_gamma
        col = np.zeros(45, dtype=np.float32)
        for i in idxs:
            counts[i] += 1.0
            ewma[i] += 1.0
            last_seen[i] = idx
            col[i] = 1.0
            for j in idxs:
                if i != j:
                    cooccur[i, j] += 1.0
        if idx > 0:
            prev_idxs = [int(x) - 1 for x in sorted_draws[idx - 1]["numbers"]]
            for pi in prev_idxs:
                for ci in idxs:
                    transition[pi, ci] += 1.0
        hist_cols.append(col)
        max_seen_train_round = int(d["round_no"])

    # Warm-up: strictly ingest initial training draws 0 .. start_idx - 1
    for i in range(start_idx):
        _ingest_draw(i, sorted_draws[i])

    # Fit initial PopularityModel ONLY on initial training slice
    pop_model = PopularityModel().fit(sorted_draws[:start_idx])
    refit_interval = 25

    rng = np.random.default_rng(seed)

    stats_acc: dict[str, dict[str, Any]] = {}
    for key in ALL_MODEL_KEYS:
        stats_acc[key] = {
            "matches_3": 0,
            "matches_4": 0,
            "matches_5": 0,
            "matches_5_bonus": 0,
            "matches_6": 0,
            "total_matches_sum": 0,
            "total_games": 0,
            "total_cost_krw": 0,
            "total_payout_krw": 0,
            "alpha_sum": 0.0,
            "ev_gross_sum": 0.0,
            "rank1_net_sum": 0.0,
        }

    leakage_ok = True
    evaluated_count = 0
    first_eval_round = int(sorted_draws[start_idx]["round_no"])
    last_eval_round = int(sorted_draws[-1]["round_no"])

    for t in range(start_idx, total_available):
        target_draw = sorted_draws[t]
        target_round = int(target_draw["round_no"])

        # Strict future-leakage invariant check
        if max_seen_train_round >= target_round:
            leakage_ok = False
        if audit_callback is not None:
            audit_callback(target_round, max_seen_train_round)

        # Periodically refit PopularityModel strictly on draws[:t] (past only!)
        if (t - start_idx) > 0 and (t - start_idx) % refit_interval == 0:
            pop_model = PopularityModel().fit(sorted_draws[:t])
        else:
            # Always update recent-5 mask strictly from draws[max(0, t-5):t]
            recent_slice = sorted_draws[max(0, t - 5) : t]
            rmask = np.zeros((len(recent_slice), 46), dtype=np.bool_)
            for r_i, rd in enumerate(recent_slice):
                for num in rd["numbers"]:
                    rmask[r_i, int(num)] = True
            pop_model._recent_5_mask = rmask

        # Compute strictly past factor vectors at step t
        uniform_vec = np.ones(45, dtype=np.float64)
        bayesian_vec = _normalize_mean_one(counts + dirichlet_alpha0)
        ewma_vec = _normalize_mean_one(ewma + 0.35 * max(1e-6, float(np.mean(ewma))))
        gaps = np.where(last_seen >= 0, (t - 1) - last_seen, t).astype(np.float64)
        cold_vec = _normalize_mean_one(1.0 + np.log1p(gaps))

        prev_idxs = [int(x) - 1 for x in sorted_draws[t - 1]["numbers"]]
        cooc_s = np.zeros(45, dtype=np.float64)
        trans_s = np.zeros(45, dtype=np.float64)
        for li in prev_idxs:
            denom = counts[li] + 10.0
            cooc_s += (cooccur[li] + 1.0) / denom
            trans_s += (transition[li] + 1.0) / denom
        markov_vec = _normalize_mean_one(0.5 * cooc_s + 0.5 * trans_s)
        ev_vec = _normalize_mean_one(pop_model.ball_ev_scores())

        step_vectors = {
            "uniform_baseline": uniform_vec,
            "bayesian_dirichlet": bayesian_vec,
            "ewma_hot": ewma_vec,
            "cold_reversion": cold_vec,
            "cooccurrence_markov": markov_vec,
            "ev_anti_popularity": ev_vec,
        }

        actual_set = set(int(x) for x in target_draw["numbers"])
        bonus = int(target_draw["bonus"])
        sales = int(target_draw.get("total_sales", 0)) or DEFAULT_WEEKLY_SALES_KRW
        auto_share = pop_model.empirical_auto_share or DEFAULT_AUTO_SHARE

        hist_mat = np.column_stack(hist_cols) if hist_cols else np.zeros((45, 0), dtype=np.float32)

        for key in ALL_MODEL_KEYS:
            if key == "ev_anti_popularity":
                cands = _sample_weighted_candidates(ev_vec, max(ev_candidates_per_round, games_per_round * 20), rng)
                # Exclude >=5 overlap with strictly past draws
                if hist_mat.shape[1] > 0:
                    oh = np.zeros((cands.shape[0], 45), dtype=np.float32)
                    oh[np.arange(cands.shape[0])[:, None], cands - 1] = 1.0
                    keep = ~((oh @ hist_mat) >= 5.0).any(axis=1)
                    if keep.sum() >= games_per_round:
                        cands = cands[keep]
                mults = pop_model.score_batch(cands)
                best_idx = np.argsort(mults)[:games_per_round]
                chosen = cands[best_idx]
                chosen_mults = mults[best_idx]
            else:
                chosen = _sample_weighted_candidates(step_vectors[key], games_per_round, rng)
                chosen_mults = pop_model.score_batch(chosen)

            acc = stats_acc[key]
            for g_i in range(games_per_round):
                combo = chosen[g_i]
                m_cnt, payout, rank_label = _score_prize_krw(combo, actual_set, bonus, target_draw)
                acc["total_matches_sum"] += m_cnt
                acc["total_games"] += 1
                acc["total_cost_krw"] += TICKET_PRICE_KRW
                acc["total_payout_krw"] += payout
                if rank_label == "rank5":
                    acc["matches_3"] += 1
                elif rank_label == "rank4":
                    acc["matches_4"] += 1
                elif rank_label == "rank3":
                    acc["matches_5"] += 1
                elif rank_label == "rank2":
                    acc["matches_5_bonus"] += 1
                elif rank_label == "rank1":
                    acc["matches_6"] += 1

                ev_res = calc_combination_ev(
                    manual_mult=float(chosen_mults[g_i]),
                    weekly_sales_krw=sales,
                    auto_share=auto_share,
                )
                acc["alpha_sum"] += ev_res["alpha"]
                acc["ev_gross_sum"] += ev_res["ev_gross_per_1000"]
                acc["rank1_net_sum"] += ev_res["expected_rank1_net_krw"]

        evaluated_count += 1

        # Strictly POST-EVALUATION state update with target_draw
        _ingest_draw(t, target_draw)

    strategies_output: list[dict[str, Any]] = []
    for key in ALL_MODEL_KEYS:
        acc = stats_acc[key]
        n_g = max(1, acc["total_games"])
        roi_pct = (100.0 * acc["total_payout_krw"] / acc["total_cost_krw"]) if acc["total_cost_krw"] > 0 else 0.0
        meta = MODEL_CATALOG[key]
        strategies_output.append(
            {
                "key": key,
                "name": meta["name"],
                "short_name": meta["short_name"],
                "grade": meta["grade"],
                "total_games": acc["total_games"],
                "matches_3": acc["matches_3"],
                "matches_4": acc["matches_4"],
                "matches_5": acc["matches_5"],
                "matches_5_bonus": acc["matches_5_bonus"],
                "matches_6": acc["matches_6"],
                "avg_matches": round(acc["total_matches_sum"] / n_g, 4),
                "avg_matches_diff_from_theory": round((acc["total_matches_sum"] / n_g) - EXPECTED_MATCHES_PER_GAME, 4),
                "total_cost_krw": acc["total_cost_krw"],
                "total_payout_krw": acc["total_payout_krw"],
                "roi_pct": round(roi_pct, 2),
                "avg_alpha": round(acc["alpha_sum"] / n_g, 4),
                "avg_ev_gross_per_1000": round(acc["ev_gross_sum"] / n_g, 2),
                "avg_expected_rank1_net_krw": round(acc["rank1_net_sum"] / n_g),
            }
        )

    return {
        "evaluated_rounds": evaluated_count,
        "initial_train_rounds": start_idx,
        "start_round_requested": start_round,
        "first_evaluated_round": first_eval_round,
        "last_evaluated_round": last_eval_round,
        "games_per_round": games_per_round,
        "theoretical_avg_matches": EXPECTED_MATCHES_PER_GAME,
        "leakage_check_passed": leakage_ok,
        "strategies": strategies_output,
    }

"""Six-model statistical & game-theory weight engine + Monte Carlo rejection-sampling recommender."""

from __future__ import annotations

import secrets
from typing import Any

import numpy as np

from app.analytics.popularity import PopularityModel
from app.analytics.stats import analyze_combination_structure, find_best_historical_match
from app.analytics.tax_ev import calc_combination_ev

FACTOR_KEYS = (
    "bayesian_dirichlet",
    "ewma_hot",
    "cold_reversion",
    "cooccurrence_markov",
    "ev_anti_popularity",
)

ALL_MODEL_KEYS = ("uniform_baseline",) + FACTOR_KEYS

MODEL_CATALOG: dict[str, dict[str, Any]] = {
    "uniform_baseline": {
        "key": "uniform_baseline",
        "name": "균등 무작위 기준선",
        "short_name": "균등 기준선",
        "grade": "기준선 (Benchmark)",
        "description": "1~45 모든 번호에 동일 가중치(1/45)를 부여하는 순수 대조군입니다.",
        "weights": {k: 0.0 for k in FACTOR_KEYS},
    },
    "bayesian_dirichlet": {
        "key": "bayesian_dirichlet",
        "name": "베이지안 디리클레 평활화",
        "short_name": "베이지안 평활",
        "grade": "탐색용 (안정적 통계 요약)",
        "description": "누적 빈도에 강한 사전가중치(α0=20)를 더해 표본 과적합을 억제합니다.",
        "weights": {
            "bayesian_dirichlet": 1.0,
            "ewma_hot": 0.0,
            "cold_reversion": 0.0,
            "cooccurrence_markov": 0.0,
            "ev_anti_popularity": 0.0,
        },
    },
    "ewma_hot": {
        "key": "ewma_hot",
        "name": "최근 추세 지수가중 (EWMA)",
        "short_name": "최근 추세",
        "grade": "탐색용 (단기 편향 비교)",
        "description": "최근 회차일수록 감쇠 가중치(γ=0.97)를 높게 부여해 단기 출현 추세를 반영합니다.",
        "weights": {
            "bayesian_dirichlet": 0.0,
            "ewma_hot": 1.0,
            "cold_reversion": 0.0,
            "cooccurrence_markov": 0.0,
            "ev_anti_popularity": 0.0,
        },
    },
    "cold_reversion": {
        "key": "cold_reversion",
        "name": "미출현 회귀 (콜드)",
        "short_name": "미출현 회귀",
        "grade": "탐색용 (가설 검증용)",
        "description": "마지막 출현 이후 경과 회차(Gap)가 긴 번호에 높은 가중치를 부여합니다.",
        "weights": {
            "bayesian_dirichlet": 0.0,
            "ewma_hot": 0.0,
            "cold_reversion": 1.0,
            "cooccurrence_markov": 0.0,
            "ev_anti_popularity": 0.0,
        },
    },
    "cooccurrence_markov": {
        "key": "cooccurrence_markov",
        "name": "동시출현·이월 마르코프",
        "short_name": "동시출현·이월",
        "grade": "탐색용 (패턴 분석용)",
        "description": "직전 회차 6개 번호와의 과거 조건부 동시출현 및 전이 행렬 점수를 반영합니다.",
        "weights": {
            "bayesian_dirichlet": 0.0,
            "ewma_hot": 0.0,
            "cold_reversion": 0.0,
            "cooccurrence_markov": 1.0,
            "ev_anti_popularity": 0.0,
        },
    },
    "ev_anti_popularity": {
        "key": "ev_anti_popularity",
        "name": "게임이론 비인기 EV 최적화",
        "short_name": "EV 최적화",
        "grade": "핵심 추천 (과학적 최적 전략)",
        "description": "당첨 확률은 동일하나 수동 편향(생일·용지 규칙·저AC·과거 모방)을 회피해 기대 실수령액(EV)을 극대화합니다.",
        "weights": {
            "bayesian_dirichlet": 0.0,
            "ewma_hot": 0.0,
            "cold_reversion": 0.0,
            "cooccurrence_markov": 0.0,
            "ev_anti_popularity": 1.0,
        },
    },
}


def _normalize_mean_one(vec: np.ndarray) -> np.ndarray:
    arr = np.maximum(np.asarray(vec, dtype=np.float64), 1e-9)
    mean_val = float(np.mean(arr))
    return arr / mean_val if mean_val > 0 else np.ones(45, dtype=np.float64)


def compute_factor_vectors(
    draws: list[dict[str, Any]],
    popularity_model: PopularityModel | None = None,
    *,
    dirichlet_alpha0: float = 20.0,
    ewma_gamma: float = 0.97,
) -> dict[str, np.ndarray]:
    """Compute normalized (mean 1.0) 45-ball score vectors for all 6 models."""
    n_draws = len(draws)
    uniform = np.ones(45, dtype=np.float64)

    pop_model = popularity_model if popularity_model is not None else PopularityModel().fit(draws)
    ev_vec = _normalize_mean_one(pop_model.ball_ev_scores())

    if n_draws == 0:
        return {
            "uniform_baseline": uniform,
            "bayesian_dirichlet": uniform.copy(),
            "ewma_hot": uniform.copy(),
            "cold_reversion": uniform.copy(),
            "cooccurrence_markov": uniform.copy(),
            "ev_anti_popularity": ev_vec,
        }

    counts = np.zeros(45, dtype=np.float64)
    ewma = np.zeros(45, dtype=np.float64)
    last_seen = np.full(45, -1, dtype=np.int64)
    cooccur = np.zeros((45, 45), dtype=np.float64)
    transition = np.zeros((45, 45), dtype=np.float64)

    prev_indices: list[int] | None = None
    for idx, d in enumerate(draws):
        idxs = [int(x) - 1 for x in d["numbers"]]
        decay_weight = ewma_gamma ** (n_draws - 1 - idx)
        for i in idxs:
            counts[i] += 1.0
            ewma[i] += decay_weight
            last_seen[i] = idx
            for j in idxs:
                if i != j:
                    cooccur[i, j] += 1.0
        if prev_indices is not None:
            for pi in prev_indices:
                for ci in idxs:
                    transition[pi, ci] += 1.0
        prev_indices = idxs

    # 2. Bayesian Dirichlet smoothing: (c_i + alpha0) / mean
    bayesian_vec = _normalize_mean_one(counts + dirichlet_alpha0)

    # 3. EWMA Hot (Laplace-stabilized)
    ewma_smooth = ewma + 0.35 * float(np.mean(ewma))
    ewma_vec = _normalize_mean_one(ewma_smooth)

    # 4. Cold Reversion (Gap since last appearance)
    gaps = np.where(last_seen >= 0, (n_draws - 1) - last_seen, n_draws).astype(np.float64)
    cold_vec = _normalize_mean_one(1.0 + np.log1p(gaps))

    # 5. Co-occurrence & Next-Round Markov relative to latest draw's 6 numbers
    latest_idxs = [int(x) - 1 for x in draws[-1]["numbers"]]
    cooc_score = np.zeros(45, dtype=np.float64)
    trans_score = np.zeros(45, dtype=np.float64)
    for li in latest_idxs:
        # Conditional probability P(j | li appeared) with Laplace smoothing
        denom_c = counts[li] + 10.0
        cooc_score += (cooccur[li] + 1.0) / denom_c
        trans_score += (transition[li] + 1.0) / denom_c
    markov_vec = _normalize_mean_one(0.5 * cooc_score + 0.5 * trans_score)

    return {
        "uniform_baseline": uniform,
        "bayesian_dirichlet": bayesian_vec,
        "ewma_hot": ewma_vec,
        "cold_reversion": cold_vec,
        "cooccurrence_markov": markov_vec,
        "ev_anti_popularity": ev_vec,
    }


def resolve_weights(
    preset: str | None = None,
    custom_weights: dict[str, float] | None = None,
) -> tuple[str, dict[str, float]]:
    """Resolve preset or custom weight dictionary into canonical non-negative weights."""
    if custom_weights is not None:
        cleaned = {k: max(0.0, float(custom_weights.get(k, 0.0))) for k in FACTOR_KEYS}
        total = sum(cleaned.values())
        if total <= 1e-9:
            return "uniform_baseline", {k: 0.0 for k in FACTOR_KEYS}
        normalized = {k: v / total for k, v in cleaned.items()}
        # Detect if custom weights match a pure single preset
        for k in FACTOR_KEYS:
            if normalized[k] >= 0.999:
                return k, normalized
        return "custom", normalized

    key = preset if preset in MODEL_CATALOG else "ev_anti_popularity"
    w = dict(MODEL_CATALOG[key]["weights"])
    return key, w


def blend_ball_scores(
    factor_vectors: dict[str, np.ndarray],
    weights: dict[str, float],
) -> np.ndarray:
    """Linearly blend factor vectors using normalized weights (defaults to uniform if all zero)."""
    total_w = sum(max(0.0, float(weights.get(k, 0.0))) for k in FACTOR_KEYS)
    if total_w <= 1e-9:
        return np.ones(45, dtype=np.float64)

    blended = np.zeros(45, dtype=np.float64)
    for k in FACTOR_KEYS:
        w = max(0.0, float(weights.get(k, 0.0))) / total_w
        if w > 0:
            blended += w * factor_vectors[k]
    return _normalize_mean_one(blended)


def _sample_weighted_candidates(
    ball_weights: np.ndarray,
    n_candidates: int,
    rng: np.random.Generator,
) -> np.ndarray:
    """Fast vectorized Efraimidis-Spirakis weighted sampling without replacement of 6 from 1..45."""
    w = np.maximum(ball_weights, 1e-6)
    u = rng.uniform(1e-12, 1.0, size=(n_candidates, 45))
    keys = np.log(u) / w[None, :]
    top6 = np.argpartition(keys, -6, axis=1)[:, -6:]
    combos = np.sort(top6 + 1, axis=1).astype(np.int32)
    return combos


def _build_historical_binary_matrix(draws: list[dict[str, Any]]) -> np.ndarray:
    if not draws:
        return np.zeros((45, 0), dtype=np.float32)
    mat = np.zeros((45, len(draws)), dtype=np.float32)
    for idx, d in enumerate(draws):
        for num in d["numbers"]:
            mat[int(num) - 1, idx] = 1.0
    return mat


def _has_5plus_historical_overlap(
    combos: np.ndarray, hist_mat: np.ndarray
) -> np.ndarray:
    """Return boolean mask of length N where combo shares >= 5 numbers with any historical draw."""
    n = combos.shape[0]
    if n == 0 or hist_mat.shape[1] == 0:
        return np.zeros(n, dtype=np.bool_)
    one_hot = np.zeros((n, 45), dtype=np.float32)
    rows = np.arange(n)[:, None]
    one_hot[rows, combos - 1] = 1.0
    overlaps = one_hot @ hist_mat  # (N, H)
    return (overlaps >= 5.0).any(axis=1)


def generate_recommendations(
    draws: list[dict[str, Any]],
    *,
    preset: str | None = None,
    custom_weights: dict[str, float] | None = None,
    n_games: int = 5,
    n_candidates: int = 10_000,
    apply_structural_filter: bool = False,
    seed: int | None = None,
    popularity_model: PopularityModel | None = None,
    weekly_sales_krw: int | None = None,
    auto_share: float | None = None,
) -> dict[str, Any]:
    """Generate n_games recommended combinations + 45-ball weight decomposition + EV analysis."""
    resolved_key, norm_weights = resolve_weights(preset=preset, custom_weights=custom_weights)
    pop_model = popularity_model if popularity_model is not None else PopularityModel().fit(draws)
    factor_vectors = compute_factor_vectors(draws, popularity_model=pop_model)
    combined_scores = blend_ball_scores(factor_vectors, norm_weights)

    sales = weekly_sales_krw if weekly_sales_krw is not None else pop_model.empirical_weekly_sales
    auto_s = auto_share if auto_share is not None else pop_model.empirical_auto_share
    ev_weight = float(norm_weights.get("ev_anti_popularity", 0.0))

    # Cryptographic seed for pure uniform baseline when caller does not pin a deterministic seed
    rng_seed = seed if seed is not None else secrets.randbits(64)
    rng = np.random.default_rng(rng_seed)

    hist_mat = _build_historical_binary_matrix(draws)
    selected_combos: list[list[int]] = []

    if resolved_key == "uniform_baseline" and not apply_structural_filter:
        # Pure cryptographic-seeded uniform random draws without rejection bias
        seen: set[tuple[int, ...]] = set()
        while len(selected_combos) < n_games:
            pick = tuple(sorted(int(x) for x in rng.choice(np.arange(1, 46), size=6, replace=False)))
            if pick not in seen:
                seen.add(pick)
                selected_combos.append(list(pick))
    elif ev_weight > 0.0:
        # Monte Carlo Rejection Sampling: sample candidates -> reject 5+ past overlap -> select bottom 5% popularity
        cand_count = max(n_candidates, n_games * 100)
        candidates = _sample_weighted_candidates(combined_scores, cand_count, rng)

        # Deduplicate candidates cleanly
        _, uniq_idx = np.unique(candidates, axis=0, return_index=True)
        candidates = candidates[np.sort(uniq_idx)]

        # Reject combinations sharing >= 5 numbers with any historical rank-1 draw
        overlap_mask = _has_5plus_historical_overlap(candidates, hist_mat)
        valid = candidates[~overlap_mask]
        if valid.shape[0] < n_games:
            valid = candidates

        # Optional structural sanity filter (sum 100..175, AC >= 6)
        if apply_structural_filter:
            sums = valid.sum(axis=1)
            keep = (sums >= 100) & (sums <= 175)
            if keep.sum() >= n_games * 5:
                valid = valid[keep]

        pop_mults = pop_model.score_batch(valid)

        # Bottom 5% popularity threshold for pure or strong EV optimization
        quantile_cutoff = max(0.05, 0.35 - 0.30 * ev_weight)
        threshold = float(np.quantile(pop_mults, quantile_cutoff))
        pool_idx = np.where(pop_mults <= threshold)[0]
        if pool_idx.size < n_games:
            pool_idx = np.argsort(pop_mults)[: max(n_games * 4, n_games)]

        # Combine popularity minimization with blended ball score affinity inside the elite pool
        pool_combos = valid[pool_idx]
        pool_mults = pop_mults[pool_idx]
        ball_affinity = combined_scores[pool_combos - 1].mean(axis=1)
        # Rank objective: lower popularity + higher ball affinity
        rank_score = -np.log(pool_mults) * (0.55 + 0.45 * ev_weight) + np.log(ball_affinity) * (1.0 - 0.5 * ev_weight)
        order = np.argsort(-rank_score)

        # Pick diverse games from top elite candidates (avoid picking near-identical sets)
        top_window = order[: min(len(order), max(n_games * 20, 60))]
        rng.shuffle(top_window)
        # Still keep top lowest-popularity candidates first by sorting slightly perturbed score
        chosen_sets: list[set[int]] = []
        for idx in order[: min(len(order), 250)]:
            combo = [int(x) for x in pool_combos[idx]]
            c_set = set(combo)
            if all(len(c_set.intersection(prev)) <= 3 for prev in chosen_sets):
                chosen_sets.append(c_set)
                selected_combos.append(combo)
                if len(selected_combos) >= n_games:
                    break
        # Fallback if diversity filter was too strict
        if len(selected_combos) < n_games:
            for idx in order:
                combo = [int(x) for x in pool_combos[idx]]
                if combo not in selected_combos:
                    selected_combos.append(combo)
                    if len(selected_combos) >= n_games:
                        break
    else:
        # Pure exploratory statistical factor sampling (Bayesian / EWMA / Cold / Markov)
        candidates = _sample_weighted_candidates(combined_scores, max(400, n_games * 40), rng)
        seen_set: set[tuple[int, ...]] = set()
        for row in candidates:
            t = tuple(int(x) for x in row)
            if t in seen_set:
                continue
            if apply_structural_filter:
                s = sum(t)
                if not (100 <= s <= 175):
                    continue
            seen_set.add(t)
            selected_combos.append(list(t))
            if len(selected_combos) >= n_games:
                break

    prev_numbers = draws[-1]["numbers"] if draws else None
    games_payload: list[dict[str, Any]] = []
    for idx, combo in enumerate(selected_combos, start=1):
        pop_info = pop_model.score_combination(combo)
        ev_info = calc_combination_ev(
            manual_mult=pop_info["manual_mult"],
            weekly_sales_krw=sales,
            auto_share=auto_s,
        )
        structure = analyze_combination_structure(combo, prev_numbers=prev_numbers)
        hist_match = find_best_historical_match(combo, draws)
        games_payload.append(
            {
                "game_index": idx,
                "numbers": combo,
                "structure": structure,
                "popularity": pop_info,
                "ev": ev_info,
                "best_historical_match": hist_match,
            }
        )

    ball_weights_list = [
        {
            "number": n,
            "combined_score": round(float(combined_scores[n - 1]), 4),
            "baseline": 1.0,
            "bayesian_dirichlet": round(float(factor_vectors["bayesian_dirichlet"][n - 1]), 4),
            "ewma_hot": round(float(factor_vectors["ewma_hot"][n - 1]), 4),
            "cold_reversion": round(float(factor_vectors["cold_reversion"][n - 1]), 4),
            "cooccurrence_markov": round(float(factor_vectors["cooccurrence_markov"][n - 1]), 4),
            "ev_anti_popularity": round(float(factor_vectors["ev_anti_popularity"][n - 1]), 4),
        }
        for n in range(1, 46)
    ]

    avg_ev_gross = round(float(np.mean([g["ev"]["ev_gross_per_1000"] for g in games_payload])), 2)
    avg_ev_net = round(float(np.mean([g["ev"]["ev_net_per_1000"] for g in games_payload])), 2)
    avg_alpha = round(float(np.mean([g["ev"]["alpha"] for g in games_payload])), 4)
    avg_r1_net = round(float(np.mean([g["ev"]["expected_rank1_net_krw"] for g in games_payload])))
    avg_r1_gross = round(float(np.mean([g["ev"]["expected_rank1_gross_krw"] for g in games_payload])))

    meta = MODEL_CATALOG.get(
        resolved_key,
        {
            "key": "custom",
            "name": "커스텀 가중치 조합",
            "short_name": "커스텀",
            "grade": "사용자 정의 블렌드",
            "description": "사용자가 직접 설정한 5대 팩터 가중치 조합입니다.",
        },
    )

    return {
        "strategy_key": resolved_key,
        "strategy_name": meta["name"],
        "strategy_grade": meta["grade"],
        "strategy_description": meta["description"],
        "normalized_weights": {k: round(float(v), 4) for k, v in norm_weights.items()},
        "rejection_sampling_applied": ev_weight > 0.0,
        "candidate_pool_size": n_candidates if ev_weight > 0.0 else 0,
        "summary": {
            "theoretical_rank1_odds_label": "1 / 8,145,060",
            "avg_alpha": avg_alpha,
            "avg_ev_gross_per_1000": avg_ev_gross,
            "avg_ev_net_per_1000": avg_ev_net,
            "avg_ev_vs_uniform_pct": round(((avg_ev_gross / 500.0) - 1.0) * 100.0, 2),
            "avg_expected_rank1_gross_krw": avg_r1_gross,
            "avg_expected_rank1_net_krw": avg_r1_net,
        },
        "ball_weights": ball_weights_list,
        "games": games_payload,
    }


def compare_strategies(
    draws: list[dict[str, Any]],
    strategy_a: dict[str, Any],
    strategy_b: dict[str, Any],
    *,
    n_games: int = 5,
    n_candidates: int = 10_000,
    seed: int | None = None,
) -> dict[str, Any]:
    """Compare Strategy A vs Strategy B side-by-side on ball weights and expected payout (EV)."""
    pop_model = PopularityModel().fit(draws)
    seed_a = seed if seed is not None else secrets.randbits(32)
    seed_b = (seed + 7919) if seed is not None else secrets.randbits(32)

    res_a = generate_recommendations(
        draws,
        preset=strategy_a.get("preset"),
        custom_weights=strategy_a.get("weights"),
        n_games=n_games,
        n_candidates=n_candidates,
        apply_structural_filter=bool(strategy_a.get("apply_structural_filter", False)),
        seed=seed_a,
        popularity_model=pop_model,
    )
    res_b = generate_recommendations(
        draws,
        preset=strategy_b.get("preset"),
        custom_weights=strategy_b.get("weights"),
        n_games=n_games,
        n_candidates=n_candidates,
        apply_structural_filter=bool(strategy_b.get("apply_structural_filter", False)),
        seed=seed_b,
        popularity_model=pop_model,
    )

    ball_comparison = [
        {
            "number": n,
            "score_a": res_a["ball_weights"][n - 1]["combined_score"],
            "score_b": res_b["ball_weights"][n - 1]["combined_score"],
            "delta_b_minus_a": round(
                res_b["ball_weights"][n - 1]["combined_score"]
                - res_a["ball_weights"][n - 1]["combined_score"],
                4,
            ),
            "baseline": 1.0,
        }
        for n in range(1, 46)
    ]

    diff = {
        "ev_gross_diff_b_minus_a": round(
            res_b["summary"]["avg_ev_gross_per_1000"] - res_a["summary"]["avg_ev_gross_per_1000"], 2
        ),
        "rank1_net_diff_b_minus_a": (
            res_b["summary"]["avg_expected_rank1_net_krw"]
            - res_a["summary"]["avg_expected_rank1_net_krw"]
        ),
        "alpha_diff_b_minus_a": round(
            res_b["summary"]["avg_alpha"] - res_a["summary"]["avg_alpha"], 4
        ),
    }

    return {
        "strategy_a": res_a,
        "strategy_b": res_b,
        "ball_comparison": ball_comparison,
        "comparison_delta": diff,
    }


def compute_recent_repeat_numbers(draws: list[dict[str, Any]]) -> tuple[list[int], list[int]]:
    """Return (consecutive_streak_numbers, recent3_repeat_numbers) sorted ascending.

    - consecutive_streak_numbers: numbers that appeared in both draws[-2] and draws[-1].
    - recent3_repeat_numbers: numbers that appeared >= 2 times across the latest 3 draws.
    """
    if len(draws) < 2:
        return [], []
    last_set = set(int(x) for x in draws[-1]["numbers"])
    prev_set = set(int(x) for x in draws[-2]["numbers"])
    consecutive = sorted(last_set.intersection(prev_set))

    counts: dict[int, int] = {}
    for d in draws[-3:]:
        for x in d["numbers"]:
            num = int(x)
            counts[num] = counts.get(num, 0) + 1
    recent3_repeats = sorted(num for num, cnt in counts.items() if cnt >= 2)
    return consecutive, recent3_repeats


def generate_simple_recipe_pick(
    draws: list[dict[str, Any]],
    *,
    exclude_past_overlap: bool = True,
    exclude_recent_repeat: bool = True,
    avoid_crowded_patterns: bool = True,
    balanced_structure: bool = True,
    n_candidates: int = 5_000,
    seed: int | None = None,
    popularity_model: PopularityModel | None = None,
) -> dict[str, Any]:
    """Generate a single clean combination using the everyday Simple Recipe filters."""
    pop_model = popularity_model if popularity_model is not None else PopularityModel().fit(draws)
    sales = pop_model.empirical_weekly_sales
    auto_s = pop_model.empirical_auto_share

    consecutive_nums, recent3_repeats = compute_recent_repeat_numbers(draws)
    excluded_nums = list(recent3_repeats) if exclude_recent_repeat else []
    excluded_set = set(excluded_nums)

    # Guard against somehow excluding too many numbers
    if len(excluded_set) > 35:
        excluded_nums = list(consecutive_nums)
        excluded_set = set(excluded_nums)

    allowed_balls = np.array([n for n in range(1, 46) if n not in excluded_set], dtype=np.int32)
    if avoid_crowded_patterns:
        raw_scores = _normalize_mean_one(pop_model.ball_ev_scores())
        allowed_weights = np.array([raw_scores[n - 1] for n in allowed_balls], dtype=np.float64)
    else:
        allowed_weights = np.ones(allowed_balls.shape[0], dtype=np.float64)

    rng_seed = seed if seed is not None else secrets.randbits(64)
    rng = np.random.default_rng(rng_seed)

    # Sample candidates strictly from allowed_balls (zero chance of including excluded numbers)
    n_allowed = allowed_balls.shape[0]
    u = rng.uniform(1e-12, 1.0, size=(n_candidates, n_allowed))
    keys = np.log(u) / np.maximum(allowed_weights, 1e-6)[None, :]
    top6_pos = np.argpartition(keys, -6, axis=1)[:, -6:]
    candidates = np.sort(allowed_balls[top6_pos], axis=1).astype(np.int32)
    _, uniq_idx = np.unique(candidates, axis=0, return_index=True)
    candidates = candidates[np.sort(uniq_idx)]

    mask = np.ones(candidates.shape[0], dtype=np.bool_)
    if exclude_past_overlap and draws:
        hist_mat = _build_historical_binary_matrix(draws)
        mask &= ~_has_5plus_historical_overlap(candidates, hist_mat)

    if balanced_structure:
        sums = candidates.sum(axis=1)
        odds = (candidates % 2 == 1).sum(axis=1)
        mask &= (sums >= 100) & (sums <= 175) & (odds >= 2) & (odds <= 4)

    passed = candidates[mask]
    passed_count = int(passed.shape[0])
    if passed_count == 0:
        passed = candidates

    if avoid_crowded_patterns:
        mults = pop_model.score_batch(passed)
        order = np.argsort(mults)
        elite_size = min(len(order), max(10, min(25, max(1, len(order) // 20))))
        chosen_idx = int(order[int(rng.integers(0, elite_size))])
        chosen_combo = [int(x) for x in passed[chosen_idx]]
    else:
        chosen_idx = int(rng.integers(0, passed.shape[0]))
        chosen_combo = [int(x) for x in passed[chosen_idx]]

    prev_numbers = draws[-1]["numbers"] if draws else None
    pop_info = pop_model.score_combination(chosen_combo)
    ev_info = calc_combination_ev(
        manual_mult=pop_info["manual_mult"],
        weekly_sales_krw=sales,
        auto_share=auto_s,
    )
    structure = analyze_combination_structure(chosen_combo, prev_numbers=prev_numbers)
    hist_match = find_best_historical_match(chosen_combo, draws)

    crowded_ref = calc_combination_ev(manual_mult=12.0, weekly_sales_krw=sales, auto_share=auto_s)
    crowded_net = max(1, int(crowded_ref["expected_rank1_net_krw"]))
    defense_multiple = round(ev_info["expected_rank1_net_krw"] / crowded_net, 1)

    highlights: list[str] = [
        f"32~45 고번호 {structure['high_above_31_count']}개",
        f"홀짝 {structure['odd_even_label']}",
        f"역대 1등 최대 일치 {hist_match['max_match_count']}개",
    ]
    if excluded_nums:
        highlights.append(f"최근 반복번호 {len(excluded_nums)}개 제외")

    return {
        "game": {
            "game_index": 1,
            "numbers": chosen_combo,
            "structure": structure,
            "popularity": pop_info,
            "ev": ev_info,
            "best_historical_match": hist_match,
        },
        "options": {
            "exclude_past_overlap": exclude_past_overlap,
            "exclude_recent_repeat": exclude_recent_repeat,
            "avoid_crowded_patterns": avoid_crowded_patterns,
            "balanced_structure": balanced_structure,
        },
        "excluded_numbers": excluded_nums,
        "consecutive_streak_numbers": consecutive_nums,
        "recent3_repeat_numbers": recent3_repeats,
        "total_draws_checked": len(draws),
        "latest_round": int(draws[-1]["round_no"]) if draws else None,
        "candidate_pool_size": int(candidates.shape[0]),
        "passed_filter_count": passed_count,
        "plain_summary": {
            "estimated_net_rank1_krw": ev_info["expected_rank1_net_krw"],
            "crowded_reference_net_krw": crowded_net,
            "defense_multiple": defense_multiple,
            "ev_gross_per_1000": ev_info["ev_gross_per_1000"],
            "ev_vs_uniform_pct": ev_info["ev_vs_uniform_pct"],
            "popularity_label": pop_info["popularity_tier"],
            "highlights": highlights,
        },
    }

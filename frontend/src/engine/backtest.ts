/**
 * Strict Expanding-Window Walk-Forward Backtesting Engine (zero future data leakage).
 * Faithful 1:1 TypeScript port of backend/app/analytics/backtest.py.
 */

import type { BacktestResponse, BacktestStrategyRow, DrawRecord } from '../types';
import { PopularityModel } from './popularity';
import {
  ALL_MODEL_KEYS,
  encodeComboBitmask,
  has5PlusHistoricalOverlap,
  MODEL_CATALOG,
  type ModelKey,
  normalizeMeanOne,
  sampleWeightedCandidatesFlat,
} from './recommender';
import { createRng, roundTo } from './rng';
import { EXPECTED_MATCHES_PER_GAME } from './stats';
import {
  calcCombinationEv,
  DEFAULT_AUTO_SHARE,
  DEFAULT_WEEKLY_SALES_KRW,
  RANK4_FIXED_PRIZE,
  RANK5_FIXED_PRIZE,
  TICKET_PRICE_KRW,
} from './taxEv';

type RankLabel = 'rank1' | 'rank2' | 'rank3' | 'rank4' | 'rank5' | 'miss';

function scorePrizeKrw(
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  c4: number,
  c5: number,
  actualMask: Uint8Array,
  bonus: number,
  draw: DrawRecord,
): { matches: number; payout: number; rank: RankLabel } {
  const matches =
    actualMask[c0] +
    actualMask[c1] +
    actualMask[c2] +
    actualMask[c3] +
    actualMask[c4] +
    actualMask[c5];
  if (matches === 6) {
    return { matches: 6, payout: draw.rank1_prize || 2_000_000_000, rank: 'rank1' };
  }
  if (matches === 5) {
    const hasBonus =
      c0 === bonus || c1 === bonus || c2 === bonus || c3 === bonus || c4 === bonus || c5 === bonus;
    if (hasBonus) {
      return { matches: 5, payout: draw.rank2_prize || 55_000_000, rank: 'rank2' };
    }
    return { matches: 5, payout: draw.rank3_prize || 1_500_000, rank: 'rank3' };
  }
  if (matches === 4) {
    return { matches: 4, payout: RANK4_FIXED_PRIZE, rank: 'rank4' };
  }
  if (matches === 3) {
    return { matches: 3, payout: RANK5_FIXED_PRIZE, rank: 'rank5' };
  }
  return { matches, payout: 0, rank: 'miss' };
}

export interface BacktestOptions {
  startRound?: number;
  gamesPerRound?: number;
  seed?: number;
  evCandidatesPerRound?: number;
  auditCallback?: (targetRound: number, maxTrainRound: number) => void;
}

export function runWalkForwardBacktest(
  draws: readonly DrawRecord[],
  options: BacktestOptions = {},
): BacktestResponse {
  const startRound = options.startRound ?? 100;
  const gamesPerRound = options.gamesPerRound ?? 5;
  const seed = options.seed ?? 20260101;
  const evCandidatesPerRound = options.evCandidatesPerRound ?? 160;
  const auditCallback = options.auditCallback;

  const sortedDraws = [...draws].sort((a, b) => a.round_no - b.round_no);
  const totalAvailable = sortedDraws.length;

  if (totalAvailable < 2) {
    return {
      evaluated_rounds: 0,
      initial_train_rounds: 0,
      start_round_requested: startRound,
      first_evaluated_round: null,
      last_evaluated_round: null,
      games_per_round: gamesPerRound,
      theoretical_avg_matches: EXPECTED_MATCHES_PER_GAME,
      leakage_check_passed: true,
      strategies: [],
    };
  }

  const firstRoundNo = sortedDraws[0].round_no;
  let startIdx: number;
  if (firstRoundNo === 1 && sortedDraws[totalAvailable - 1].round_no > startRound) {
    const found = sortedDraws.findIndex((d) => d.round_no > startRound);
    startIdx = found >= 0 ? found : totalAvailable - 1;
  } else {
    startIdx = Math.min(Math.max(1, startRound), totalAvailable - 1);
  }
  if (startIdx >= totalAvailable) {
    startIdx = Math.max(1, Math.floor(totalAvailable / 2));
  }

  // Incremental state strictly updated ONLY with past draws (< current index)
  const counts = new Float64Array(45);
  const ewma = new Float64Array(45);
  const lastSeen = new Int32Array(45).fill(-1);
  const cooccur = new Float64Array(45 * 45);
  const transition = new Float64Array(45 * 45);
  const ewmaGamma = 0.97;
  const dirichletAlpha0 = 20.0;

  // Rolling historical bitmasks for >=5 overlap rejection
  const histLo = new Int32Array(totalAvailable);
  const histHi = new Int32Array(totalAvailable);
  let histLen = 0;
  let maxSeenTrainRound = 0;

  const ingestDraw = (idx: number, d: DrawRecord): void => {
    const idxs = d.numbers.map((x) => x - 1);
    for (let i = 0; i < 45; i++) ewma[i] *= ewmaGamma;
    for (const i of idxs) {
      counts[i] += 1.0;
      ewma[i] += 1.0;
      lastSeen[i] = idx;
      const rowOff = i * 45;
      for (const j of idxs) {
        if (i !== j) cooccur[rowOff + j] += 1.0;
      }
    }
    if (idx > 0) {
      const prevIdxs = sortedDraws[idx - 1].numbers.map((x) => x - 1);
      for (const pi of prevIdxs) {
        const rowOff = pi * 45;
        for (const ci of idxs) {
          transition[rowOff + ci] += 1.0;
        }
      }
    }
    const nums = d.numbers;
    const [mLo, mHi] = encodeComboBitmask(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]);
    histLo[histLen] = mLo;
    histHi[histLen] = mHi;
    histLen++;
    maxSeenTrainRound = d.round_no;
  };

  // Warm-up: strictly ingest initial training draws 0 .. startIdx - 1
  for (let i = 0; i < startIdx; i++) {
    ingestDraw(i, sortedDraws[i]);
  }

  let popModel = new PopularityModel().fit(sortedDraws.slice(0, startIdx));
  const refitInterval = 25;
  const rng = createRng(seed);

  interface Acc {
    matches_3: number;
    matches_4: number;
    matches_5: number;
    matches_5_bonus: number;
    matches_6: number;
    total_matches_sum: number;
    total_games: number;
    total_cost_krw: number;
    total_payout_krw: number;
    alpha_sum: number;
    ev_gross_sum: number;
    rank1_net_sum: number;
  }

  const statsAcc = {} as Record<ModelKey, Acc>;
  for (const key of ALL_MODEL_KEYS) {
    statsAcc[key] = {
      matches_3: 0,
      matches_4: 0,
      matches_5: 0,
      matches_5_bonus: 0,
      matches_6: 0,
      total_matches_sum: 0,
      total_games: 0,
      total_cost_krw: 0,
      total_payout_krw: 0,
      alpha_sum: 0,
      ev_gross_sum: 0,
      rank1_net_sum: 0,
    };
  }

  let leakageOk = true;
  let evaluatedCount = 0;
  const firstEvalRound = sortedDraws[startIdx].round_no;
  const lastEvalRound = sortedDraws[totalAvailable - 1].round_no;

  const uniformVec = new Float64Array(45).fill(1.0);
  const bayesRaw = new Float64Array(45);
  const ewmaRaw = new Float64Array(45);
  const coldRaw = new Float64Array(45);
  const coocS = new Float64Array(45);
  const transS = new Float64Array(45);
  const markovRaw = new Float64Array(45);
  const actualMask = new Uint8Array(46);

  for (let t = startIdx; t < totalAvailable; t++) {
    const targetDraw = sortedDraws[t];
    const targetRound = targetDraw.round_no;

    // Strict future-leakage invariant check
    if (maxSeenTrainRound >= targetRound) {
      leakageOk = false;
    }
    if (auditCallback) {
      auditCallback(targetRound, maxSeenTrainRound);
    }

    if (t - startIdx > 0 && (t - startIdx) % refitInterval === 0) {
      popModel = new PopularityModel().fit(sortedDraws.slice(0, t));
    } else {
      popModel.setRecentDraws(sortedDraws.slice(Math.max(0, t - 5), t));
    }

    // Compute strictly past factor vectors at step t
    let ewmaMean = 0;
    for (let i = 0; i < 45; i++) ewmaMean += ewma[i];
    ewmaMean = Math.max(1e-6, ewmaMean / 45.0);

    for (let i = 0; i < 45; i++) {
      bayesRaw[i] = counts[i] + dirichletAlpha0;
      ewmaRaw[i] = ewma[i] + 0.35 * ewmaMean;
      const gap = lastSeen[i] >= 0 ? t - 1 - lastSeen[i] : t;
      coldRaw[i] = 1.0 + Math.log1p(gap);
    }

    const prevIdxs = sortedDraws[t - 1].numbers.map((x) => x - 1);
    coocS.fill(0);
    transS.fill(0);
    for (const li of prevIdxs) {
      const denom = counts[li] + 10.0;
      const rowOff = li * 45;
      for (let j = 0; j < 45; j++) {
        coocS[j] += (cooccur[rowOff + j] + 1.0) / denom;
        transS[j] += (transition[rowOff + j] + 1.0) / denom;
      }
    }
    for (let j = 0; j < 45; j++) {
      markovRaw[j] = 0.5 * coocS[j] + 0.5 * transS[j];
    }

    const stepVectors: Record<ModelKey, Float64Array> = {
      uniform_baseline: uniformVec,
      bayesian_dirichlet: normalizeMeanOne(bayesRaw),
      ewma_hot: normalizeMeanOne(ewmaRaw),
      cold_reversion: normalizeMeanOne(coldRaw),
      cooccurrence_markov: normalizeMeanOne(markovRaw),
      ev_anti_popularity: normalizeMeanOne(popModel.ballEvScores()),
    };

    actualMask.fill(0);
    for (const n of targetDraw.numbers) actualMask[n] = 1;
    const bonus = targetDraw.bonus;
    const sales = targetDraw.total_sales || DEFAULT_WEEKLY_SALES_KRW;
    const autoShare = popModel.empiricalAutoShare || DEFAULT_AUTO_SHARE;

    for (const key of ALL_MODEL_KEYS) {
      let chosenFlat: Int32Array;
      let chosenMults: Float64Array;

      if (key === 'ev_anti_popularity') {
        const nCand = Math.max(evCandidatesPerRound, gamesPerRound * 20);
        const cands = sampleWeightedCandidatesFlat(stepVectors.ev_anti_popularity, nCand, rng);
        const keepIndices: number[] = [];
        for (let i = 0; i < nCand; i++) {
          const off = i * 6;
          if (
            !has5PlusHistoricalOverlap(
              cands[off],
              cands[off + 1],
              cands[off + 2],
              cands[off + 3],
              cands[off + 4],
              cands[off + 5],
              histLo,
              histHi,
              histLen,
            )
          ) {
            keepIndices.push(i);
          }
        }
        const activeCount = keepIndices.length >= gamesPerRound ? keepIndices.length : nCand;
        const activeFlat =
          keepIndices.length >= gamesPerRound
            ? (() => {
                const f = new Int32Array(activeCount * 6);
                for (let i = 0; i < activeCount; i++) {
                  const s = keepIndices[i] * 6;
                  const d = i * 6;
                  for (let k = 0; k < 6; k++) f[d + k] = cands[s + k];
                }
                return f;
              })()
            : cands;

        const mults = popModel.scoreBatchFlat(activeFlat, activeCount);
        const order = Array.from({ length: activeCount }, (_, i) => i);
        order.sort((a, b) => mults[a] - mults[b]);

        chosenFlat = new Int32Array(gamesPerRound * 6);
        chosenMults = new Float64Array(gamesPerRound);
        for (let g = 0; g < gamesPerRound; g++) {
          const src = order[g] * 6;
          const dst = g * 6;
          for (let k = 0; k < 6; k++) chosenFlat[dst + k] = activeFlat[src + k];
          chosenMults[g] = mults[order[g]];
        }
      } else {
        chosenFlat = sampleWeightedCandidatesFlat(stepVectors[key], gamesPerRound, rng);
        chosenMults = popModel.scoreBatchFlat(chosenFlat, gamesPerRound);
      }

      const acc = statsAcc[key];
      for (let g = 0; g < gamesPerRound; g++) {
        const off = g * 6;
        const { matches, payout, rank } = scorePrizeKrw(
          chosenFlat[off],
          chosenFlat[off + 1],
          chosenFlat[off + 2],
          chosenFlat[off + 3],
          chosenFlat[off + 4],
          chosenFlat[off + 5],
          actualMask,
          bonus,
          targetDraw,
        );
        acc.total_matches_sum += matches;
        acc.total_games += 1;
        acc.total_cost_krw += TICKET_PRICE_KRW;
        acc.total_payout_krw += payout;
        if (rank === 'rank5') acc.matches_3 += 1;
        else if (rank === 'rank4') acc.matches_4 += 1;
        else if (rank === 'rank3') acc.matches_5 += 1;
        else if (rank === 'rank2') acc.matches_5_bonus += 1;
        else if (rank === 'rank1') acc.matches_6 += 1;

        const evRes = calcCombinationEv(chosenMults[g], sales, autoShare);
        acc.alpha_sum += evRes.alpha;
        acc.ev_gross_sum += evRes.ev_gross_per_1000;
        acc.rank1_net_sum += evRes.expected_rank1_net_krw;
      }
    }

    evaluatedCount += 1;

    // Strictly POST-EVALUATION state update with targetDraw
    ingestDraw(t, targetDraw);
  }

  const strategiesOutput: BacktestStrategyRow[] = ALL_MODEL_KEYS.map((key) => {
    const acc = statsAcc[key];
    const nG = Math.max(1, acc.total_games);
    const roiPct = acc.total_cost_krw > 0 ? (100.0 * acc.total_payout_krw) / acc.total_cost_krw : 0;
    const meta = MODEL_CATALOG[key];
    return {
      key,
      name: meta.name,
      short_name: meta.short_name,
      grade: meta.grade,
      total_games: acc.total_games,
      matches_3: acc.matches_3,
      matches_4: acc.matches_4,
      matches_5: acc.matches_5,
      matches_5_bonus: acc.matches_5_bonus,
      matches_6: acc.matches_6,
      avg_matches: roundTo(acc.total_matches_sum / nG, 4),
      avg_matches_diff_from_theory: roundTo(
        acc.total_matches_sum / nG - EXPECTED_MATCHES_PER_GAME,
        4,
      ),
      total_cost_krw: acc.total_cost_krw,
      total_payout_krw: acc.total_payout_krw,
      roi_pct: roundTo(roiPct, 2),
      avg_alpha: roundTo(acc.alpha_sum / nG, 4),
      avg_ev_gross_per_1000: roundTo(acc.ev_gross_sum / nG, 2),
      avg_expected_rank1_net_krw: Math.round(acc.rank1_net_sum / nG),
    };
  });

  return {
    evaluated_rounds: evaluatedCount,
    initial_train_rounds: startIdx,
    start_round_requested: startRound,
    first_evaluated_round: firstEvalRound,
    last_evaluated_round: lastEvalRound,
    games_per_round: gamesPerRound,
    theoretical_avg_matches: EXPECTED_MATCHES_PER_GAME,
    leakage_check_passed: leakageOk,
    strategies: strategiesOutput,
  };
}

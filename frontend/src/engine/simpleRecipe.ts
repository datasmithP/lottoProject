/**
 * Simple 1-Combination Recipe Engine for everyday mobile use.
 * Mirrors generate_simple_recipe_pick() in backend/app/analytics/recommender.py.
 */

import type { DrawRecord, SimplePickResponse, SimpleRecipeOptions } from '../types';
import { PopularityModel } from './popularity';
import {
  buildHistoricalBitmasks,
  has5PlusHistoricalOverlap,
  normalizeMeanOne,
} from './recommender';
import { createRng, cryptoRandomSeed, roundTo } from './rng';
import { analyzeCombinationStructure, findBestHistoricalMatch } from './stats';
import { calcCombinationEv } from './taxEv';

export const DEFAULT_SIMPLE_RECIPE_OPTIONS: SimpleRecipeOptions = {
  exclude_past_overlap: true,
  exclude_recent_repeat: true,
  avoid_crowded_patterns: true,
  balanced_structure: true,
};

/**
 * Identify numbers that appeared in consecutive draws (draws[-2] & draws[-1])
 * and numbers that appeared >= 2 times across the latest 3 draws.
 */
export function computeRecentRepeatNumbers(draws: readonly DrawRecord[]): {
  consecutiveStreak: number[];
  recent3Repeats: number[];
} {
  if (draws.length < 2) {
    return { consecutiveStreak: [], recent3Repeats: [] };
  }
  const lastSet = new Set(draws[draws.length - 1].numbers);
  const prevSet = new Set(draws[draws.length - 2].numbers);
  const consecutiveStreak: number[] = [];
  for (const n of lastSet) {
    if (prevSet.has(n)) consecutiveStreak.push(n);
  }
  consecutiveStreak.sort((a, b) => a - b);

  const counts = new Map<number, number>();
  for (const d of draws.slice(-3)) {
    for (const n of d.numbers) {
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  const recent3Repeats: number[] = [];
  for (const [n, cnt] of counts.entries()) {
    if (cnt >= 2) recent3Repeats.push(n);
  }
  recent3Repeats.sort((a, b) => a - b);

  return { consecutiveStreak, recent3Repeats };
}

export function generateSimpleRecipePick(
  draws: readonly DrawRecord[],
  options: Partial<SimpleRecipeOptions> = {},
  extra: {
    nCandidates?: number;
    seed?: number | null;
    popularityModel?: PopularityModel | null;
  } = {},
): SimplePickResponse {
  const opts: SimpleRecipeOptions = {
    exclude_past_overlap: options.exclude_past_overlap ?? true,
    exclude_recent_repeat: options.exclude_recent_repeat ?? true,
    avoid_crowded_patterns: options.avoid_crowded_patterns ?? true,
    balanced_structure: options.balanced_structure ?? true,
  };
  const nCandidates = extra.nCandidates ?? 5_000;

  const popModel = extra.popularityModel ?? new PopularityModel().fit(draws);
  const sales = popModel.empiricalWeeklySales;
  const autoS = popModel.empiricalAutoShare;

  const { consecutiveStreak, recent3Repeats } = computeRecentRepeatNumbers(draws);
  let excludedNumbers = opts.exclude_recent_repeat ? [...recent3Repeats] : [];
  if (excludedNumbers.length > 35) {
    excludedNumbers = [...consecutiveStreak];
  }
  const excludedSet = new Set(excludedNumbers);

  const allowedBalls: number[] = [];
  for (let n = 1; n <= 45; n++) {
    if (!excludedSet.has(n)) allowedBalls.push(n);
  }

  const nAllowed = allowedBalls.length;
  const invWeights = new Float64Array(nAllowed);
  if (opts.avoid_crowded_patterns) {
    const evScores = normalizeMeanOne(popModel.ballEvScores());
    for (let i = 0; i < nAllowed; i++) {
      const w = evScores[allowedBalls[i] - 1];
      invWeights[i] = 1.0 / (w > 1e-6 ? w : 1e-6);
    }
  } else {
    invWeights.fill(1.0);
  }

  const rng = createRng(extra.seed ?? cryptoRandomSeed());
  const { lo: histLo, hi: histHi } = buildHistoricalBitmasks(draws);
  const histLen = draws.length;

  // Sample unique 6-number candidates strictly from allowedBalls via Efraimidis-Spirakis
  const topKeys = new Float64Array(6);
  const topNums = new Int32Array(6);
  const seenKeys = new Set<string>();
  const uniqFlat = new Int32Array(nCandidates * 6);
  let uniqCount = 0;

  const passedFlat = new Int32Array(nCandidates * 6);
  let passedCount = 0;

  for (let c = 0; c < nCandidates; c++) {
    topKeys.fill(-Infinity);
    let minVal = -Infinity;
    let minPos = 0;

    for (let i = 0; i < nAllowed; i++) {
      const key = Math.log(rng.next()) * invWeights[i];
      if (key > minVal) {
        topKeys[minPos] = key;
        topNums[minPos] = allowedBalls[i];
        minVal = topKeys[0];
        minPos = 0;
        for (let s = 1; s < 6; s++) {
          if (topKeys[s] < minVal) {
            minVal = topKeys[s];
            minPos = s;
          }
        }
      }
    }

    // Insertion sort 6 numbers ascending
    for (let i = 1; i < 6; i++) {
      const v = topNums[i];
      let j = i - 1;
      while (j >= 0 && topNums[j] > v) {
        topNums[j + 1] = topNums[j];
        j--;
      }
      topNums[j + 1] = v;
    }

    const c0 = topNums[0];
    const c1 = topNums[1];
    const c2 = topNums[2];
    const c3 = topNums[3];
    const c4 = topNums[4];
    const c5 = topNums[5];

    const keyStr = `${c0},${c1},${c2},${c3},${c4},${c5}`;
    if (seenKeys.has(keyStr)) continue;
    seenKeys.add(keyStr);

    const uOff = uniqCount * 6;
    uniqFlat[uOff] = c0;
    uniqFlat[uOff + 1] = c1;
    uniqFlat[uOff + 2] = c2;
    uniqFlat[uOff + 3] = c3;
    uniqFlat[uOff + 4] = c4;
    uniqFlat[uOff + 5] = c5;
    uniqCount++;

    if (
      opts.exclude_past_overlap &&
      histLen > 0 &&
      has5PlusHistoricalOverlap(c0, c1, c2, c3, c4, c5, histLo, histHi, histLen)
    ) {
      continue;
    }

    if (opts.balanced_structure) {
      const sum = c0 + c1 + c2 + c3 + c4 + c5;
      if (sum < 100 || sum > 175) continue;
      const odd =
        (c0 & 1) + (c1 & 1) + (c2 & 1) + (c3 & 1) + (c4 & 1) + (c5 & 1);
      if (odd < 2 || odd > 4) continue;
    }

    const pOff = passedCount * 6;
    passedFlat[pOff] = c0;
    passedFlat[pOff + 1] = c1;
    passedFlat[pOff + 2] = c2;
    passedFlat[pOff + 3] = c3;
    passedFlat[pOff + 4] = c4;
    passedFlat[pOff + 5] = c5;
    passedCount++;
  }

  const activeFlat = passedCount > 0 ? passedFlat : uniqFlat;
  const activeCount = passedCount > 0 ? passedCount : uniqCount;

  let chosenIdx: number;
  if (opts.avoid_crowded_patterns) {
    const mults = popModel.scoreBatchFlat(activeFlat, activeCount);
    const order = Array.from({ length: activeCount }, (_, i) => i);
    order.sort((a, b) => mults[a] - mults[b]);
    const eliteSize = Math.min(order.length, Math.max(10, Math.min(25, Math.max(1, Math.floor(order.length / 20)))));
    chosenIdx = order[rng.nextUint32() % eliteSize];
  } else {
    chosenIdx = rng.nextUint32() % activeCount;
  }

  const off = chosenIdx * 6;
  const chosenCombo = [
    activeFlat[off],
    activeFlat[off + 1],
    activeFlat[off + 2],
    activeFlat[off + 3],
    activeFlat[off + 4],
    activeFlat[off + 5],
  ];

  const prevNumbers = draws.length > 0 ? draws[draws.length - 1].numbers : null;
  const popInfo = popModel.scoreCombination(chosenCombo);
  const evInfo = calcCombinationEv(popInfo.manual_mult, sales, autoS);
  const structure = analyzeCombinationStructure(chosenCombo, prevNumbers);
  const histMatch = findBestHistoricalMatch(chosenCombo, draws);

  const crowdedRef = calcCombinationEv(12.0, sales, autoS);
  const crowdedNet = Math.max(1, crowdedRef.expected_rank1_net_krw);
  const defenseMultiple = roundTo(evInfo.expected_rank1_net_krw / crowdedNet, 1);

  const highlights: string[] = [
    `32~45 고번호 ${structure.high_above_31_count}개`,
    `홀짝 ${structure.odd_even_label}`,
    `역대 1등 최대 일치 ${histMatch.max_match_count}개`,
  ];
  if (excludedNumbers.length > 0) {
    highlights.push(`최근 반복번호 ${excludedNumbers.length}개 제외`);
  }

  return {
    game: {
      game_index: 1,
      numbers: chosenCombo,
      structure,
      popularity: popInfo,
      ev: evInfo,
      best_historical_match: histMatch,
    },
    options: opts,
    excluded_numbers: excludedNumbers,
    consecutive_streak_numbers: consecutiveStreak,
    recent3_repeat_numbers: recent3Repeats,
    total_draws_checked: draws.length,
    latest_round: draws.length > 0 ? draws[draws.length - 1].round_no : null,
    candidate_pool_size: uniqCount,
    passed_filter_count: passedCount,
    plain_summary: {
      estimated_net_rank1_krw: evInfo.expected_rank1_net_krw,
      crowded_reference_net_krw: crowdedNet,
      defense_multiple: defenseMultiple,
      ev_gross_per_1000: evInfo.ev_gross_per_1000,
      ev_vs_uniform_pct: evInfo.ev_vs_uniform_pct,
      popularity_label: popInfo.popularity_tier,
      highlights,
    },
  };
}

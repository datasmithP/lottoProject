/**
 * Six-model statistical & game-theory weight engine + Monte Carlo rejection-sampling recommender.
 * Faithful 1:1 TypeScript port of backend/app/analytics/recommender.py.
 */

import type {
  CompareResponse,
  DrawRecord,
  FactorWeights,
  ModelMeta,
  RecommendedGame,
  StrategyResult,
} from '../types';
import { PopularityModel } from './popularity';
import { createRng, cryptoRandomSeed, type Rng, roundTo } from './rng';
import { analyzeCombinationStructure, findBestHistoricalMatch } from './stats';
import { calcCombinationEv } from './taxEv';

export const FACTOR_KEYS = [
  'bayesian_dirichlet',
  'ewma_hot',
  'cold_reversion',
  'cooccurrence_markov',
  'ev_anti_popularity',
] as const;

export type FactorKey = (typeof FACTOR_KEYS)[number];
export type ModelKey = 'uniform_baseline' | FactorKey;

export const ALL_MODEL_KEYS: readonly ModelKey[] = ['uniform_baseline', ...FACTOR_KEYS];

export const MODEL_CATALOG: Record<ModelKey, ModelMeta> = {
  uniform_baseline: {
    key: 'uniform_baseline',
    name: '균등 무작위 기준선',
    short_name: '균등 기준선',
    grade: '기준선 (Benchmark)',
    description: '1~45 모든 번호에 동일 가중치(1/45)를 부여하는 순수 대조군입니다.',
    weights: {
      bayesian_dirichlet: 0,
      ewma_hot: 0,
      cold_reversion: 0,
      cooccurrence_markov: 0,
      ev_anti_popularity: 0,
    },
  },
  bayesian_dirichlet: {
    key: 'bayesian_dirichlet',
    name: '베이지안 디리클레 평활화',
    short_name: '베이지안 평활',
    grade: '탐색용 (안정적 통계 요약)',
    description: '누적 빈도에 강한 사전가중치(α0=20)를 더해 표본 과적합을 억제합니다.',
    weights: {
      bayesian_dirichlet: 1,
      ewma_hot: 0,
      cold_reversion: 0,
      cooccurrence_markov: 0,
      ev_anti_popularity: 0,
    },
  },
  ewma_hot: {
    key: 'ewma_hot',
    name: '최근 추세 지수가중 (EWMA)',
    short_name: '최근 추세',
    grade: '탐색용 (단기 편향 비교)',
    description: '최근 회차일수록 감쇠 가중치(γ=0.97)를 높게 부여해 단기 출현 추세를 반영합니다.',
    weights: {
      bayesian_dirichlet: 0,
      ewma_hot: 1,
      cold_reversion: 0,
      cooccurrence_markov: 0,
      ev_anti_popularity: 0,
    },
  },
  cold_reversion: {
    key: 'cold_reversion',
    name: '미출현 회귀 (콜드)',
    short_name: '미출현 회귀',
    grade: '탐색용 (가설 검증용)',
    description: '마지막 출현 이후 경과 회차(Gap)가 긴 번호에 높은 가중치를 부여합니다.',
    weights: {
      bayesian_dirichlet: 0,
      ewma_hot: 0,
      cold_reversion: 1,
      cooccurrence_markov: 0,
      ev_anti_popularity: 0,
    },
  },
  cooccurrence_markov: {
    key: 'cooccurrence_markov',
    name: '동시출현·이월 마르코프',
    short_name: '동시출현·이월',
    grade: '탐색용 (패턴 분석용)',
    description: '직전 회차 6개 번호와의 과거 조건부 동시출현 및 전이 행렬 점수를 반영합니다.',
    weights: {
      bayesian_dirichlet: 0,
      ewma_hot: 0,
      cold_reversion: 0,
      cooccurrence_markov: 1,
      ev_anti_popularity: 0,
    },
  },
  ev_anti_popularity: {
    key: 'ev_anti_popularity',
    name: '게임이론 비인기 EV 최적화',
    short_name: 'EV 최적화',
    grade: '핵심 추천 (과학적 최적 전략)',
    description:
      '당첨 확률은 동일하나 수동 편향(생일·용지 규칙·저AC·과거 모방)을 회피해 기대 실수령액(EV)을 극대화합니다.',
    weights: {
      bayesian_dirichlet: 0,
      ewma_hot: 0,
      cold_reversion: 0,
      cooccurrence_markov: 0,
      ev_anti_popularity: 1,
    },
  },
};

export function normalizeMeanOne(vec: Float64Array): Float64Array {
  const out = new Float64Array(45);
  let sum = 0.0;
  for (let i = 0; i < 45; i++) {
    const v = vec[i] > 1e-9 ? vec[i] : 1e-9;
    out[i] = v;
    sum += v;
  }
  const mean = sum / 45.0;
  if (mean > 0) {
    for (let i = 0; i < 45; i++) out[i] /= mean;
  } else {
    out.fill(1.0);
  }
  return out;
}

export function computeFactorVectors(
  draws: readonly DrawRecord[],
  popularityModel?: PopularityModel | null,
  dirichletAlpha0 = 20.0,
  ewmaGamma = 0.97,
): Record<ModelKey, Float64Array> {
  const nDraws = draws.length;
  const uniform = new Float64Array(45).fill(1.0);

  const popModel = popularityModel ?? new PopularityModel().fit(draws);
  const evVec = normalizeMeanOne(popModel.ballEvScores());

  if (nDraws === 0) {
    return {
      uniform_baseline: uniform,
      bayesian_dirichlet: new Float64Array(uniform),
      ewma_hot: new Float64Array(uniform),
      cold_reversion: new Float64Array(uniform),
      cooccurrence_markov: new Float64Array(uniform),
      ev_anti_popularity: evVec,
    };
  }

  const counts = new Float64Array(45);
  const ewma = new Float64Array(45);
  const lastSeen = new Int32Array(45).fill(-1);
  const cooccur = new Float64Array(45 * 45);
  const transition = new Float64Array(45 * 45);

  let prevIndices: number[] | null = null;
  for (let idx = 0; idx < nDraws; idx++) {
    const idxs = draws[idx].numbers.map((x) => x - 1);
    const decayWeight = ewmaGamma ** (nDraws - 1 - idx);
    for (const i of idxs) {
      counts[i] += 1.0;
      ewma[i] += decayWeight;
      lastSeen[i] = idx;
      const rowOff = i * 45;
      for (const j of idxs) {
        if (i !== j) cooccur[rowOff + j] += 1.0;
      }
    }
    if (prevIndices !== null) {
      for (const pi of prevIndices) {
        const rowOff = pi * 45;
        for (const ci of idxs) {
          transition[rowOff + ci] += 1.0;
        }
      }
    }
    prevIndices = idxs;
  }

  // 2. Bayesian Dirichlet smoothing
  const bayesRaw = new Float64Array(45);
  for (let i = 0; i < 45; i++) bayesRaw[i] = counts[i] + dirichletAlpha0;
  const bayesianVec = normalizeMeanOne(bayesRaw);

  // 3. EWMA Hot
  let ewmaMean = 0;
  for (let i = 0; i < 45; i++) ewmaMean += ewma[i];
  ewmaMean /= 45.0;
  const ewmaRaw = new Float64Array(45);
  for (let i = 0; i < 45; i++) ewmaRaw[i] = ewma[i] + 0.35 * ewmaMean;
  const ewmaVec = normalizeMeanOne(ewmaRaw);

  // 4. Cold Reversion
  const coldRaw = new Float64Array(45);
  for (let i = 0; i < 45; i++) {
    const gap = lastSeen[i] >= 0 ? nDraws - 1 - lastSeen[i] : nDraws;
    coldRaw[i] = 1.0 + Math.log1p(gap);
  }
  const coldVec = normalizeMeanOne(coldRaw);

  // 5. Co-occurrence & Next-Round Markov
  const latestIdxs = draws[nDraws - 1].numbers.map((x) => x - 1);
  const coocScore = new Float64Array(45);
  const transScore = new Float64Array(45);
  for (const li of latestIdxs) {
    const denomC = counts[li] + 10.0;
    const rowOff = li * 45;
    for (let j = 0; j < 45; j++) {
      coocScore[j] += (cooccur[rowOff + j] + 1.0) / denomC;
      transScore[j] += (transition[rowOff + j] + 1.0) / denomC;
    }
  }
  const markovRaw = new Float64Array(45);
  for (let j = 0; j < 45; j++) {
    markovRaw[j] = 0.5 * coocScore[j] + 0.5 * transScore[j];
  }
  const markovVec = normalizeMeanOne(markovRaw);

  return {
    uniform_baseline: uniform,
    bayesian_dirichlet: bayesianVec,
    ewma_hot: ewmaVec,
    cold_reversion: coldVec,
    cooccurrence_markov: markovVec,
    ev_anti_popularity: evVec,
  };
}

export function resolveWeights(
  preset?: string | null,
  customWeights?: Partial<FactorWeights> | null,
): { key: string; weights: FactorWeights } {
  if (customWeights) {
    const cleaned: FactorWeights = {
      bayesian_dirichlet: Math.max(0, Number(customWeights.bayesian_dirichlet ?? 0)),
      ewma_hot: Math.max(0, Number(customWeights.ewma_hot ?? 0)),
      cold_reversion: Math.max(0, Number(customWeights.cold_reversion ?? 0)),
      cooccurrence_markov: Math.max(0, Number(customWeights.cooccurrence_markov ?? 0)),
      ev_anti_popularity: Math.max(0, Number(customWeights.ev_anti_popularity ?? 0)),
    };
    const total =
      cleaned.bayesian_dirichlet +
      cleaned.ewma_hot +
      cleaned.cold_reversion +
      cleaned.cooccurrence_markov +
      cleaned.ev_anti_popularity;
    if (total <= 1e-9) {
      return {
        key: 'uniform_baseline',
        weights: {
          bayesian_dirichlet: 0,
          ewma_hot: 0,
          cold_reversion: 0,
          cooccurrence_markov: 0,
          ev_anti_popularity: 0,
        },
      };
    }
    const normalized: FactorWeights = {
      bayesian_dirichlet: cleaned.bayesian_dirichlet / total,
      ewma_hot: cleaned.ewma_hot / total,
      cold_reversion: cleaned.cold_reversion / total,
      cooccurrence_markov: cleaned.cooccurrence_markov / total,
      ev_anti_popularity: cleaned.ev_anti_popularity / total,
    };
    for (const k of FACTOR_KEYS) {
      if (normalized[k] >= 0.999) {
        return { key: k, weights: normalized };
      }
    }
    return { key: 'custom', weights: normalized };
  }

  const key: ModelKey =
    preset && preset in MODEL_CATALOG ? (preset as ModelKey) : 'ev_anti_popularity';
  return { key, weights: { ...MODEL_CATALOG[key].weights } };
}

export function blendBallScores(
  factorVectors: Record<ModelKey, Float64Array>,
  weights: FactorWeights,
): Float64Array {
  let totalW = 0;
  for (const k of FACTOR_KEYS) {
    totalW += Math.max(0, weights[k]);
  }
  if (totalW <= 1e-9) {
    return new Float64Array(45).fill(1.0);
  }
  const blended = new Float64Array(45);
  for (const k of FACTOR_KEYS) {
    const w = Math.max(0, weights[k]) / totalW;
    if (w > 0) {
      const vec = factorVectors[k];
      for (let i = 0; i < 45; i++) blended[i] += w * vec[i];
    }
  }
  return normalizeMeanOne(blended);
}

/**
 * Fast Efraimidis-Spirakis weighted sampling without replacement of 6 numbers from 1..45.
 * Returns a contiguous Int32Array of length nCandidates * 6 with each 6-tuple sorted ascending.
 */
export function sampleWeightedCandidatesFlat(
  ballWeights: Float64Array,
  nCandidates: number,
  rng: Rng,
): Int32Array {
  const out = new Int32Array(nCandidates * 6);
  const invW = new Float64Array(45);
  for (let i = 0; i < 45; i++) {
    invW[i] = 1.0 / (ballWeights[i] > 1e-6 ? ballWeights[i] : 1e-6);
  }

  // Track top-6 largest keys in O(45) without sorting all 45 items
  const topKeys = new Float64Array(6);
  const topNums = new Int32Array(6);

  for (let c = 0; c < nCandidates; c++) {
    topKeys.fill(-Infinity);
    let minVal = -Infinity;
    let minPos = 0;

    for (let i = 0; i < 45; i++) {
      const key = Math.log(rng.next()) * invW[i];
      if (key > minVal) {
        topKeys[minPos] = key;
        topNums[minPos] = i + 1;
        // Find new minimum among the 6 tracked slots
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

    const off = c * 6;
    out[off] = topNums[0];
    out[off + 1] = topNums[1];
    out[off + 2] = topNums[2];
    out[off + 3] = topNums[3];
    out[off + 4] = topNums[4];
    out[off + 5] = topNums[5];
  }

  return out;
}

/** Encode 6 numbers (1..45) as two 32-bit bitmasks (lo: 1..23, hi: 24..45). */
export function encodeComboBitmask(
  n0: number,
  n1: number,
  n2: number,
  n3: number,
  n4: number,
  n5: number,
): [number, number] {
  let lo = 0;
  let hi = 0;
  const nums = [n0, n1, n2, n3, n4, n5];
  for (let i = 0; i < 6; i++) {
    const n = nums[i];
    if (n <= 23) lo |= 1 << (n - 1);
    else hi |= 1 << (n - 24);
  }
  return [lo, hi];
}

export function popcount32(v: number): number {
  let x = v - ((v >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function buildHistoricalBitmasks(draws: readonly DrawRecord[]): {
  lo: Int32Array;
  hi: Int32Array;
} {
  const n = draws.length;
  const lo = new Int32Array(n);
  const hi = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const nums = draws[i].numbers;
    const [mLo, mHi] = encodeComboBitmask(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]);
    lo[i] = mLo;
    hi[i] = mHi;
  }
  return { lo, hi };
}

export function has5PlusHistoricalOverlap(
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  c4: number,
  c5: number,
  histLo: Int32Array,
  histHi: Int32Array,
  histLen: number,
): boolean {
  if (histLen === 0) return false;
  const [mLo, mHi] = encodeComboBitmask(c0, c1, c2, c3, c4, c5);
  for (let i = 0; i < histLen; i++) {
    const ov = popcount32(mLo & histLo[i]) + popcount32(mHi & histHi[i]);
    if (ov >= 5) return true;
  }
  return false;
}

function quantile(arr: Float64Array, q: number): number {
  if (arr.length === 0) return 0;
  const sorted = Float64Array.from(arr).sort();
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (base + 1 < sorted.length) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export interface GenerateRecommendationsOptions {
  preset?: string | null;
  customWeights?: Partial<FactorWeights> | null;
  nGames?: number;
  nCandidates?: number;
  applyStructuralFilter?: boolean;
  seed?: number | null;
  popularityModel?: PopularityModel | null;
  weeklySalesKrw?: number | null;
  autoShare?: number | null;
}

export function generateRecommendations(
  draws: readonly DrawRecord[],
  options: GenerateRecommendationsOptions = {},
): StrategyResult {
  const nGames = options.nGames ?? 5;
  const nCandidates = options.nCandidates ?? 10_000;
  const applyStructuralFilter = options.applyStructuralFilter ?? false;

  const { key: resolvedKey, weights: normWeights } = resolveWeights(
    options.preset,
    options.customWeights,
  );
  const popModel = options.popularityModel ?? new PopularityModel().fit(draws);
  const factorVectors = computeFactorVectors(draws, popModel);
  const combinedScores = blendBallScores(factorVectors, normWeights);

  const sales = options.weeklySalesKrw ?? popModel.empiricalWeeklySales;
  const autoS = options.autoShare ?? popModel.empiricalAutoShare;
  const evWeight = normWeights.ev_anti_popularity;

  const rng = createRng(options.seed ?? cryptoRandomSeed());
  const { lo: histLo, hi: histHi } = buildHistoricalBitmasks(draws);
  const histLen = draws.length;

  const selectedCombos: number[][] = [];

  if (resolvedKey === 'uniform_baseline' && !applyStructuralFilter) {
    // Pure cryptographic-seeded uniform random draws without rejection bias
    const seen = new Set<string>();
    const pool = Array.from({ length: 45 }, (_, i) => i + 1);
    while (selectedCombos.length < nGames) {
      // Partial Fisher-Yates for 6 picks
      for (let i = 0; i < 6; i++) {
        const j = i + (rng.nextUint32() % (45 - i));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }
      const pick = pool.slice(0, 6).sort((a, b) => a - b);
      const k = pick.join(',');
      if (!seen.has(k)) {
        seen.add(k);
        selectedCombos.push(pick);
      }
    }
  } else if (evWeight > 0.0) {
    const candCount = Math.max(nCandidates, nGames * 100);
    const rawCandidates = sampleWeightedCandidatesFlat(combinedScores, candCount, rng);

    // Deduplicate & optionally filter 5+ historical overlap
    const seenKeys = new Set<string>();
    const uniqIndices: number[] = [];
    const validIndices: number[] = [];

    for (let i = 0; i < candCount; i++) {
      const off = i * 6;
      const c0 = rawCandidates[off];
      const c1 = rawCandidates[off + 1];
      const c2 = rawCandidates[off + 2];
      const c3 = rawCandidates[off + 3];
      const c4 = rawCandidates[off + 4];
      const c5 = rawCandidates[off + 5];
      const key = `${c0},${c1},${c2},${c3},${c4},${c5}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      uniqIndices.push(i);
      if (!has5PlusHistoricalOverlap(c0, c1, c2, c3, c4, c5, histLo, histHi, histLen)) {
        validIndices.push(i);
      }
    }

    let activeIndices = validIndices.length >= nGames ? validIndices : uniqIndices;

    if (applyStructuralFilter) {
      const filtered: number[] = [];
      for (const idx of activeIndices) {
        const off = idx * 6;
        const s =
          rawCandidates[off] +
          rawCandidates[off + 1] +
          rawCandidates[off + 2] +
          rawCandidates[off + 3] +
          rawCandidates[off + 4] +
          rawCandidates[off + 5];
        if (s >= 100 && s <= 175) filtered.push(idx);
      }
      if (filtered.length >= nGames * 5) {
        activeIndices = filtered;
      }
    }

    const validCount = activeIndices.length;
    const validFlat = new Int32Array(validCount * 6);
    for (let i = 0; i < validCount; i++) {
      const srcOff = activeIndices[i] * 6;
      const dstOff = i * 6;
      for (let k = 0; k < 6; k++) validFlat[dstOff + k] = rawCandidates[srcOff + k];
    }

    const popMults = popModel.scoreBatchFlat(validFlat, validCount);

    const quantileCutoff = Math.max(0.05, 0.35 - 0.3 * evWeight);
    const threshold = quantile(popMults, quantileCutoff);
    let poolIndices: number[] = [];
    for (let i = 0; i < validCount; i++) {
      if (popMults[i] <= threshold) poolIndices.push(i);
    }
    if (poolIndices.length < nGames) {
      const allIdx = Array.from({ length: validCount }, (_, i) => i);
      allIdx.sort((a, b) => popMults[a] - popMults[b]);
      poolIndices = allIdx.slice(0, Math.max(nGames * 4, nGames));
    }

    const poolLen = poolIndices.length;
    const rankScores = new Float64Array(poolLen);
    for (let i = 0; i < poolLen; i++) {
      const vi = poolIndices[i];
      const off = vi * 6;
      const ballAffinity =
        (combinedScores[validFlat[off] - 1] +
          combinedScores[validFlat[off + 1] - 1] +
          combinedScores[validFlat[off + 2] - 1] +
          combinedScores[validFlat[off + 3] - 1] +
          combinedScores[validFlat[off + 4] - 1] +
          combinedScores[validFlat[off + 5] - 1]) /
        6.0;
      rankScores[i] =
        -Math.log(popMults[vi]) * (0.55 + 0.45 * evWeight) +
        Math.log(ballAffinity) * (1.0 - 0.5 * evWeight);
    }

    const order = Array.from({ length: poolLen }, (_, i) => i);
    order.sort((a, b) => rankScores[b] - rankScores[a]);

    const chosenSets: Set<number>[] = [];
    const scanLimit = Math.min(order.length, 250);
    for (let k = 0; k < scanLimit; k++) {
      const vi = poolIndices[order[k]];
      const off = vi * 6;
      const combo = [
        validFlat[off],
        validFlat[off + 1],
        validFlat[off + 2],
        validFlat[off + 3],
        validFlat[off + 4],
        validFlat[off + 5],
      ];
      let diverse = true;
      for (const prev of chosenSets) {
        let ov = 0;
        for (const num of combo) {
          if (prev.has(num)) ov++;
        }
        if (ov > 3) {
          diverse = false;
          break;
        }
      }
      if (diverse) {
        chosenSets.push(new Set(combo));
        selectedCombos.push(combo);
        if (selectedCombos.length >= nGames) break;
      }
    }

    if (selectedCombos.length < nGames) {
      const existingKeys = new Set(selectedCombos.map((c) => c.join(',')));
      for (const oi of order) {
        const vi = poolIndices[oi];
        const off = vi * 6;
        const combo = [
          validFlat[off],
          validFlat[off + 1],
          validFlat[off + 2],
          validFlat[off + 3],
          validFlat[off + 4],
          validFlat[off + 5],
        ];
        const key = combo.join(',');
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          selectedCombos.push(combo);
          if (selectedCombos.length >= nGames) break;
        }
      }
    }
  } else {
    const count = Math.max(400, nGames * 40);
    const candidates = sampleWeightedCandidatesFlat(combinedScores, count, rng);
    const seen = new Set<string>();
    for (let i = 0; i < count; i++) {
      const off = i * 6;
      const combo = [
        candidates[off],
        candidates[off + 1],
        candidates[off + 2],
        candidates[off + 3],
        candidates[off + 4],
        candidates[off + 5],
      ];
      const key = combo.join(',');
      if (seen.has(key)) continue;
      if (applyStructuralFilter) {
        const s = combo[0] + combo[1] + combo[2] + combo[3] + combo[4] + combo[5];
        if (s < 100 || s > 175) continue;
      }
      seen.add(key);
      selectedCombos.push(combo);
      if (selectedCombos.length >= nGames) break;
    }
  }

  const prevNumbers = draws.length > 0 ? draws[draws.length - 1].numbers : null;
  const gamesPayload: RecommendedGame[] = selectedCombos.map((combo, idx) => {
    const popInfo = popModel.scoreCombination(combo);
    const evInfo = calcCombinationEv(popInfo.manual_mult, sales, autoS);
    const structure = analyzeCombinationStructure(combo, prevNumbers);
    const histMatch = findBestHistoricalMatch(combo, draws);
    return {
      game_index: idx + 1,
      numbers: combo,
      structure,
      popularity: popInfo,
      ev: evInfo,
      best_historical_match: histMatch,
    };
  });

  const ballWeightsList = Array.from({ length: 45 }, (_, i) => ({
    number: i + 1,
    combined_score: roundTo(combinedScores[i], 4),
    baseline: 1.0,
    bayesian_dirichlet: roundTo(factorVectors.bayesian_dirichlet[i], 4),
    ewma_hot: roundTo(factorVectors.ewma_hot[i], 4),
    cold_reversion: roundTo(factorVectors.cold_reversion[i], 4),
    cooccurrence_markov: roundTo(factorVectors.cooccurrence_markov[i], 4),
    ev_anti_popularity: roundTo(factorVectors.ev_anti_popularity[i], 4),
  }));

  const meanOf = (fn: (g: RecommendedGame) => number): number =>
    gamesPayload.length > 0
      ? gamesPayload.reduce((acc, g) => acc + fn(g), 0) / gamesPayload.length
      : 0;

  const avgEvGross = roundTo(meanOf((g) => g.ev.ev_gross_per_1000), 2);
  const avgEvNet = roundTo(meanOf((g) => g.ev.ev_net_per_1000), 2);
  const avgAlpha = roundTo(meanOf((g) => g.ev.alpha), 4);
  const avgR1Net = Math.round(meanOf((g) => g.ev.expected_rank1_net_krw));
  const avgR1Gross = Math.round(meanOf((g) => g.ev.expected_rank1_gross_krw));

  const meta =
    resolvedKey in MODEL_CATALOG
      ? MODEL_CATALOG[resolvedKey as ModelKey]
      : {
          key: 'custom',
          name: '커스텀 가중치 조합',
          short_name: '커스텀',
          grade: '사용자 정의 블렌드',
          description: '사용자가 직접 설정한 5대 팩터 가중치 조합입니다.',
        };

  return {
    strategy_key: resolvedKey,
    strategy_name: meta.name,
    strategy_grade: meta.grade,
    strategy_description: meta.description,
    normalized_weights: {
      bayesian_dirichlet: roundTo(normWeights.bayesian_dirichlet, 4),
      ewma_hot: roundTo(normWeights.ewma_hot, 4),
      cold_reversion: roundTo(normWeights.cold_reversion, 4),
      cooccurrence_markov: roundTo(normWeights.cooccurrence_markov, 4),
      ev_anti_popularity: roundTo(normWeights.ev_anti_popularity, 4),
    },
    rejection_sampling_applied: evWeight > 0.0,
    candidate_pool_size: evWeight > 0.0 ? nCandidates : 0,
    summary: {
      theoretical_rank1_odds_label: '1 / 8,145,060',
      avg_alpha: avgAlpha,
      avg_ev_gross_per_1000: avgEvGross,
      avg_ev_net_per_1000: avgEvNet,
      avg_ev_vs_uniform_pct: roundTo((avgEvGross / 500.0 - 1.0) * 100.0, 2),
      avg_expected_rank1_gross_krw: avgR1Gross,
      avg_expected_rank1_net_krw: avgR1Net,
    },
    ball_weights: ballWeightsList,
    games: gamesPayload,
  };
}

export interface StrategyConfigInput {
  preset?: string | null;
  weights?: Partial<FactorWeights> | null;
  apply_structural_filter?: boolean;
}

export function compareStrategies(
  draws: readonly DrawRecord[],
  strategyA: StrategyConfigInput,
  strategyB: StrategyConfigInput,
  options: {
    nGames?: number;
    nCandidates?: number;
    seed?: number | null;
    popularityModel?: PopularityModel | null;
  } = {},
): CompareResponse {
  const popModel = options.popularityModel ?? new PopularityModel().fit(draws);
  const seedA = options.seed ?? cryptoRandomSeed();
  const seedB = options.seed !== undefined && options.seed !== null ? options.seed + 7919 : cryptoRandomSeed();
  const nGames = options.nGames ?? 5;
  const nCandidates = options.nCandidates ?? 10_000;

  const resA = generateRecommendations(draws, {
    preset: strategyA.preset,
    customWeights: strategyA.weights,
    nGames,
    nCandidates,
    applyStructuralFilter: Boolean(strategyA.apply_structural_filter),
    seed: seedA,
    popularityModel: popModel,
  });

  const resB = generateRecommendations(draws, {
    preset: strategyB.preset,
    customWeights: strategyB.weights,
    nGames,
    nCandidates,
    applyStructuralFilter: Boolean(strategyB.apply_structural_filter),
    seed: seedB,
    popularityModel: popModel,
  });

  const ballComparison = Array.from({ length: 45 }, (_, i) => ({
    number: i + 1,
    score_a: resA.ball_weights[i].combined_score,
    score_b: resB.ball_weights[i].combined_score,
    delta_b_minus_a: roundTo(
      resB.ball_weights[i].combined_score - resA.ball_weights[i].combined_score,
      4,
    ),
    baseline: 1.0,
  }));

  return {
    strategy_a: resA,
    strategy_b: resB,
    ball_comparison: ballComparison,
    comparison_delta: {
      ev_gross_diff_b_minus_a: roundTo(
        resB.summary.avg_ev_gross_per_1000 - resA.summary.avg_ev_gross_per_1000,
        2,
      ),
      rank1_net_diff_b_minus_a:
        resB.summary.avg_expected_rank1_net_krw - resA.summary.avg_expected_rank1_net_krw,
      alpha_diff_b_minus_a: roundTo(resB.summary.avg_alpha - resA.summary.avg_alpha, 4),
    },
  };
}

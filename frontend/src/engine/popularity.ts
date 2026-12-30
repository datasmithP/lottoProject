/**
 * Manual-selection popularity model combining conscious-selection heuristics and centered Ridge regression
 * trained on winType2 (manual_winners).
 * Faithful 1:1 TypeScript port of backend/app/analytics/popularity.py.
 */

import type { DrawRecord, PopularityResult } from '../types';
import { roundTo } from './rng';
import {
  analyzeCombinationStructure,
  LUCKY_AND_MULT7_SET,
  TOTAL_COMBINATIONS,
  validateCombination,
} from './stats';

export const MIN_MANUAL_MULT = 0.15;
export const MAX_MANUAL_MULT = 12.0;

const FEATURE_COUNT = 9;

export const POPULARITY_FEATURE_NAMES = [
  'birthday_count',
  'high_above_31_count',
  'low_ac_flag',
  'ac_value',
  'slip_max_line',
  'ending_digit_max_repeat',
  'lucky_mult7_count',
  'zero_consecutive_flag',
  'recent5_max_overlap',
] as const;

const LUCKY_MASK = new Uint8Array(46);
for (const n of LUCKY_AND_MULT7_SET) {
  LUCKY_MASK[n] = 1;
}

const BALL_ROWS = new Int32Array(45);
const BALL_COLS = new Int32Array(45);
for (let i = 1; i <= 45; i++) {
  BALL_ROWS[i - 1] = Math.floor((i - 1) / 7);
  BALL_COLS[i - 1] = (i - 1) % 7;
}

// Reusable scratch buffers for single-combo feature extraction (zero GC pressure during 10k scoring)
const _diffScratch = new Int16Array(15);
const _rowScratch = new Int8Array(7);
const _colScratch = new Int8Array(7);
const _diag1Scratch = new Int8Array(15); // row - col + 7 in [0..14]
const _diag2Scratch = new Int8Array(15); // row + col in [0..14]
const _endScratch = new Int8Array(10);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Extract 9 features into `outFeatures[outOffset .. outOffset+8]` and return heuristic multiplier.
 * `c0..c5` must be 6 sorted distinct numbers in 1..45.
 */
function extractComboFeaturesAndHeuristic(
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  c4: number,
  c5: number,
  recent5Mask: Uint8Array,
  recent5Count: number,
  outFeatures: Float64Array,
  outOffset: number,
): number {
  const nums = [c0, c1, c2, c3, c4, c5];

  let birthdayCnt = 0;
  let highCnt = 0;
  let luckyCnt = 0;

  _rowScratch.fill(0);
  _colScratch.fill(0);
  _diag1Scratch.fill(0);
  _diag2Scratch.fill(0);
  _endScratch.fill(0);

  let maxRow = 0;
  let maxCol = 0;
  let maxD1 = 0;
  let maxD2 = 0;
  let maxEnding = 0;

  for (let i = 0; i < 6; i++) {
    const n = nums[i];
    if (n <= 31) birthdayCnt++;
    else highCnt++;
    if (LUCKY_MASK[n]) luckyCnt++;

    const idx0 = n - 1;
    const r = BALL_ROWS[idx0];
    const c = BALL_COLS[idx0];
    const rc = ++_rowScratch[r];
    if (rc > maxRow) maxRow = rc;
    const cc = ++_colScratch[c];
    if (cc > maxCol) maxCol = cc;
    const d1c = ++_diag1Scratch[r - c + 7];
    if (d1c > maxD1) maxD1 = d1c;
    const d2c = ++_diag2Scratch[r + c];
    if (d2c > maxD2) maxD2 = d2c;

    const ec = ++_endScratch[n % 10];
    if (ec > maxEnding) maxEnding = ec;
  }

  let consecPairs = 0;
  if (c1 - c0 === 1) consecPairs++;
  if (c2 - c1 === 1) consecPairs++;
  if (c3 - c2 === 1) consecPairs++;
  if (c4 - c3 === 1) consecPairs++;
  if (c5 - c4 === 1) consecPairs++;

  // Compute AC value from 15 pairwise differences
  let di = 0;
  for (let i = 0; i < 6; i++) {
    const ni = nums[i];
    for (let j = i + 1; j < 6; j++) {
      _diffScratch[di++] = nums[j] - ni;
    }
  }
  _diffScratch.sort();
  let uniqueDiffs = 1;
  for (let k = 1; k < 15; k++) {
    if (_diffScratch[k] > _diffScratch[k - 1]) uniqueDiffs++;
  }
  const acVal = uniqueDiffs - 5;

  const maxLine = Math.max(maxRow, maxCol, maxD1, maxD2);

  // Max single-draw overlap with recent 5 draws
  let maxRecentOverlap = 0;
  for (let rIdx = 0; rIdx < recent5Count; rIdx++) {
    const base = rIdx * 46;
    const ov =
      recent5Mask[base + c0] +
      recent5Mask[base + c1] +
      recent5Mask[base + c2] +
      recent5Mask[base + c3] +
      recent5Mask[base + c4] +
      recent5Mask[base + c5];
    if (ov > maxRecentOverlap) maxRecentOverlap = ov;
  }

  let h = 1.0;

  // (1) & (2) Birthday crowding (<=31) vs High numbers (32..45)
  if (birthdayCnt >= 6) h *= 2.6;
  else if (birthdayCnt === 5) h *= 1.65;
  else if (birthdayCnt === 4) h *= 1.08;
  else if (birthdayCnt === 3) h *= 0.76;
  else if (birthdayCnt === 2) h *= 0.48;
  else h *= 0.3;

  // (3) Low AC value penalty
  if (acVal <= 3) h *= 2.35;
  else if (acVal <= 5) h *= 1.6;
  else if (acVal === 6) h *= 1.12;
  else h *= 0.84;

  // (4) 7x7 slip straight-line / diagonal clustering
  if (maxLine >= 5) h *= 2.6;
  else if (maxLine === 4) h *= 1.95;
  else if (maxLine === 3) h *= 1.18;
  else h *= 0.86;

  // (5) Recent 5 draw mimicry
  if (maxRecentOverlap >= 4) h *= 2.15;
  else if (maxRecentOverlap >= 3) h *= 1.55;

  // (6) Repeated ending digits & multiples of 7 / lucky numbers
  if (maxEnding >= 4) h *= 1.8;
  else if (maxEnding === 3) h *= 1.38;

  if (luckyCnt >= 4) h *= 1.65;
  else if (luckyCnt === 3) h *= 1.3;
  else if (luckyCnt === 0) h *= 0.9;

  // (7) Consecutive pairs paradox
  if (consecPairs === 0) h *= 1.12;
  else if (consecPairs === 1) h *= 0.82;
  else if (consecPairs === 2) h *= 0.96;
  else h *= 1.35;

  outFeatures[outOffset + 0] = birthdayCnt;
  outFeatures[outOffset + 1] = highCnt;
  outFeatures[outOffset + 2] = acVal <= 5 ? 1.0 : 0.0;
  outFeatures[outOffset + 3] = acVal;
  outFeatures[outOffset + 4] = maxLine;
  outFeatures[outOffset + 5] = maxEnding;
  outFeatures[outOffset + 6] = luckyCnt;
  outFeatures[outOffset + 7] = consecPairs === 0 ? 1.0 : 0.0;
  outFeatures[outOffset + 8] = maxRecentOverlap;

  return clamp(h, MIN_MANUAL_MULT, MAX_MANUAL_MULT);
}

interface FittedRidge {
  coef: Float64Array;
  intercept: number;
}

/**
 * Exact scikit-learn Ridge(alpha, fit_intercept=True) solver via centered normal equations
 * (X_c^T X_c + alpha * I) w = X_c^T y_c with Gaussian elimination + partial pivoting.
 */
function fitCenteredRidge(
  xFlat: Float64Array,
  y: Float64Array,
  nSamples: number,
  nFeatures: number,
  alpha: number,
): FittedRidge {
  const xMean = new Float64Array(nFeatures);
  let yMean = 0.0;
  for (let i = 0; i < nSamples; i++) {
    yMean += y[i];
    const rowOff = i * nFeatures;
    for (let j = 0; j < nFeatures; j++) {
      xMean[j] += xFlat[rowOff + j];
    }
  }
  yMean /= nSamples;
  for (let j = 0; j < nFeatures; j++) {
    xMean[j] /= nSamples;
  }

  // Build (p x p) matrix A = X_c^T X_c + alpha * I and RHS b = X_c^T y_c
  const A: number[][] = Array.from({ length: nFeatures }, () => new Array<number>(nFeatures).fill(0));
  const b = new Array<number>(nFeatures).fill(0);

  for (let i = 0; i < nSamples; i++) {
    const rowOff = i * nFeatures;
    const yc = y[i] - yMean;
    for (let j = 0; j < nFeatures; j++) {
      const xj = xFlat[rowOff + j] - xMean[j];
      b[j] += xj * yc;
      for (let k = j; k < nFeatures; k++) {
        A[j][k] += xj * (xFlat[rowOff + k] - xMean[k]);
      }
    }
  }
  for (let j = 0; j < nFeatures; j++) {
    A[j][j] += alpha;
    for (let k = 0; k < j; k++) {
      A[j][k] = A[k][j];
    }
  }

  // Gaussian elimination with partial pivoting
  const aug = A.map((row, idx) => [...row, b[idx]]);
  for (let col = 0; col < nFeatures; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < nFeatures; r++) {
      const v = Math.abs(aug[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    if (Math.abs(pivot) < 1e-14) continue;
    for (let r = col + 1; r < nFeatures; r++) {
      const factor = aug[r][col] / pivot;
      if (factor === 0) continue;
      for (let c = col; c <= nFeatures; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const coef = new Float64Array(nFeatures);
  for (let r = nFeatures - 1; r >= 0; r--) {
    let sum = aug[r][nFeatures];
    for (let c = r + 1; c < nFeatures; c++) {
      sum -= aug[r][c] * coef[c];
    }
    const diag = aug[r][r];
    coef[r] = Math.abs(diag) > 1e-14 ? sum / diag : 0.0;
  }

  let dotMean = 0.0;
  for (let j = 0; j < nFeatures; j++) {
    dotMean += xMean[j] * coef[j];
  }
  const intercept = yMean - dotMean;
  return { coef, intercept };
}

export class PopularityModel {
  readonly ridgeAlpha: number;
  private ridge: FittedRidge | null = null;
  private fitted = false;
  private trainSampleCount = 0;
  private recent5Mask = new Uint8Array(0);
  private recent5Count = 0;
  private recent5Draws: number[][] = [];
  private empAutoShare = 0.68;
  private empWeeklySales = 112_000_000_000;

  constructor(ridgeAlpha = 12.0) {
    this.ridgeAlpha = ridgeAlpha;
  }

  get isFitted(): boolean {
    return this.fitted;
  }

  get empiricalAutoShare(): number {
    return this.empAutoShare;
  }

  get empiricalWeeklySales(): number {
    return this.empWeeklySales;
  }

  /** Allow walk-forward backtest to update recent-5 mask strictly from past draws without full refit. */
  setRecentDraws(recentSlice: readonly DrawRecord[]): void {
    const k = recentSlice.length;
    const mask = new Uint8Array(k * 46);
    const list: number[][] = [];
    for (let idx = 0; idx < k; idx++) {
      const nums = [...recentSlice[idx].numbers].sort((a, b) => a - b);
      list.push(nums);
      const base = idx * 46;
      for (const n of nums) {
        mask[base + n] = 1;
      }
    }
    this.recent5Mask = mask;
    this.recent5Count = k;
    this.recent5Draws = list;
  }

  fit(draws: readonly DrawRecord[]): this {
    if (draws.length === 0) {
      this.fitted = false;
      this.ridge = null;
      this.trainSampleCount = 0;
      this.recent5Mask = new Uint8Array(0);
      this.recent5Count = 0;
      this.recent5Draws = [];
      return this;
    }

    this.setRecentDraws(draws.slice(-5));

    const recent52 = draws.slice(-52);
    let salesSum = 0;
    let salesCnt = 0;
    for (const d of recent52) {
      if (d.total_sales > 0) {
        salesSum += d.total_sales;
        salesCnt++;
      }
    }
    if (salesCnt > 0) {
      this.empWeeklySales = Math.round(salesSum / salesCnt);
    }

    let totalAuto = 0;
    let totalManual = 0;
    let totalSemi = 0;
    for (const d of draws) {
      totalAuto += d.auto_winners || 0;
      totalManual += d.manual_winners || 0;
      totalSemi += d.semi_auto_winners || 0;
    }
    const denomTypes = totalAuto + totalManual + totalSemi;
    if (denomTypes >= 20) {
      this.empAutoShare = clamp(totalAuto / denomTypes, 0.45, 0.85);
    } else {
      this.empAutoShare = 0.68;
    }

    // Build training matrix strictly from past draws (for each draw t, recent_5 is t-5..t-1)
    const xList: number[] = [];
    const yList: number[] = [];
    const featBuf = new Float64Array(FEATURE_COUNT);
    const pMask = new Uint8Array(5 * 46);

    for (let idx = 0; idx < draws.length; idx++) {
      const d = draws[idx];
      const sales = d.total_sales || 0;
      const autoW = d.auto_winners || 0;
      const manW = d.manual_winners || 0;
      const semiW = d.semi_auto_winners || 0;
      if (sales <= 0 || autoW + manW + semiW <= 0) continue;

      const prevStart = Math.max(0, idx - 5);
      const prevCount = idx - prevStart;
      pMask.fill(0, 0, prevCount * 46);
      for (let p = 0; p < prevCount; p++) {
        const base = p * 46;
        for (const num of draws[prevStart + p].numbers) {
          pMask[base + num] = 1;
        }
      }

      const nums = [...d.numbers].sort((a, b) => a - b);
      extractComboFeaturesAndHeuristic(
        nums[0],
        nums[1],
        nums[2],
        nums[3],
        nums[4],
        nums[5],
        pMask,
        prevCount,
        featBuf,
        0,
      );

      const totalGames = sales / 1000.0;
      const manualShare = Math.max(0.05, 1.0 - this.empAutoShare);
      const expectedManual = Math.max(0.25, (totalGames / TOTAL_COMBINATIONS) * manualShare);
      const observedManual = manW + 0.5 * semiW;
      const relRatio = (observedManual + 0.5) / (expectedManual + 0.5);

      for (let f = 0; f < FEATURE_COUNT; f++) {
        xList.push(featBuf[f]);
      }
      yList.push(Math.log(clamp(relRatio, 0.15, 12.0)));
    }

    this.trainSampleCount = yList.length;
    if (this.trainSampleCount >= 20) {
      this.ridge = fitCenteredRidge(
        Float64Array.from(xList),
        Float64Array.from(yList),
        this.trainSampleCount,
        FEATURE_COUNT,
        this.ridgeAlpha,
      );
      this.fitted = true;
    } else {
      this.ridge = null;
      this.fitted = false;
    }

    return this;
  }

  private predictRidgeLogMult(feats: Float64Array, offset: number): number {
    if (!this.ridge) return 0;
    let pred = this.ridge.intercept;
    const coef = this.ridge.coef;
    for (let j = 0; j < FEATURE_COUNT; j++) {
      pred += coef[j] * feats[offset + j];
    }
    return clamp(pred, Math.log(0.2), Math.log(8.0));
  }

  /**
   * Score N combinations stored contiguously in `combosFlat` (length >= count * 6, each 6 sorted ints).
   */
  scoreBatchFlat(combosFlat: Int32Array, count: number): Float64Array {
    const out = new Float64Array(count);
    if (count === 0) return out;
    const featBuf = new Float64Array(FEATURE_COUNT);
    const useRidge = this.fitted && this.ridge !== null;

    for (let i = 0; i < count; i++) {
      const off = i * 6;
      const h = extractComboFeaturesAndHeuristic(
        combosFlat[off],
        combosFlat[off + 1],
        combosFlat[off + 2],
        combosFlat[off + 3],
        combosFlat[off + 4],
        combosFlat[off + 5],
        this.recent5Mask,
        this.recent5Count,
        featBuf,
        0,
      );
      if (!useRidge) {
        out[i] = h;
      } else {
        const predLogMult = this.predictRidgeLogMult(featBuf, 0);
        const blended = Math.exp(0.65 * Math.log(h) + 0.35 * predLogMult);
        out[i] = clamp(blended, MIN_MANUAL_MULT, MAX_MANUAL_MULT);
      }
    }
    return out;
  }

  scoreCombination(numbers: readonly number[]): PopularityResult {
    const nums = validateCombination(numbers);
    const featBuf = new Float64Array(FEATURE_COUNT);
    const heuristicMult = extractComboFeaturesAndHeuristic(
      nums[0],
      nums[1],
      nums[2],
      nums[3],
      nums[4],
      nums[5],
      this.recent5Mask,
      this.recent5Count,
      featBuf,
      0,
    );

    let ridgeMult: number | null = null;
    let blendedMult = heuristicMult;
    if (this.fitted && this.ridge !== null) {
      const predLogMult = this.predictRidgeLogMult(featBuf, 0);
      ridgeMult = roundTo(Math.exp(predLogMult), 4);
      blendedMult = clamp(Math.exp(0.65 * Math.log(heuristicMult) + 0.35 * predLogMult), MIN_MANUAL_MULT, MAX_MANUAL_MULT);
    }

    const prevDraw = this.recent5Draws.length > 0 ? this.recent5Draws[this.recent5Draws.length - 1] : null;
    const struct = analyzeCombinationStructure(nums, prevDraw);
    const maxRecentOverlap = Math.trunc(featBuf[8]);

    const factors: PopularityResult['factors'] = [];
    if (struct.birthday_count >= 5) {
      factors.push({
        tag: '생일 구간 과밀',
        direction: 'popular_penalty',
        detail: `31 이하 숫자가 ${struct.birthday_count}개 포함되어 수동 선택 집중 위험이 높습니다.`,
      });
    } else if (struct.high_above_31_count >= 3) {
      factors.push({
        tag: '고번호(32~45) 우대',
        direction: 'anti_popular_bonus',
        detail: `32 이상 고번호 ${struct.high_above_31_count}개로 생일 편향을 효과적으로 회피합니다.`,
      });
    }

    if (struct.ac_value <= 5) {
      factors.push({
        tag: '낮은 AC값 패턴',
        direction: 'popular_penalty',
        detail: `AC=${struct.ac_value} (전체 조합의 4.5% 구간)으로 규칙적 배열 선호층과 겹칠 가능성이 높습니다.`,
      });
    } else if (struct.ac_value >= 7) {
      factors.push({
        tag: '높은 복잡도(AC≥7)',
        direction: 'anti_popular_bonus',
        detail: `AC=${struct.ac_value}로 규칙적 수동 패턴을 회피합니다.`,
      });
    }

    const maxLine = Math.max(
      struct.slip_max_in_row,
      struct.slip_max_in_col,
      struct.slip_max_in_diagonal,
    );
    if (maxLine >= 4) {
      factors.push({
        tag: '용지 직선/대각 집중',
        direction: 'popular_penalty',
        detail: `7×7 용지 단일 행·열·대각선에 ${maxLine}개가 집중되어 있습니다.`,
      });
    }

    if (maxRecentOverlap >= 3) {
      factors.push({
        tag: '최근 당첨번호 모방 구간',
        direction: 'popular_penalty',
        detail: `최근 5회차 1등 번호 중 한 회차와 ${maxRecentOverlap}개 중복됩니다.`,
      });
    }

    if (struct.ending_digit_max_repeat >= 3) {
      factors.push({
        tag: '끝수 중복 과밀',
        direction: 'popular_penalty',
        detail: `동일 끝수가 ${struct.ending_digit_max_repeat}개 중복되었습니다.`,
      });
    }

    if (struct.consecutive_pairs === 1) {
      factors.push({
        tag: '자연 연속번호 1쌍 포함',
        direction: 'anti_popular_bonus',
        detail: '수동 구매자가 기피하는 연번 1쌍을 자연스럽게 포함해 경쟁을 낮춥니다.',
      });
    } else if (struct.consecutive_pairs === 0) {
      factors.push({
        tag: '연속번호 미포함',
        direction: 'neutral',
        detail: '수동 선택자의 연번 기피 심리와 겹쳐 소폭 인기 구간에 위치합니다.',
      });
    }

    let tier: string;
    if (blendedMult <= 0.55) tier = '매우 비인기 (EV 최적화)';
    else if (blendedMult <= 0.9) tier = '비인기 (EV 유리)';
    else if (blendedMult <= 1.35) tier = '중립 (평균 수준)';
    else if (blendedMult <= 2.5) tier = '인기 조합 (분배 주의)';
    else tier = '초인기 과밀 (공동당첨 위험)';

    return {
      manual_mult: roundTo(blendedMult, 4),
      heuristic_mult: roundTo(heuristicMult, 4),
      ridge_mult: ridgeMult,
      ridge_fitted: this.fitted,
      ridge_samples: this.trainSampleCount,
      popularity_tier: tier,
      recent5_max_overlap: maxRecentOverlap,
      factors,
    };
  }

  ballEvScores(): Float64Array {
    const scores = new Float64Array(45);
    scores.fill(1.0);
    for (let num = 1; num <= 45; num++) {
      const idx = num - 1;
      if (num >= 32) scores[idx] *= 1.38;
      else if (num <= 12) scores[idx] *= 0.8;
      else scores[idx] *= 0.94;

      if (LUCKY_AND_MULT7_SET.has(num)) {
        scores[idx] *= 0.86;
      }

      if (this.recent5Count > 0) {
        let recentHits = 0;
        for (let r = 0; r < this.recent5Count; r++) {
          recentHits += this.recent5Mask[r * 46 + num];
        }
        if (recentHits > 0) {
          scores[idx] *= Math.max(0.75, 1.0 - 0.08 * recentHits);
        }
      }
    }

    let mean = 0;
    for (let i = 0; i < 45; i++) mean += scores[i];
    mean /= 45.0;
    for (let i = 0; i < 45; i++) scores[i] /= mean;
    return scores;
  }

  modelSummary(): {
    ridge_fitted: boolean;
    train_samples: number;
    empirical_auto_share: number;
    empirical_weekly_sales_krw: number;
    coefficients: Record<string, number>;
  } {
    const coefficients: Record<string, number> = {};
    if (this.fitted && this.ridge !== null) {
      for (let i = 0; i < FEATURE_COUNT; i++) {
        coefficients[POPULARITY_FEATURE_NAMES[i]] = roundTo(this.ridge.coef[i], 4);
      }
    }
    return {
      ridge_fitted: this.fitted,
      train_samples: this.trainSampleCount,
      empirical_auto_share: roundTo(this.empAutoShare, 4),
      empirical_weekly_sales_krw: this.empWeeklySales,
      coefficients,
    };
  }
}

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw, Sliders, Sparkles, Scale } from 'lucide-react';
import type { CompareResponse, FactorWeights, ModelMeta } from '../types';
import { compareStrategiesApi, formatKrwEok } from '../api';
import { RecommendationCards } from './RecommendationCards';

interface WeightStudioProps {
  models: ModelMeta[];
  onInspectCombo: (numbers: number[]) => void;
}

const FACTOR_SLIDERS: Array<{
  key: keyof FactorWeights;
  label: string;
  hint: string;
}> = [
  { key: 'bayesian_dirichlet', label: '장기 빈도 (베이지안)', hint: '누적 출현 빈도 평활화' },
  { key: 'ewma_hot', label: '최근 추세 (EWMA)', hint: '최근 회차 지수가중' },
  { key: 'cold_reversion', label: '미출현 회귀 (콜드)', hint: '장기 미출현 경과 회차' },
  { key: 'cooccurrence_markov', label: '이월 · 동시출현', hint: '직전 회차 조건부 전이' },
  { key: 'ev_anti_popularity', label: '비인기 EV 최적화', hint: '생일/패턴 회피 · 기각샘플링' },
];

interface StrategyState {
  preset: string | null;
  weights: FactorWeights;
  applyFilter: boolean;
}

const DEFAULT_WEIGHTS_A: FactorWeights = {
  bayesian_dirichlet: 0,
  ewma_hot: 1,
  cold_reversion: 0,
  cooccurrence_markov: 0,
  ev_anti_popularity: 0,
};

const DEFAULT_WEIGHTS_B: FactorWeights = {
  bayesian_dirichlet: 0,
  ewma_hot: 0,
  cold_reversion: 0,
  cooccurrence_markov: 0,
  ev_anti_popularity: 1,
};

export const WeightStudio: React.FC<WeightStudioProps> = ({ models, onInspectCombo }) => {
  const [strategyA, setStrategyA] = useState<StrategyState>({
    preset: 'ewma_hot',
    weights: { ...DEFAULT_WEIGHTS_A },
    applyFilter: false,
  });

  const [strategyB, setStrategyB] = useState<StrategyState>({
    preset: 'ev_anti_popularity',
    weights: { ...DEFAULT_WEIGHTS_B },
    applyFilter: false,
  });

  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCompare = useCallback(
    async (a: StrategyState, b: StrategyState) => {
      setLoading(true);
      setError(null);
      try {
        const res = await compareStrategiesApi(
          {
            preset: a.preset,
            weights: a.preset === 'custom' ? a.weights : null,
            apply_structural_filter: a.applyFilter,
          },
          {
            preset: b.preset,
            weights: b.preset === 'custom' ? b.weights : null,
            apply_structural_filter: b.applyFilter,
          },
          5,
        );
        setComparison(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : '전략 비교 계산 중 오류가 발생했습니다.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Debounced fetch whenever strategy A or B changes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runCompare(strategyA, strategyB);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [strategyA, strategyB, runCompare]);

  const selectPreset = (side: 'A' | 'B', model: ModelMeta) => {
    const updater = side === 'A' ? setStrategyA : setStrategyB;
    updater((prev) => ({
      ...prev,
      preset: model.key,
      weights: { ...model.weights },
    }));
  };

  const updateSlider = (side: 'A' | 'B', key: keyof FactorWeights, value: number) => {
    const updater = side === 'A' ? setStrategyA : setStrategyB;
    updater((prev) => ({
      ...prev,
      preset: 'custom',
      weights: {
        ...prev.weights,
        [key]: value,
      },
    }));
  };

  const toggleFilter = (side: 'A' | 'B') => {
    const updater = side === 'A' ? setStrategyA : setStrategyB;
    updater((prev) => ({ ...prev, applyFilter: !prev.applyFilter }));
  };

  const renderControlPane = (
    side: 'A' | 'B',
    state: StrategyState,
    accentClass: string,
    badgeLabel: string,
  ) => (
    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded-md text-xs font-bold ${accentClass}`}>
            {badgeLabel}
          </span>
          <span className="text-sm font-semibold text-white">
            {side === 'A'
              ? comparison?.strategy_a.strategy_name ?? '전략 A'
              : comparison?.strategy_b.strategy_name ?? '전략 B'}
          </span>
        </div>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={state.applyFilter}
            onChange={() => toggleFilter(side)}
            className="rounded border-slate-700 bg-slate-800 text-sky-500 focus:ring-0"
          />
          총합 100~175 필터
        </label>
      </div>

      {/* 6 Model Preset Buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        {models.map((m) => {
          const active = state.preset === m.key;
          const isRecommended = m.key === 'ev_anti_popularity';
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => selectPreset(side, m)}
              className={[
                'text-left px-2.5 py-2 rounded-lg border text-xs transition-all',
                active
                  ? side === 'B'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-semibold'
                    : 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                  : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700',
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="truncate">{m.short_name}</span>
                {isRecommended && <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />}
              </div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.grade}</div>
            </button>
          );
        })}
      </div>

      {/* 5 Custom Weight Sliders */}
      <div className="space-y-2.5 pt-1 border-t border-slate-800/80">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span className="flex items-center gap-1 font-medium text-slate-300">
            <Sliders className="w-3.5 h-3.5 text-sky-400" />
            세부 가중치 슬라이더 {state.preset === 'custom' ? '(커스텀 블렌드)' : ''}
          </span>
          <span className="font-mono">0.0 ~ 1.0</span>
        </div>
        {FACTOR_SLIDERS.map((s) => (
          <div key={s.key} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {s.label}{' '}
                <span className="text-[10px] text-slate-500 hidden sm:inline">· {s.hint}</span>
              </span>
              <span className="font-mono text-sky-300 font-semibold">
                {Math.round(state.weights[s.key] * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={state.weights[s.key]}
              aria-label={`${badgeLabel} ${s.label}`}
              onChange={(e) => updateSlider(side, s.key, parseFloat(e.target.value))}
              className="w-full lotto-slider"
            />
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Control Grid: Strategy A vs Strategy B */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderControlPane(
          'A',
          strategyA,
          'bg-sky-500/20 text-sky-300 border border-sky-500/40',
          '전략 A',
        )}
        {renderControlPane(
          'B',
          strategyB,
          'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
          '전략 B',
        )}
      </div>

      {/* Error alert */}
      {error && (
        <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Comparison KPI Summary Bar */}
      {comparison && (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-bold text-white">
                전략 A 대 전략 B 핵심 대조 (당첨 확률은 동일 · 기대 실수령액 비교)
              </h2>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void runCompare(strategyA, strategyB)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              조합 다시 추출
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">이론 1등 당첨 확률 (A · B 동일)</div>
              <div className="text-base font-mono font-bold text-amber-300 mt-1">
                1 / 8,145,060
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">어떤 가중치도 확률은 불변</div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">평균 1,000원당 세전 EV</div>
              <div className="flex items-baseline gap-2 mt-1 font-mono">
                <span className="text-sm font-bold text-sky-300">
                  A {comparison.strategy_a.summary.avg_ev_gross_per_1000.toFixed(1)}원
                </span>
                <span className="text-slate-600">vs</span>
                <span className="text-sm font-bold text-emerald-300">
                  B {comparison.strategy_b.summary.avg_ev_gross_per_1000.toFixed(1)}원
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                차이 (B-A):{' '}
                <span
                  className={
                    comparison.comparison_delta.ev_gross_diff_b_minus_a >= 0
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {comparison.comparison_delta.ev_gross_diff_b_minus_a >= 0 ? '+' : ''}
                  {comparison.comparison_delta.ev_gross_diff_b_minus_a.toFixed(1)}원
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">평균 1등 예상 세후 실수령액</div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-sm font-bold text-sky-300">
                  {formatKrwEok(comparison.strategy_a.summary.avg_expected_rank1_net_krw)}
                </span>
                <span className="text-slate-600">vs</span>
                <span className="text-sm font-bold text-emerald-300">
                  {formatKrwEok(comparison.strategy_b.summary.avg_expected_rank1_net_krw)}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                차이 (B-A):{' '}
                <span
                  className={
                    comparison.comparison_delta.rank1_net_diff_b_minus_a >= 0
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {comparison.comparison_delta.rank1_net_diff_b_minus_a >= 0 ? '+' : ''}
                  {formatKrwEok(comparison.comparison_delta.rank1_net_diff_b_minus_a)}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">평균 예상 인기도 배수 (α, 낮을수록 유리)</div>
              <div className="flex items-baseline gap-2 mt-1 font-mono">
                <span className="text-sm font-bold text-sky-300">
                  A {comparison.strategy_a.summary.avg_alpha.toFixed(3)}
                </span>
                <span className="text-slate-600">vs</span>
                <span className="text-sm font-bold text-emerald-300">
                  B {comparison.strategy_b.summary.avg_alpha.toFixed(3)}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                균등 무작위 기준선 α = 1.000
              </div>
            </div>
          </div>

          {/* Single Y-Axis BarChart comparing 1..45 ball weights */}
          <div className="pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-semibold text-slate-300">
                1~45번 공별 상대 가중치 비교 (단일 Y축 · 이론 균등 기준선 = 1.00)
              </h3>
              <span className="text-[11px] text-slate-500">
                32~45번 고번호 구간은 생일 편향 회피로 EV 점수가 높게 형성됩니다
              </span>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={comparison.ball_comparison}
                  margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis
                    dataKey="number"
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    interval={1}
                  />
                  <YAxis
                    domain={[0.5, 1.55]}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(v: number) => v.toFixed(1)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                    labelFormatter={(label) => `${label}번 공`}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <ReferenceLine
                    y={1.0}
                    stroke="#fbbf24"
                    strokeDasharray="4 4"
                    label={{
                      value: '이론 기준선 1.0',
                      position: 'insideTopRight',
                      fill: '#fbbf24',
                      fontSize: 10,
                    }}
                  />
                  <Bar
                    dataKey="score_a"
                    name={`전략 A (${comparison.strategy_a.strategy_name})`}
                    fill="#38bdf8"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="score_b"
                    name={`전략 B (${comparison.strategy_b.strategy_name})`}
                    fill="#34d399"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-side Recommended 5 Games Cards */}
      {comparison && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <RecommendationCards
            title={`전략 A · ${comparison.strategy_a.strategy_name}`}
            accentColor="sky"
            games={comparison.strategy_a.games}
            onInspectCombo={onInspectCombo}
          />
          <RecommendationCards
            title={`전략 B · ${comparison.strategy_b.strategy_name}`}
            accentColor="emerald"
            games={comparison.strategy_b.games}
            onInspectCombo={onInspectCombo}
          />
        </div>
      )}
    </div>
  );
};

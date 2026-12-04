import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  History,
  Shield,
  TrendingUp,
} from 'lucide-react';
import type { AnalyzeComboResponse } from '../types';
import { analyzeComboApi, formatDateYmd, formatKrwEok } from '../api';
import { LottoBall } from './LottoBall';

interface FilterAnatomyProps {
  selectedNumbers: number[];
}

export const FilterAnatomy: React.FC<FilterAnatomyProps> = ({ selectedNumbers }) => {
  const [analysis, setAnalysis] = useState<AnalyzeComboResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedNumbers.length !== 6) {
      setAnalysis(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    analyzeComboApi(selectedNumbers)
      .then((res) => {
        if (!cancelled) setAnalysis(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '조합 진단 중 오류가 발생했습니다.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedNumbers]);

  if (selectedNumbers.length !== 6) {
    return (
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-6 flex flex-col items-center justify-center text-center min-h-[380px] space-y-3">
        <Activity className="w-8 h-8 text-sky-400 opacity-80" />
        <h3 className="text-sm font-bold text-white">내 번호 6개를 선택해 주세요</h3>
        <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
          좌측 7×7 로또 용지에서 번호 6개를 클릭하거나 예시 버튼을 누르면 AC값, 총합, 생일 편향,
          814만 조합 기준 위치, 예상 1등 세후 실수령액 및 역대 최고 일치 회차를 즉시 진단합니다.
        </p>
        {selectedNumbers.length > 0 && (
          <div className="flex items-center gap-2 pt-2">
            {selectedNumbers.map((n) => (
              <LottoBall key={n} number={n} size="md" />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Activity className="w-4 h-4 text-emerald-400" />
          내 조합 실시간 구조 · EV 진단기
        </h2>
        <div className="flex items-center gap-1.5">
          {selectedNumbers.map((n) => (
            <LottoBall key={n} number={n} size="sm" />
          ))}
        </div>
      </div>

      {loading && (
        <div className="text-xs text-slate-400 py-8 text-center">조합을 정밀 분석하고 있습니다...</div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-950/60 border border-rose-700/50 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {analysis && !loading && (
        <div className="space-y-4">
          {/* Reality Check vs Expected Payout Dual Panel */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Shield className="w-4 h-4 text-amber-400" />
                이론 1등 당첨 확률
              </div>
              <div className="text-lg font-mono font-bold text-amber-300">
                {analysis.theoretical_rank1_odds}
              </div>
              <div className="text-[11px] text-slate-400">
                전체 8,145,060개 조합과 완전히 동일합니다.
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1 font-semibold text-slate-300">
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                  예상 1등 세후 실수령액
                </span>
                <span className="text-[11px] font-mono text-sky-300">
                  α = {analysis.ev.alpha.toFixed(2)}
                </span>
              </div>
              <div className="text-lg font-bold text-white">
                {formatKrwEok(analysis.ev.expected_rank1_net_krw)}
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">
                  예상 공동 {analysis.ev.expected_rank1_cowinners.toFixed(1)}명
                </span>
                <span
                  className={[
                    'font-mono font-bold',
                    analysis.ev.ev_gross_per_1000 >= 540
                      ? 'text-emerald-400'
                      : analysis.ev.ev_gross_per_1000 < 470
                        ? 'text-rose-400'
                        : 'text-sky-300',
                  ].join(' ')}
                >
                  EV {analysis.ev.ev_gross_per_1000.toFixed(1)}원 (
                  {analysis.ev.ev_vs_uniform_pct >= 0 ? '+' : ''}
                  {analysis.ev.ev_vs_uniform_pct.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>

          {/* Popularity Tier & Explanatory Factors */}
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                인기도 판정:{' '}
                <span className="text-emerald-300">{analysis.popularity.popularity_tier}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                수동 인기도 배수 {analysis.popularity.manual_mult.toFixed(2)}x
                {analysis.popularity.ridge_fitted ? ' (Ridge 보정 적용)' : ''}
              </span>
            </div>

            <div className="space-y-1.5">
              {analysis.popularity.factors.length === 0 ? (
                <div className="text-xs text-slate-400">
                  특이 편향 없이 평균적인 수동 분포 구간에 위치합니다.
                </div>
              ) : (
                analysis.popularity.factors.map((f, idx) => (
                  <div
                    key={`${f.tag}-${idx}`}
                    className="flex items-start gap-2 text-xs leading-relaxed"
                  >
                    {f.direction === 'anti_popular_bonus' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : f.direction === 'popular_penalty' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold text-slate-200">{f.tag}:</span>{' '}
                      <span className="text-slate-400">{f.detail}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Structural Metrics Grid vs 8,145,060 Theoretical Baseline */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">총합 (이론 평균 138)</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                {analysis.structure.total_sum}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                100~175 구간(78.96%): {analysis.structure.sum_in_common_band ? '포함' : '외부'}
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">AC값 (0~10)</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                AC = {analysis.structure.ac_value}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                814만 조합 중 {analysis.structure.ac_theoretical_pct}% (7~10이 85.2%)
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">생일 구간 (≤31)</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                {analysis.structure.birthday_count}개 ({analysis.structure.birthday_ratio_pct}%)
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                32~45 고번호 {analysis.structure.high_above_31_count}개
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">홀짝비 · 고저비</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                {analysis.structure.odd_even_label} / {analysis.structure.low_high_label}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">2:4~4:2 구간 81.32%</div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">연속번호 쌍</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                {analysis.structure.consecutive_pairs}쌍
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">1쌍 이상이 전체 52.87%</div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400">7×7 용지 분산도</div>
              <div className="text-base font-mono font-bold text-white mt-0.5">
                {(analysis.structure.slip_dispersion_score * 100).toFixed(0)}점
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                행 최대 {analysis.structure.slip_max_in_row} · 열 최대{' '}
                {analysis.structure.slip_max_in_col}
              </div>
            </div>
          </div>

          {/* Historical Best Match */}
          {analysis.best_historical_match.best_round_no && (
            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <History className="w-4 h-4 text-sky-400" />
                <span className="text-slate-300">
                  역대 DB 최고 일치:{' '}
                  <strong className="text-white">
                    제{analysis.best_historical_match.best_round_no}회
                  </strong>{' '}
                  ({formatDateYmd(analysis.best_historical_match.best_draw_date)})와{' '}
                  <strong className="text-amber-300">
                    {analysis.best_historical_match.max_match_count}개 일치
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-1">
                {analysis.best_historical_match.best_draw_numbers.map((n) => (
                  <LottoBall
                    key={n}
                    number={n}
                    size="xs"
                    highlight={analysis.best_historical_match.matched_numbers.includes(n)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

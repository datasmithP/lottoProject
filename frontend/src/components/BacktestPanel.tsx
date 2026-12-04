import React, { useEffect, useState } from 'react';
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
import { CheckCircle2, FlaskConical, Info, Award } from 'lucide-react';
import type { BacktestResponse, FilterDistributions, NotableRound } from '../types';
import { fetchBacktest, formatDateYmd, formatKrwEok } from '../api';
import { LottoBall } from './LottoBall';

interface BacktestPanelProps {
  filterDistributions: FilterDistributions;
  notableRounds: NotableRound[];
}

export const BacktestPanel: React.FC<BacktestPanelProps> = ({
  filterDistributions,
  notableRounds,
}) => {
  const [startRound, setStartRound] = useState(100);
  const [gamesPerRound, setGamesPerRound] = useState(5);
  const [data, setData] = useState<BacktestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchBacktest(startRound, gamesPerRound)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '백테스트 실행 중 오류가 발생했습니다.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [startRound, gamesPerRound]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-emerald-400" />
              Strict Expanding-Window 워크포워드 백테스팅 검증
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              각 회차 t를 예측할 때 오직 1..(t-1) 과거 회차만 학습해 미래 데이터 누수를 0%로
              차단합니다. 빈도 기반 전략이 이론 적중 개수(0.80)를 넘지 못함을 직접 검증하세요.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <label className="flex items-center gap-1.5 text-slate-300">
              초기 학습 회차:
              <select
                value={startRound}
                onChange={(e) => setStartRound(Number(e.target.value))}
                className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-slate-200"
              >
                <option value={50}>50회</option>
                <option value={100}>100회</option>
                <option value={150}>150회</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              회차당 게임 수:
              <select
                value={gamesPerRound}
                onChange={(e) => setGamesPerRound(Number(e.target.value))}
                className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-slate-200"
              >
                <option value={3}>3게임</option>
                <option value={5}>5게임</option>
                <option value={10}>10게임</option>
              </select>
            </label>
          </div>
        </div>

        {data && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              미래 데이터 누수 검사: {data.leakage_check_passed ? '통과 (0건)' : '경고'}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-slate-300 font-mono">
              평가 구간: 제{data.first_evaluated_round}회 ~ 제{data.last_evaluated_round}회 (
              {data.evaluated_rounds}개 회차 · 전략당{' '}
              {(data.evaluated_rounds * data.games_per_round).toLocaleString()}게임)
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-amber-300 font-mono">
              이론 기대 적중 개수 = {data.theoretical_avg_matches.toFixed(2)}개/게임
            </span>
          </div>
        )}
      </div>

      {loading && (
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-10 text-center text-xs text-slate-400">
          워크포워드 백테스트를 실행하고 있습니다...
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-4 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Two Single Y-Axis Backtest Charts */}
      {data && !loading && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Chart 1: Average Matches vs 0.80 Theoretical Line */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
              <h3 className="text-xs font-bold text-white">
                6대 전략별 평균 적중 개수 (단일 Y축 · 이론 기대값 0.80)
              </h3>
              <p className="text-[11px] text-slate-400">
                모든 전략이 이론선 0.80 근처에 수렴하며, 과거 빈도로 적중률을 높일 수 없음을 보여줍니다.
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.strategies}
                    margin={{ top: 12, right: 12, left: -12, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="short_name" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                    <YAxis
                      domain={[0, 1.1]}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      tickFormatter={(v: number) => v.toFixed(2)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.75rem',
                        fontSize: '12px',
                      }}
                    />
                    <ReferenceLine
                      y={0.8}
                      stroke="#fbbf24"
                      strokeDasharray="4 4"
                      label={{
                        value: '이론 기대값 0.80',
                        position: 'insideTopRight',
                        fill: '#fbbf24',
                        fontSize: 10,
                      }}
                    />
                    <Bar
                      dataKey="avg_matches"
                      name="평균 적중 개수"
                      fill="#38bdf8"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2: Average Gross EV per 1,000 KRW vs 500 KRW Baseline */}
            <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
              <h3 className="text-xs font-bold text-white">
                6대 전략별 평균 세전 기댓값 EV (단일 Y축 · 1,000원당 기준선 500원)
              </h3>
              <p className="text-[11px] text-slate-400">
                적중률은 동일하지만, 비인기 EV 최적화 전략만 수동 편향을 회피해 기댓값을 뚜렷하게 끌어올립니다.
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.strategies}
                    margin={{ top: 12, right: 12, left: -8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="short_name" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                    <YAxis
                      domain={[350, 660]}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      tickFormatter={(v: number) => `${v}원`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.75rem',
                        fontSize: '12px',
                      }}
                    />
                    <ReferenceLine
                      y={500}
                      stroke="#fbbf24"
                      strokeDasharray="4 4"
                      label={{
                        value: '무작위 기준선 500원',
                        position: 'insideTopRight',
                        fill: '#fbbf24',
                        fontSize: 10,
                      }}
                    />
                    <Bar
                      dataKey="avg_ev_gross_per_1000"
                      name="평균 세전 EV (원)"
                      fill="#34d399"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* 6-Strategy Summary Table */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800">
              <h3 className="text-xs font-bold text-white">6대 알고리즘 워크포워드 상세 성적표</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/90 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5">전략명</th>
                    <th className="px-3 py-2.5 text-right">평균 적중 (이론 0.80)</th>
                    <th className="px-3 py-2.5 text-right">5등 (3개)</th>
                    <th className="px-3 py-2.5 text-right">4등 (4개)</th>
                    <th className="px-3 py-2.5 text-right">3등+ (5개↑)</th>
                    <th className="px-3 py-2.5 text-right">실현 ROI</th>
                    <th className="px-3 py-2.5 text-right">평균 인기도 α</th>
                    <th className="px-3 py-2.5 text-right">예상 1등 세후</th>
                    <th className="px-4 py-2.5 text-right">평균 세전 EV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {data.strategies.map((s) => {
                    const isEv = s.key === 'ev_anti_popularity';
                    return (
                      <tr
                        key={s.key}
                        className={isEv ? 'bg-emerald-950/30 font-medium' : 'hover:bg-slate-800/30'}
                      >
                        <td className="px-4 py-2.5">
                          <div className="text-slate-100 font-semibold">{s.name}</div>
                          <div className="text-[10px] text-slate-400">{s.grade}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-200">
                          {s.avg_matches.toFixed(3)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                          {s.matches_3}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                          {s.matches_4}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                          {s.matches_5 + s.matches_5_bonus + s.matches_6}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                          {s.roi_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-sky-300">
                          {s.avg_alpha.toFixed(3)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-white">
                          {formatKrwEok(s.avg_expected_rank1_net_krw)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-bold ${
                            isEv ? 'text-emerald-400' : 'text-slate-200'
                          }`}
                        >
                          {s.avg_ev_gross_per_1000.toFixed(1)}원
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Filter Truth Section: 8,145,060 Theoretical vs Empirical Distributions */}
      <div className="space-y-4">
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 leading-relaxed space-y-1">
              <div className="font-bold text-white">
                시중 통계 필터의 수학적 진실 (Coverage vs. Odds)
              </div>
              <p>
                전체 8,145,060개 조합 중{' '}
                <strong className="text-emerald-300">
                  AC값 7~10 구간은 {filterDistributions.highlights.ac_7_to_10_theoretical_pct}%
                </strong>
                (실제 역대 {filterDistributions.highlights.ac_7_to_10_empirical_pct}%)이며, 일부
                블로그가 잘못 홍보하는 AC 3~5 구간은 전체의{' '}
                <strong className="text-rose-300">
                  {filterDistributions.highlights.ac_3_to_5_theoretical_pct}%
                </strong>
                에 불과합니다. 또한 연속번호 1쌍 이상 포함 조합이 전체의{' '}
                <strong className="text-sky-300">
                  {filterDistributions.highlights.has_consecutive_theoretical_pct}%
                </strong>
                (실제 {filterDistributions.highlights.has_consecutive_empirical_pct}%)로 과반입니다.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* AC Distribution: Theoretical 8.14M vs Empirical */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
            <h3 className="text-xs font-bold text-white">
              AC값(0~10) 분포: 814만 전체 조합 이론(%) vs 실제 당첨번호(%)
            </h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={filterDistributions.ac_distribution}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="ac" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="theoretical_pct"
                    name="814만 이론 분포(%)"
                    fill="#64748b"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="empirical_pct"
                    name="역대 실제 분포(%)"
                    fill="#34d399"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Odd/Even Distribution: Theoretical vs Empirical */}
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
            <h3 className="text-xs font-bold text-white">
              홀짝비 분포: 814만 전체 조합 이론(%) vs 실제 당첨번호(%)
            </h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={filterDistributions.odd_even_distribution}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="label" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="theoretical_pct"
                    name="814만 이론 분포(%)"
                    fill="#64748b"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="empirical_pct"
                    name="역대 실제 분포(%)"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Carryover + Landmark Korean Pari-Mutuel Cases */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-2">
            <h3 className="text-xs font-bold text-white">
              직전 회차 이월수 분포: 814만 이론(%) vs 실제 당첨번호(%)
            </h3>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={filterDistributions.carryover_distribution}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="label" tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="theoretical_pct"
                    name="814만 이론 분포(%)"
                    fill="#64748b"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="empirical_pct"
                    name="역대 실제 분포(%)"
                    fill="#a78bfa"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
            <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
              <Award className="w-4 h-4 text-amber-400" />
              한국 로또 실제 공동당첨(패리뮤추얼) 극단 사례 대조
            </h3>
            <div className="space-y-2.5">
              {notableRounds.map((r) => (
                <div
                  key={r.round_no}
                  className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-white">제{r.round_no}회</span>
                      <span className="text-slate-500 font-mono">{formatDateYmd(r.draw_date)}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          r.rank1_winners >= 30
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        1등 {r.rank1_winners}명 (수동 {r.manual_winners} · 자동 {r.auto_winners})
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {r.numbers.map((n) => (
                        <LottoBall key={n} number={n} size="xs" />
                      ))}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[11px] text-slate-400">
                      세전 {formatKrwEok(r.rank1_prize)}
                    </div>
                    <div className="text-sm font-bold text-emerald-300">
                      세후 {formatKrwEok(r.rank1_net_prize)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  History,
  Microscope,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { SimplePickResponse, SimpleRecipeOptions } from '../types';
import { formatKrwEok, simplePickApi } from '../api';
import { DEFAULT_SIMPLE_RECIPE_OPTIONS } from '../engine/simpleRecipe';
import { LottoBall } from './LottoBall';

interface SimpleRecipePanelProps {
  onInspectCombo: (numbers: number[]) => void;
  onOpenCustomStudio: () => void;
}

interface RecipeItemMeta {
  key: keyof SimpleRecipeOptions;
  title: string;
  description: (pick: SimplePickResponse | null) => string;
}

const RECIPE_ITEMS: RecipeItemMeta[] = [
  {
    key: 'exclude_past_overlap',
    title: '역대 1등 중복 조합 제외',
    description: (pick) =>
      `1회~제${pick?.latest_round ?? '최신'}회 역대 1등과 똑같거나 5개 이상 겹치는 조합은 자동으로 빼요.`,
  },
  {
    key: 'exclude_recent_repeat',
    title: '최근 연속·반복 출현 번호 제외',
    description: () =>
      '직전 2회 연속 나왔거나 최근 3회 안에 2번 이상 등장한 번호를 이번 조합에서 빼요.',
  },
  {
    key: 'avoid_crowded_patterns',
    title: '사람 몰리는 인기 번호 피하기',
    description: () =>
      '생일(1~31) 몰림·규칙적 배열을 피해, 당첨 시 여러 명이 상금을 나누는 위험을 줄여요.',
  },
  {
    key: 'balanced_structure',
    title: '균형 잡힌 번호 구성 유지',
    description: () =>
      '번호 합계(100~175)와 홀짝 비율(2:4~4:2)이 한쪽으로 너무 쏠리지 않게 맞춰요.',
  },
];

export const SimpleRecipePanel: React.FC<SimpleRecipePanelProps> = ({
  onInspectCombo,
  onOpenCustomStudio,
}) => {
  const [options, setOptions] = useState<SimpleRecipeOptions>({
    ...DEFAULT_SIMPLE_RECIPE_OPTIONS,
  });
  const [pick, setPick] = useState<SimplePickResponse | null>(null);
  const [history, setHistory] = useState<SimplePickResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const generatePick = useCallback(async (opts: SimpleRecipeOptions, recordPrevious = true) => {
    setLoading(true);
    setError(null);
    try {
      const res = await simplePickApi(opts);
      setPick((prev) => {
        if (recordPrevious && prev) {
          setHistory((old) => [prev, ...old].slice(0, 5));
        }
        return res;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '번호를 뽑는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void generatePick(DEFAULT_SIMPLE_RECIPE_OPTIONS, false);
  }, [generatePick]);

  const toggleOption = (key: keyof SimpleRecipeOptions) => {
    const next: SimpleRecipeOptions = {
      ...options,
      [key]: !options[key],
    };
    setOptions(next);
    void generatePick(next, false);
  };

  const handleCopy = async (numbers: number[], key: string) => {
    const text = numbers.join(', ');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1800);
    } catch {
      // ignore clipboard errors on restricted mobile webviews
    }
  };

  const nextRoundLabel = pick?.latest_round ? `제${pick.latest_round + 1}회 준비` : '간편 1조합';

  return (
    <div className="max-w-xl mx-auto space-y-4 sm:space-y-5">
      {/* Main Hero 1-Combo Card */}
      <section className="rounded-3xl bg-gradient-to-b from-slate-900 to-slate-950 border border-emerald-500/30 p-5 sm:p-6 shadow-xl space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <Sparkles className="w-3.5 h-3.5" />
              {nextRoundLabel}
            </span>
            {pick && (
              <span className="text-[11px] text-slate-400">
                {pick.total_draws_checked.toLocaleString()}회 전체 기준
              </span>
            )}
          </div>
          {pick && (
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-900 text-emerald-300 border border-slate-800">
              {pick.plain_summary.popularity_label.split(' ')[0]}
            </span>
          )}
        </div>

        {/* 6 Large Lotto Balls */}
        <div className="py-2 sm:py-3">
          {error ? (
            <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-4 text-xs text-rose-200 text-center">
              {error}
            </div>
          ) : pick ? (
            <div className="flex items-center justify-center gap-2 sm:gap-3">
              {pick.game.numbers.map((num) => (
                <LottoBall key={num} number={num} size="lg" />
              ))}
            </div>
          ) : (
            <div className="h-11 flex items-center justify-center text-xs text-slate-400">
              오늘의 1조합을 준비하고 있어요...
            </div>
          )}
        </div>

        {/* Plain-Korean 2 Key Metrics */}
        {pick && (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-1">
              <div className="text-[11px] text-slate-400">1등 예상 실수령액 (세후)</div>
              <div className="text-lg sm:text-xl font-bold text-white tracking-tight">
                약 {formatKrwEok(pick.plain_summary.estimated_net_rank1_krw)}
              </div>
              <div className="text-[11px] text-emerald-400">
                인기 조합 대비 약 {pick.plain_summary.defense_multiple}배 방어
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-1">
              <div className="text-[11px] text-slate-400">1,000원당 기대 가치</div>
              <div className="text-lg sm:text-xl font-bold text-sky-300 font-mono tracking-tight">
                {pick.plain_summary.ev_gross_per_1000.toFixed(0)}원
              </div>
              <div className="text-[11px] text-slate-400">
                자동 평균(500원) 대비{' '}
                <span
                  className={
                    pick.plain_summary.ev_vs_uniform_pct >= 0
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {pick.plain_summary.ev_vs_uniform_pct >= 0 ? '+' : ''}
                  {pick.plain_summary.ev_vs_uniform_pct.toFixed(0)}%
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Easy Summary Pills */}
        {pick && (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {pick.plain_summary.highlights.map((tag) => (
              <span
                key={tag}
                className="px-2.5 py-1 rounded-full text-[11px] bg-slate-900 border border-slate-800 text-slate-300"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Primary Big Action Button */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => void generatePick(options, true)}
            className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-2xl text-sm sm:text-base font-bold bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60 text-slate-950 transition-all shadow-lg shadow-emerald-500/20"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            새 번호 1조합 뽑기
          </button>

          {/* Compact Secondary Actions */}
          {pick && (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handleCopy(pick.game.numbers, 'current')}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors"
              >
                {copiedKey === 'current' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">복사됨</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    번호 복사
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => onInspectCombo(pick.game.numbers)}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors"
              >
                <Microscope className="w-3.5 h-3.5 text-sky-400" />
                자세히 진단
              </button>

              <button
                type="button"
                onClick={onOpenCustomStudio}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 transition-colors"
              >
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                커스텀 조절
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Simple Toggleable Recipe Checklist */}
      <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white">적용 중인 간편 레시피</h2>
          <span className="text-[11px] text-slate-400">눌러서 켜고 끌 수 있어요</span>
        </div>

        <div className="space-y-2">
          {RECIPE_ITEMS.map((item) => {
            const active = options[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleOption(item.key)}
                className={[
                  'w-full text-left rounded-xl p-3 border transition-all flex items-start gap-3',
                  active
                    ? 'bg-slate-950/90 border-emerald-500/35'
                    : 'bg-slate-950/40 border-slate-800/80 opacity-65 hover:opacity-90',
                ].join(' ')}
              >
                <span
                  className={[
                    'mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-colors',
                    active
                      ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                      : 'bg-slate-900 border-slate-700 text-transparent',
                  ].join(' ')}
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </span>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs sm:text-sm font-semibold text-white">
                      {item.title}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        active
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {active ? '적용 중' : '꺼짐'}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
                    {item.description(pick)}
                  </p>

                  {/* Show exact excluded numbers for recent consecutive/repeat filter */}
                  {item.key === 'exclude_recent_repeat' && pick && (
                    <div className="pt-1 flex flex-wrap items-center gap-1.5">
                      {pick.recent3_repeat_numbers.length > 0 ? (
                        <>
                          <span className="text-[11px] text-slate-400">
                            {active ? '이번 주 자동 제외:' : '제외 대상 번호:'}
                          </span>
                          {pick.recent3_repeat_numbers.map((num) => {
                            const isStreak = pick.consecutive_streak_numbers.includes(num);
                            return (
                              <span
                                key={num}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-amber-500/15 text-amber-200 border border-amber-500/30"
                              >
                                {num}번{isStreak ? ' (2회 연속)' : ' (최근 3회 2번)'}
                              </span>
                            );
                          })}
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          최근 3회 안에 반복 출현한 번호가 없어요.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Session Pick History (up to 5 previous picks) */}
      {history.length > 0 && (
        <section className="rounded-2xl bg-slate-900/60 border border-slate-800/80 p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-300 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-sky-400" />
              방금 뽑았던 조합 ({history.length})
            </span>
            <button
              type="button"
              onClick={() => setHistory([])}
              className="text-[11px] text-slate-500 hover:text-slate-300"
            >
              지우기
            </button>
          </div>
          <div className="space-y-2">
            {history.map((item, idx) => {
              const rowKey = `hist-${idx}-${item.game.numbers.join('-')}`;
              return (
                <div
                  key={rowKey}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/70 border border-slate-800/80 px-3 py-2"
                >
                  <div className="flex items-center gap-1.5">
                    {item.game.numbers.map((n) => (
                      <LottoBall key={n} number={n} size="xs" />
                    ))}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-emerald-300 font-medium hidden sm:inline">
                      세후 약 {formatKrwEok(item.plain_summary.estimated_net_rank1_krw)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.game.numbers, rowKey)}
                      className="px-2 py-1 rounded-lg text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      {copiedKey === rowKey ? '복사됨' : '복사'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Friendly Scientific Honesty Note (Guardrail #1) */}
      <div className="rounded-xl bg-slate-900/50 border border-slate-800/70 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <p>
          어떤 번호를 골라도 1등 당첨 확률은{' '}
          <strong className="text-amber-300 font-mono">1 / 8,145,060</strong>으로 같아요. 이 간편
          레시피는 역대 중복·최근 반복 번호를 걸러내고, 사람들이 몰리는 패턴을 피해 당첨 시{' '}
          <strong className="text-slate-200">세후 실수령액</strong>을 방어하는 데 집중합니다.
        </p>
      </div>
    </div>
  );
};

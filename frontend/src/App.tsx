import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles, Sliders, Grid3X3, FlaskConical } from 'lucide-react';
import type { OverviewResponse, SyncResponse } from './types';
import {
  fetchOverview,
  getActiveDataMode,
  getStaticDatasetInfo,
  reloadStaticDataset,
  triggerSync,
  type DataMode,
} from './api';
import { RandomnessBanner } from './components/RandomnessBanner';
import { SimpleRecipePanel } from './components/SimpleRecipePanel';
import { WeightStudio } from './components/WeightStudio';
import { BallHeatmap } from './components/BallHeatmap';
import { FilterAnatomy } from './components/FilterAnatomy';
import { BacktestPanel } from './components/BacktestPanel';

type ActiveTab = 'simple' | 'studio' | 'anatomy' | 'backtest';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simple');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [dataMode, setDataMode] = useState<DataMode>(getActiveDataMode());
  const [datasetUpdatedAt, setDatasetUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    type: 'success' | 'error';
    message: string;
    detail?: SyncResponse;
  } | null>(null);

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([9, 18, 29, 36, 41, 44]);

  useEffect(() => {
    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchOverview();
      setOverview(data);
      const mode = getActiveDataMode();
      setDataMode(mode);
      if (mode === 'static') {
        setDatasetUpdatedAt(getStaticDatasetInfo().updated_at);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '데이터를 불러올 수 없습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSync = async (mode: 'latest' | 'full') => {
    setSyncing(true);
    setSyncStatus(null);
    try {
      const res = await triggerSync(mode);
      const fallbackNote = res.fallback_triggered
        ? ' (selectPstLt645InfoNew.do 폴백 적용)'
        : '';
      setSyncStatus({
        type: 'success',
        message: `동기화 완료: ${res.upserted_count}개 회차 갱신 · 최신 제${res.latest_round}회 · DB 누적 ${res.total_draws_in_db}회${fallbackNote}`,
        detail: res,
      });
      await loadOverview();
    } catch (err) {
      setSyncStatus({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : '동행복권 API 동기화에 실패했습니다. 오프라인 시드 데이터를 유지합니다.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleReloadStatic = async () => {
    setSyncing(true);
    setSyncStatus(null);
    try {
      const data = await reloadStaticDataset();
      setOverview(data);
      setDataMode('static');
      const meta = getStaticDatasetInfo();
      setDatasetUpdatedAt(meta.updated_at);
      setSyncStatus({
        type: 'success',
        message: `최신 데이터를 다시 불러왔습니다 · 최신 제${data.latest_draw?.round_no ?? '-'}회 · 누적 ${data.total_draws.toLocaleString()}회차`,
      });
    } catch (err) {
      setSyncStatus({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : '최신 데이터 새로고침에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleToggleNumber = (num: number) => {
    setSelectedNumbers((prev) => {
      if (prev.includes(num)) {
        return prev.filter((x) => x !== num);
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), num].sort((a, b) => a - b);
      }
      return [...prev, num].sort((a, b) => a - b);
    });
  };

  const handleInspectCombo = (numbers: number[]) => {
    setSelectedNumbers([...numbers].sort((a, b) => a - b));
    setActiveTab('anatomy');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading && !overview) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="text-base font-bold text-white">Lotto 6/45 Science &amp; EV Optimizer</div>
          <div className="text-xs text-slate-400">통계 엔진과 전체 회차 데이터를 불러오는 중입니다...</div>
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl bg-slate-900 border border-rose-800/60 p-6 space-y-3 text-center">
          <div className="text-sm font-bold text-rose-300">데이터 로드 오류</div>
          <div className="text-xs text-slate-400">{error ?? '알 수 없는 오류'}</div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white"
          >
            다시 시도
          </button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: ActiveTab; label: string; mobileLabel: string; icon: React.ReactNode }> = [
    {
      id: 'simple',
      label: '간편 1조합 추천',
      mobileLabel: '간편 추천',
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'studio',
      label: '커스텀 가중치 스튜디오',
      mobileLabel: '커스텀',
      icon: <Sliders className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'anatomy',
      label: '45개 번호 해부 & 내 번호 진단',
      mobileLabel: '번호 진단',
      icon: <Grid3X3 className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'backtest',
      label: '전 회차 백테스트 & 필터 진실',
      mobileLabel: '백테스트',
      icon: <FlaskConical className="w-4 h-4 shrink-0" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col safe-area-bottom">
      <RandomnessBanner
        overview={overview}
        dataMode={dataMode}
        datasetUpdatedAt={datasetUpdatedAt}
        compact={activeTab === 'simple'}
        syncing={syncing}
        syncStatus={syncStatus}
        canInstallPwa={installPrompt !== null}
        onSync={(mode) => void handleSync(mode)}
        onReloadStatic={() => void handleReloadStatic()}
        onInstallPwa={() => void handleInstallPwa()}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 sm:space-y-6">
        {/* Primary Navigation Tabs */}
        <nav
          aria-label="대시보드 탭"
          className="grid grid-cols-4 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 border-b border-slate-800 pb-3"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            const isSimple = tab.id === 'simple';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'inline-flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-1 sm:gap-2 px-1.5 sm:px-4 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-sm font-semibold transition-all border',
                  active
                    ? isSimple
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200 shadow-sm'
                      : 'bg-sky-500/15 border-sky-400/60 text-sky-200 shadow-sm'
                    : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700',
                ].join(' ')}
              >
                {tab.icon}
                <span className="sm:hidden truncate max-w-full">{tab.mobileLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Tab Views */}
        {activeTab === 'simple' && (
          <SimpleRecipePanel
            onInspectCombo={handleInspectCombo}
            onOpenCustomStudio={() => setActiveTab('studio')}
          />
        )}

        {activeTab === 'studio' && (
          <WeightStudio models={overview.models} onInspectCombo={handleInspectCombo} />
        )}

        {activeTab === 'anatomy' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
            <div className="xl:col-span-6">
              <BallHeatmap
                balls={overview.balls}
                selectedNumbers={selectedNumbers}
                onToggleNumber={handleToggleNumber}
                onSetNumbers={setSelectedNumbers}
              />
            </div>
            <div className="xl:col-span-6">
              <FilterAnatomy selectedNumbers={selectedNumbers} />
            </div>
          </div>
        )}

        {activeTab === 'backtest' && (
          <BacktestPanel
            filterDistributions={overview.filter_distributions}
            notableRounds={overview.notable_rounds}
          />
        )}
      </main>

      <footer className="border-t border-slate-900 px-4 py-4 text-center text-[11px] text-slate-500 space-y-1">
        <div>
          Lotto 6/45 Science &amp; EV Optimizer · 모든 조합의 당첨 확률은 1/8,145,060으로 동일하며,
          복권은 오락 목적으로만 이용하시기 바랍니다.
        </div>
        {dataMode === 'static' && (
          <div className="text-slate-600">
            모바일 브라우저 메뉴에서 &ldquo;홈 화면에 추가&rdquo;를 선택하면 앱처럼 바로 실행할 수 있습니다.
          </div>
        )}
      </footer>
    </div>
  );
}

export default App;

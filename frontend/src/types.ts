export interface DrawRecord {
  round_no: number;
  draw_date: string;
  n1: number;
  n2: number;
  n3: number;
  n4: number;
  n5: number;
  n6: number;
  numbers: number[];
  bonus: number;
  rank1_winners: number;
  rank1_prize: number;
  rank1_total_prize: number;
  rank2_winners?: number;
  rank2_prize?: number;
  rank3_winners?: number;
  rank3_prize?: number;
  auto_winners: number;
  manual_winners: number;
  semi_auto_winners: number;
  total_sales: number;
  data_source: string;
}

export interface ChiSquareResult {
  total_draws: number;
  df: number;
  statistic: number;
  p_value: number;
  critical_value_005: number;
  is_consistent_with_uniform: boolean;
  expected_per_ball: number;
  theoretical_rank1_probability: number;
  total_combinations: number;
  verdict: string;
}

export interface BallStat {
  number: number;
  count: number;
  expected: number;
  frequency_pct: number;
  z_score: number;
  gap: number;
  last_seen_round: number | null;
  row: number;
  col: number;
  is_birthday_zone: boolean;
  ev_score: number;
}

export interface FactorWeights {
  bayesian_dirichlet: number;
  ewma_hot: number;
  cold_reversion: number;
  cooccurrence_markov: number;
  ev_anti_popularity: number;
}

export interface ModelMeta {
  key: string;
  name: string;
  short_name: string;
  grade: string;
  description: string;
  weights: FactorWeights;
}

export interface FilterDistributions {
  total_combinations: number;
  empirical_draws: number;
  ac_distribution: Array<{
    ac: number;
    theoretical_pct: number;
    empirical_pct: number;
    theoretical_count: number;
    empirical_count: number;
  }>;
  odd_even_distribution: Array<{
    label: string;
    odd: number;
    theoretical_pct: number;
    empirical_pct: number;
  }>;
  carryover_distribution: Array<{
    carryover: number;
    label: string;
    theoretical_pct: number;
    empirical_pct: number;
  }>;
  highlights: {
    ac_3_to_5_theoretical_pct: number;
    ac_7_to_10_theoretical_pct: number;
    ac_7_to_10_empirical_pct: number;
    has_consecutive_theoretical_pct: number;
    has_consecutive_empirical_pct: number;
    sum_100_175_theoretical_pct: number;
    sum_100_175_empirical_pct: number;
  };
}

export interface NotableRound {
  round_no: number;
  draw_date: string;
  numbers: number[];
  rank1_winners: number;
  auto_winners: number;
  manual_winners: number;
  rank1_prize: number;
  rank1_net_prize: number;
}

export interface OverviewResponse {
  total_draws: number;
  first_round: number | null;
  latest_draw: DrawRecord | null;
  data_sources: Record<string, number>;
  chi_square: ChiSquareResult;
  balls: BallStat[];
  recent_52_summary: {
    rounds_count: number;
    avg_weekly_sales_krw: number;
    avg_rank1_prize_krw: number;
    avg_rank1_net_krw: number;
    median_rank1_prize_krw: number;
    avg_rank1_winners: number;
  };
  win_type_ratio: {
    auto_winners: number;
    manual_winners: number;
    semi_auto_winners: number;
    auto_pct: number;
    manual_pct: number;
    semi_auto_pct: number;
  };
  popularity_model: {
    ridge_fitted: boolean;
    train_samples: number;
    empirical_auto_share: number;
    empirical_weekly_sales_krw: number;
    coefficients: Record<string, number>;
  };
  filter_distributions: FilterDistributions;
  notable_rounds: NotableRound[];
  models: ModelMeta[];
}

export interface ComboStructure {
  numbers: number[];
  total_sum: number;
  sum_in_common_band: boolean;
  sum_z_score: number;
  odd_count: number;
  even_count: number;
  odd_even_label: string;
  low_count: number;
  high_count: number;
  low_high_label: string;
  ac_value: number;
  ac_theoretical_pct: number;
  consecutive_pairs: number;
  carryover_count: number;
  birthday_count: number;
  high_above_31_count: number;
  birthday_ratio_pct: number;
  ending_digit_max_repeat: number;
  lucky_mult7_count: number;
  slip_coordinates: Array<{ number: number; row: number; col: number }>;
  slip_unique_rows: number;
  slip_unique_cols: number;
  slip_max_in_row: number;
  slip_max_in_col: number;
  slip_max_in_diagonal: number;
  slip_dispersion_score: number;
}

export interface PopularityResult {
  manual_mult: number;
  heuristic_mult: number;
  ridge_mult: number | null;
  ridge_fitted: boolean;
  ridge_samples: number;
  popularity_tier: string;
  recent5_max_overlap: number;
  factors: Array<{
    tag: string;
    direction: 'popular_penalty' | 'anti_popular_bonus' | 'neutral';
    detail: string;
  }>;
}

export interface EvResult {
  theoretical_rank1_probability: number;
  theoretical_rank1_odds_label: string;
  manual_mult: number;
  alpha: number;
  auto_share: number;
  weekly_sales_krw: number;
  rank1_pool_krw: number;
  expected_rank1_cowinners: number;
  expected_rank1_gross_krw: number;
  expected_rank1_tax_krw: number;
  expected_rank1_net_krw: number;
  expected_rank2_gross_krw: number;
  expected_rank3_gross_krw: number;
  ev_gross_per_1000: number;
  ev_net_per_1000: number;
  uniform_baseline_ev_gross: number;
  ev_vs_uniform_pct: number;
}

export interface HistoricalMatch {
  max_match_count: number;
  best_round_no: number | null;
  best_draw_date: string | null;
  best_draw_numbers: number[];
  matched_numbers: number[];
  matched_5_or_more_rounds: number[];
}

export interface RecommendedGame {
  game_index: number;
  numbers: number[];
  structure: ComboStructure;
  popularity: PopularityResult;
  ev: EvResult;
  best_historical_match: HistoricalMatch;
}

export interface StrategyResult {
  strategy_key: string;
  strategy_name: string;
  strategy_grade: string;
  strategy_description: string;
  normalized_weights: FactorWeights;
  rejection_sampling_applied: boolean;
  candidate_pool_size: number;
  summary: {
    theoretical_rank1_odds_label: string;
    avg_alpha: number;
    avg_ev_gross_per_1000: number;
    avg_ev_net_per_1000: number;
    avg_ev_vs_uniform_pct: number;
    avg_expected_rank1_gross_krw: number;
    avg_expected_rank1_net_krw: number;
  };
  ball_weights: Array<{
    number: number;
    combined_score: number;
    baseline: number;
    bayesian_dirichlet: number;
    ewma_hot: number;
    cold_reversion: number;
    cooccurrence_markov: number;
    ev_anti_popularity: number;
  }>;
  games: RecommendedGame[];
}

export interface CompareResponse {
  strategy_a: StrategyResult;
  strategy_b: StrategyResult;
  ball_comparison: Array<{
    number: number;
    score_a: number;
    score_b: number;
    delta_b_minus_a: number;
    baseline: number;
  }>;
  comparison_delta: {
    ev_gross_diff_b_minus_a: number;
    rank1_net_diff_b_minus_a: number;
    alpha_diff_b_minus_a: number;
  };
}

export interface AnalyzeComboResponse {
  numbers: number[];
  theoretical_rank1_odds: string;
  structure: ComboStructure;
  popularity: PopularityResult;
  ev: EvResult;
  best_historical_match: HistoricalMatch;
}

export interface BacktestStrategyRow {
  key: string;
  name: string;
  short_name: string;
  grade: string;
  total_games: number;
  matches_3: number;
  matches_4: number;
  matches_5: number;
  matches_5_bonus: number;
  matches_6: number;
  avg_matches: number;
  avg_matches_diff_from_theory: number;
  total_cost_krw: number;
  total_payout_krw: number;
  roi_pct: number;
  avg_alpha: number;
  avg_ev_gross_per_1000: number;
  avg_expected_rank1_net_krw: number;
}

export interface BacktestResponse {
  evaluated_rounds: number;
  initial_train_rounds: number;
  start_round_requested: number;
  first_evaluated_round: number | null;
  last_evaluated_round: number | null;
  games_per_round: number;
  theoretical_avg_matches: number;
  leakage_check_passed: boolean;
  cached?: boolean;
  strategies: BacktestStrategyRow[];
}

export interface SyncResponse {
  mode: string;
  strategy_used: string;
  fallback_triggered: boolean;
  fetched_count: number;
  upserted_count: number;
  total_draws_in_db: number;
  latest_round: number | null;
  warnings: string[];
}

export interface SimpleRecipeOptions {
  exclude_past_overlap: boolean;
  exclude_recent_repeat: boolean;
  avoid_crowded_patterns: boolean;
  balanced_structure: boolean;
}

export interface SimplePickResponse {
  game: RecommendedGame;
  options: SimpleRecipeOptions;
  excluded_numbers: number[];
  consecutive_streak_numbers: number[];
  recent3_repeat_numbers: number[];
  total_draws_checked: number;
  latest_round: number | null;
  candidate_pool_size: number;
  passed_filter_count: number;
  plain_summary: {
    estimated_net_rank1_krw: number;
    crowded_reference_net_krw: number;
    defense_multiple: number;
    ev_gross_per_1000: number;
    ev_vs_uniform_pct: number;
    popularity_label: string;
    highlights: string[];
  };
}

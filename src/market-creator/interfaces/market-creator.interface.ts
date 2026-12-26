export const MARKET_CREATOR_PIPELINE = 'MARKET_CREATOR_PIPELINE';
export const FIXTURE_INGESTION_STAGE = 'FIXTURE_INGESTION_STAGE';
export const INTEREST_SCORER_STAGE = 'INTEREST_SCORER_STAGE';
export const MARKET_CREATION_STAGE = 'MARKET_CREATION_STAGE';

export type MarketCreatorTrigger = 'cron' | 'manual';

export interface MarketCreatorFixture {
  fixtureKey: string;
  leagueId?: number | string;
  leagueName?: string;
  homeTeam?: string;
  awayTeam?: string;
  kickoffUtc: string;
  [key: string]: unknown;
}

export interface ScoredMarketFixture {
  fixture: MarketCreatorFixture;
  interestScore: number;
}

export interface MarketCreatorRunItemResult {
  fixtureKey: string;
  marketId?: string;
  reason?: string;
  error?: string;
  interestScore?: number;
}

export interface MarketCreatorPipelineResult {
  ingestedCount: number;
  scoredCount: number;
  created: MarketCreatorRunItemResult[];
  skipped: MarketCreatorRunItemResult[];
  failed: MarketCreatorRunItemResult[];
}

export interface MarketCreatorRunReport extends MarketCreatorPipelineResult {
  runId: string;
  trigger: MarketCreatorTrigger;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  horizonHours: number;
}

export interface MarketCreatorPipeline {
  run(horizonHours: number): Promise<MarketCreatorPipelineResult>;
}

export interface FixtureIngestionStage {
  ingestUpcoming(horizonHours: number): Promise<MarketCreatorFixture[]> | MarketCreatorFixture[];
}

export interface InterestScorerStage {
  rank(fixtures: MarketCreatorFixture[]): Promise<ScoredMarketFixture[]> | ScoredMarketFixture[];
}

export interface MarketCreationStage {
  createMarkets(
    candidates: ScoredMarketFixture[],
  ): Promise<Pick<MarketCreatorPipelineResult, 'created' | 'skipped' | 'failed'>>;
}

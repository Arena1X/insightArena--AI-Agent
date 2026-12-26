import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  FIXTURE_INGESTION_STAGE,
  FixtureIngestionStage,
  INTEREST_SCORER_STAGE,
  InterestScorerStage,
  MARKET_CREATION_STAGE,
  MarketCreationStage,
  MarketCreatorPipeline,
  MarketCreatorPipelineResult,
  ScoredMarketFixture,
} from './interfaces/market-creator.interface';

/**
 * Orchestrates the market creation pipeline stages:
 *   ingest (within horizon) -> score/rank -> create
 *
 * Each stage can be supplied independently via DI tokens as upstream
 * market-creator services are wired into the module.
 */
@Injectable()
export class MarketCreatorPipelineService implements MarketCreatorPipeline {
  constructor(
    @Optional()
    @Inject(FIXTURE_INGESTION_STAGE)
    private readonly ingestionStage?: FixtureIngestionStage,
    @Optional()
    @Inject(INTEREST_SCORER_STAGE)
    private readonly scorerStage?: InterestScorerStage,
    @Optional()
    @Inject(MARKET_CREATION_STAGE)
    private readonly creationStage?: MarketCreationStage,
  ) {}

  async run(horizonHours: number): Promise<MarketCreatorPipelineResult> {
    const fixtures = this.ingestionStage
      ? await this.ingestionStage.ingestUpcoming(horizonHours)
      : [];

    const scored: ScoredMarketFixture[] = this.scorerStage
      ? await this.scorerStage.rank(fixtures)
      : fixtures.map((fixture) => ({ fixture, interestScore: 0 }));

    const creationResult = this.creationStage
      ? await this.creationStage.createMarkets(scored)
      : { created: [], skipped: [], failed: [] };

    return {
      ingestedCount: fixtures.length,
      scoredCount: scored.length,
      created: creationResult.created,
      skipped: creationResult.skipped,
      failed: creationResult.failed,
    };
  }
}

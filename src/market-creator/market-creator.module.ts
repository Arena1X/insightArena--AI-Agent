import { Module } from '@nestjs/common';
import { MarketCreatorAdminGuard } from './guards/market-creator-admin.guard';
import { MARKET_CREATOR_PIPELINE } from './interfaces/market-creator.interface';
import { MarketCreatorController } from './market-creator.controller';
import { MarketCreatorPipelineService } from './market-creator.pipeline';
import { MarketCreatorScheduler } from './market-creator.scheduler';

@Module({
  controllers: [MarketCreatorController],
  providers: [
    MarketCreatorAdminGuard,
    MarketCreatorPipelineService,
    {
      provide: MARKET_CREATOR_PIPELINE,
      useExisting: MarketCreatorPipelineService,
    },
    MarketCreatorScheduler,
  ],
  exports: [MarketCreatorScheduler, MarketCreatorPipelineService, MARKET_CREATOR_PIPELINE],
})
export class MarketCreatorModule {}

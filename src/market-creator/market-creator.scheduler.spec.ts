import { ConflictException, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FIXTURE_INGESTION_STAGE,
  INTEREST_SCORER_STAGE,
  MARKET_CREATION_STAGE,
  MARKET_CREATOR_PIPELINE,
  MarketCreatorPipeline,
  MarketCreatorPipelineResult,
} from './interfaces/market-creator.interface';
import { MarketCreatorModule } from './market-creator.module';
import { MarketCreatorPipelineService } from './market-creator.pipeline';
import {
  DEFAULT_MARKET_CREATOR_CRON,
  DEFAULT_MARKET_HORIZON_HOURS,
  MARKET_CREATOR_CRON_JOB_NAME,
  MarketCreatorScheduler,
} from './market-creator.scheduler';

const samplePipelineResult: MarketCreatorPipelineResult = {
  ingestedCount: 3,
  scoredCount: 2,
  created: [{ fixtureKey: '39-42-49-2026-08-15', marketId: 'mkt_1', interestScore: 88 }],
  skipped: [{ fixtureKey: '39-50-51-2026-08-16', reason: 'below-threshold', interestScore: 25 }],
  failed: [],
};

describe('MarketCreatorScheduler', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('uses default cron (0 7 * * *) and horizon (72h) when env vars are unset', () => {
    delete process.env.MARKET_CREATOR_CRON;
    delete process.env.MARKET_HORIZON_HOURS;

    const pipeline: MarketCreatorPipeline = {
      run: jest.fn().mockResolvedValue(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline);

    expect(scheduler.getCronExpression()).toBe(DEFAULT_MARKET_CREATOR_CRON);
    expect(scheduler.getHorizonHours()).toBe(DEFAULT_MARKET_HORIZON_HOURS);
  });

  it('reads MARKET_CREATOR_CRON and MARKET_HORIZON_HOURS from ConfigService', () => {
    const configService = new ConfigService({
      MARKET_CREATOR_CRON: '*/15 * * * *',
      MARKET_HORIZON_HOURS: '48',
    });
    const pipeline: MarketCreatorPipeline = {
      run: jest.fn().mockResolvedValue(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline, configService);

    expect(scheduler.getCronExpression()).toBe('*/15 * * * *');
    expect(scheduler.getHorizonHours()).toBe(48);
  });

  it('falls back to default horizon (72h) when MARKET_HORIZON_HOURS is invalid', () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const configService = new ConfigService({
      MARKET_HORIZON_HOURS: '-5',
    });
    const pipeline: MarketCreatorPipeline = {
      run: jest.fn().mockResolvedValue(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline, configService);

    expect(scheduler.getHorizonHours()).toBe(DEFAULT_MARKET_HORIZON_HOURS);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid MARKET_HORIZON_HOURS'));
  });

  it('registers cron job with SchedulerRegistry and applies MARKET_CREATOR_CRON override on bootstrap', async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ MARKET_CREATOR_CRON: '30 6 * * *', MARKET_HORIZON_HOURS: '96' })],
        }),
        ScheduleModule.forRoot(),
        MarketCreatorModule,
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      const registry = moduleRef.get(SchedulerRegistry);
      const scheduler = moduleRef.get(MarketCreatorScheduler);
      const job = registry.getCronJob(MARKET_CREATOR_CRON_JOB_NAME) as any;

      expect(job).toBeDefined();
      expect(String(job.cronTime.source)).toBe('30 6 * * *');
      expect(scheduler.getHorizonHours()).toBe(96);
    } finally {
      await app.close();
    }
  });

  it('runs the full pipeline with configured horizon and logs the run report', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const configService = new ConfigService({ MARKET_HORIZON_HOURS: '72' });
    const pipeline: MarketCreatorPipeline = {
      run: jest.fn().mockResolvedValue(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline, configService);

    const report = await scheduler.handleScheduledRun();

    expect(pipeline.run).toHaveBeenCalledWith(72);
    expect(report).not.toBeNull();
    expect(report).toMatchObject({
      trigger: 'cron',
      horizonHours: 72,
      ingestedCount: 3,
      scoredCount: 2,
      created: samplePipelineResult.created,
      skipped: samplePipelineResult.skipped,
      failed: [],
    });
    expect(report?.runId).toBeDefined();
    expect(scheduler.isRunning()).toBe(false);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Market creation run report:'));
  });

  it('prevents overlapping manual runs with 409 ConflictException and releases lock afterwards', async () => {
    let resolveRun!: (value: MarketCreatorPipelineResult) => void;
    const deferred = new Promise<MarketCreatorPipelineResult>((resolve) => {
      resolveRun = resolve;
    });

    const pipeline: MarketCreatorPipeline = {
      run: jest.fn().mockReturnValueOnce(deferred).mockResolvedValueOnce(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline);

    const firstRun = scheduler.triggerManualRun();
    expect(scheduler.isRunning()).toBe(true);

    await expect(scheduler.triggerManualRun()).rejects.toThrow(ConflictException);

    // Scheduled run should also skip while locked
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const skippedCron = await scheduler.handleScheduledRun();
    expect(skippedCron).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('already in progress'));

    resolveRun(samplePipelineResult);
    const firstReport = await firstRun;
    expect(firstReport.trigger).toBe('manual');
    expect(scheduler.isRunning()).toBe(false);

    // Subsequent run succeeds after lock release
    const secondReport = await scheduler.triggerManualRun();
    expect(secondReport.trigger).toBe('manual');
    expect(pipeline.run).toHaveBeenCalledTimes(2);
  });

  it('releases the run-lock even when the pipeline throws', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const pipeline: MarketCreatorPipeline = {
      run: jest
        .fn()
        .mockRejectedValueOnce(new Error('backend unavailable'))
        .mockResolvedValueOnce(samplePipelineResult),
    };
    const scheduler = new MarketCreatorScheduler(pipeline);

    await expect(scheduler.triggerManualRun()).rejects.toThrow('backend unavailable');
    expect(scheduler.isRunning()).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('backend unavailable'));

    const nextReport = await scheduler.triggerManualRun();
    expect(nextReport.created).toHaveLength(1);
  });

  it('orchestrates ingest -> score -> create stages via MarketCreatorPipelineService', async () => {
    const fixture = {
      fixtureKey: '39-42-49-2026-08-15',
      leagueId: 39,
      homeTeam: 'Arsenal',
      awayTeam: 'Chelsea',
      kickoffUtc: '2026-08-15T15:00:00.000Z',
    };
    const ingestionStage = { ingestUpcoming: jest.fn().mockResolvedValue([fixture]) };
    const scorerStage = {
      rank: jest.fn().mockResolvedValue([{ fixture, interestScore: 92 }]),
    };
    const creationStage = {
      createMarkets: jest.fn().mockResolvedValue({
        created: [{ fixtureKey: fixture.fixtureKey, marketId: 'mkt_99', interestScore: 92 }],
        skipped: [],
        failed: [],
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        MarketCreatorPipelineService,
        { provide: FIXTURE_INGESTION_STAGE, useValue: ingestionStage },
        { provide: INTEREST_SCORER_STAGE, useValue: scorerStage },
        { provide: MARKET_CREATION_STAGE, useValue: creationStage },
        { provide: MARKET_CREATOR_PIPELINE, useExisting: MarketCreatorPipelineService },
        MarketCreatorScheduler,
      ],
    }).compile();

    const scheduler = moduleRef.get(MarketCreatorScheduler);
    const report = await scheduler.triggerManualRun();

    expect(ingestionStage.ingestUpcoming).toHaveBeenCalledWith(72);
    expect(scorerStage.rank).toHaveBeenCalledWith([fixture]);
    expect(creationStage.createMarkets).toHaveBeenCalledWith([{ fixture, interestScore: 92 }]);
    expect(report.created).toEqual([
      { fixtureKey: fixture.fixtureKey, marketId: 'mkt_99', interestScore: 92 },
    ]);
  });
});

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, SchedulerRegistry } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import * as path from 'path';
import {
  MARKET_CREATOR_PIPELINE,
  MarketCreatorPipeline,
  MarketCreatorRunReport,
  MarketCreatorTrigger,
} from './interfaces/market-creator.interface';

export const DEFAULT_MARKET_CREATOR_CRON = '0 7 * * *';
export const DEFAULT_MARKET_HORIZON_HOURS = 72;
export const MARKET_CREATOR_CRON_JOB_NAME = 'market-creator-scheduled-run';

interface CronTimeConstructor {
  new (source: string): unknown;
}

interface CronModule {
  CronTime: CronTimeConstructor;
}

@Injectable()
export class MarketCreatorScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(MarketCreatorScheduler.name);
  private running = false;

  constructor(
    @Inject(MARKET_CREATOR_PIPELINE)
    private readonly pipeline: MarketCreatorPipeline,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly schedulerRegistry?: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    const cronExpression = this.getCronExpression();
    this.syncCronSchedule(cronExpression);
    this.logger.log(
      `MarketCreatorScheduler initialized (cron="${cronExpression}", horizonHours=${this.getHorizonHours()})`,
    );
  }

  getCronExpression(): string {
    const configured =
      this.configService?.get<string>('MARKET_CREATOR_CRON') ?? process.env.MARKET_CREATOR_CRON;
    const trimmed = configured?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_MARKET_CREATOR_CRON;
  }

  getHorizonHours(): number {
    const raw =
      this.configService?.get<string | number>('MARKET_HORIZON_HOURS') ??
      process.env.MARKET_HORIZON_HOURS;

    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return DEFAULT_MARKET_HORIZON_HOURS;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      this.logger.warn(
        `Invalid MARKET_HORIZON_HOURS="${String(
          raw,
        )}"; falling back to ${DEFAULT_MARKET_HORIZON_HOURS}h`,
      );
      return DEFAULT_MARKET_HORIZON_HOURS;
    }

    return parsed;
  }

  isRunning(): boolean {
    return this.running;
  }

  @Cron(process.env.MARKET_CREATOR_CRON || DEFAULT_MARKET_CREATOR_CRON, {
    name: MARKET_CREATOR_CRON_JOB_NAME,
    unrefTimeout: true,
  })
  async handleScheduledRun(): Promise<MarketCreatorRunReport | null> {
    if (this.running) {
      this.logger.warn(
        'Scheduled market creation run skipped: another run is already in progress.',
      );
      return null;
    }

    try {
      return await this.executeRun('cron');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Scheduled market creation run failed: ${message}`);
      return null;
    }
  }

  async triggerManualRun(): Promise<MarketCreatorRunReport> {
    if (this.running) {
      throw new ConflictException('A market creation run is already in progress.');
    }

    return this.executeRun('manual');
  }

  private async executeRun(trigger: MarketCreatorTrigger): Promise<MarketCreatorRunReport> {
    // Acquire in-memory lock synchronously before any await to prevent overlapping runs.
    this.running = true;

    const runId = randomUUID();
    const horizonHours = this.getHorizonHours();
    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();

    try {
      const pipelineResult = await this.pipeline.run(horizonHours);
      const endMs = Date.now();

      const report: MarketCreatorRunReport = {
        runId,
        trigger,
        startedAt,
        completedAt: new Date(endMs).toISOString(),
        durationMs: endMs - startMs,
        horizonHours,
        ingestedCount: pipelineResult.ingestedCount,
        scoredCount: pipelineResult.scoredCount,
        created: pipelineResult.created,
        skipped: pipelineResult.skipped,
        failed: pipelineResult.failed,
      };

      this.logger.log(`Market creation run report: ${JSON.stringify(report)}`);
      return report;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Market creation run ${runId} (trigger=${trigger}, horizonHours=${horizonHours}) failed: ${message}`,
      );
      throw error;
    } finally {
      this.running = false;
    }
  }

  private syncCronSchedule(cronExpression: string): void {
    if (!this.schedulerRegistry) {
      return;
    }

    let job: any;
    try {
      job = this.schedulerRegistry.getCronJob(MARKET_CREATOR_CRON_JOB_NAME);
    } catch {
      return;
    }

    const currentSource = String(job?.cronTime?.source ?? '');
    if (currentSource === cronExpression) {
      return;
    }

    try {
      const schedulePkgDir = path.dirname(require.resolve('@nestjs/schedule/package.json'));
      const cronModulePath = require.resolve('cron', { paths: [schedulePkgDir] });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { CronTime } = require(cronModulePath) as CronModule;

      job.stop();
      job.setTime(new CronTime(cronExpression));
      job.start();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to apply MARKET_CREATOR_CRON="${cronExpression}"; keeping "${currentSource}": ${message}`,
      );
    }
  }
}

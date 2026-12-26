import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { ApiExceptionFilter } from '../common/filters/api-exception.filter';
import { ADMIN_API_KEY_HEADER } from '../common/guards/admin-api-key.guard';
import {
  MARKET_CREATOR_PIPELINE,
  MarketCreatorPipeline,
  MarketCreatorPipelineResult,
} from './interfaces/market-creator.interface';
import { MarketCreatorModule } from './market-creator.module';

const TEST_ADMIN_KEY = 'test-market-creator-admin-key';

const mockResult: MarketCreatorPipelineResult = {
  ingestedCount: 2,
  scoredCount: 1,
  created: [{ fixtureKey: '39-42-49-2026-08-15', marketId: 'mkt_101', interestScore: 90 }],
  skipped: [{ fixtureKey: '39-45-46-2026-08-16', reason: 'duplicate' }],
  failed: [],
};

describe('POST /api/v1/market-creator/run', () => {
  let app: INestApplication;
  let pipelineMock: jest.Mocked<MarketCreatorPipeline>;
  const originalAdminKey = process.env.ADMIN_API_KEY;

  beforeEach(async () => {
    process.env.ADMIN_API_KEY = TEST_ADMIN_KEY;
    pipelineMock = {
      run: jest.fn().mockResolvedValue(mockResult),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ScheduleModule.forRoot(),
        MarketCreatorModule,
      ],
    })
      .overrideProvider(MARKET_CREATOR_PIPELINE)
      .useValue(pipelineMock)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    if (originalAdminKey === undefined) {
      delete process.env.ADMIN_API_KEY;
    } else {
      process.env.ADMIN_API_KEY = originalAdminKey;
    }
  });

  it('returns 200 and run report JSON with a valid admin API key', async () => {
    const { body } = await request(app.getHttpServer())
      .post('/api/v1/market-creator/run')
      .set(ADMIN_API_KEY_HEADER, TEST_ADMIN_KEY)
      .expect(200);

    expect(body).toMatchObject({
      trigger: 'manual',
      horizonHours: 72,
      ingestedCount: 2,
      scoredCount: 1,
      created: mockResult.created,
      skipped: mockResult.skipped,
      failed: [],
    });
    expect(body.runId).toBeDefined();
    expect(body.startedAt).toBeDefined();
    expect(body.completedAt).toBeDefined();
    expect(typeof body.durationMs).toBe('number');
  });

  it('returns 403 when admin API key header is missing', async () => {
    const { body } = await request(app.getHttpServer())
      .post('/api/v1/market-creator/run')
      .expect(403);

    expect(body).toMatchObject({
      statusCode: 403,
      error: 'Forbidden',
    });
    expect(pipelineMock.run).not.toHaveBeenCalled();
  });

  it('returns 403 when admin API key header is wrong', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/market-creator/run')
      .set(ADMIN_API_KEY_HEADER, 'wrong-key')
      .expect(403);

    expect(pipelineMock.run).not.toHaveBeenCalled();
  });

  it('returns 401 when ADMIN_API_KEY is not configured on the server', async () => {
    delete process.env.ADMIN_API_KEY;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ScheduleModule.forRoot(),
        MarketCreatorModule,
      ],
    })
      .overrideProvider(MARKET_CREATOR_PIPELINE)
      .useValue(pipelineMock)
      .compile();

    const unconfiguredApp = moduleRef.createNestApplication();
    unconfiguredApp.setGlobalPrefix('api/v1');
    await unconfiguredApp.init();

    try {
      await request(unconfiguredApp.getHttpServer())
        .post('/api/v1/market-creator/run')
        .set(ADMIN_API_KEY_HEADER, TEST_ADMIN_KEY)
        .expect(401);
    } finally {
      await unconfiguredApp.close();
    }
  });

  it('returns 409 Conflict on an overlapping trigger while a run is active', async () => {
    let resolveFirstRun!: (value: MarketCreatorPipelineResult) => void;
    pipelineMock.run.mockImplementationOnce(
      () =>
        new Promise<MarketCreatorPipelineResult>((resolve) => {
          resolveFirstRun = resolve;
        }),
    );

    const firstRequest = request(app.getHttpServer())
      .post('/api/v1/market-creator/run')
      .set(ADMIN_API_KEY_HEADER, TEST_ADMIN_KEY);

    // Wait a tick so the first request reaches the pipeline and acquires the lock
    const firstPromise = firstRequest.then((res) => res);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const conflictResponse = await request(app.getHttpServer())
      .post('/api/v1/market-creator/run')
      .set(ADMIN_API_KEY_HEADER, TEST_ADMIN_KEY)
      .expect(409);

    expect(conflictResponse.body).toMatchObject({
      statusCode: 409,
      error: 'Conflict',
    });

    resolveFirstRun(mockResult);
    const firstResponse = await firstPromise;
    expect(firstResponse.status).toBe(200);
  });
});

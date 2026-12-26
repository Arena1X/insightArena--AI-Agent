import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { RESULT_SOURCES, ResultSource, SourceResult } from './interfaces/result-source.interface';
import { SourceRegistry } from './source-registry.service';
import { ValidatorModule } from './validator.module';
import { ApiFootballResultSource } from './adapters/api-football.source';

function createStubSource(sourceId: string, result: SourceResult | null = null): ResultSource {
  return {
    sourceId,
    fetchResult: jest.fn().mockResolvedValue(result),
  };
}

describe('SourceRegistry', () => {
  it('resolves all adapters registered via RESULT_SOURCES token', async () => {
    const sourceA = createStubSource('source-a');
    const sourceB = createStubSource('source-b');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: RESULT_SOURCES,
          useValue: [sourceA, sourceB],
        },
        SourceRegistry,
      ],
    }).compile();

    const registry = module.get(SourceRegistry);

    expect(registry.getAll()).toHaveLength(2);
    expect(registry.getAll()).toEqual([sourceA, sourceB]);
    expect(registry.get('source-a')).toBe(sourceA);
    expect(registry.get('source-b')).toBe(sourceB);
    expect(registry.get('unknown')).toBeUndefined();
  });

  it('handles an empty or missing RESULT_SOURCES provider gracefully', async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SourceRegistry],
    }).compile();

    const registry = module.get(SourceRegistry);

    expect(registry.getAll()).toEqual([]);
    expect(registry.get('api-football')).toBeUndefined();
  });

  it('throws when duplicate sourceId values are registered', () => {
    const first = createStubSource('dup-source');
    const second = createStubSource('dup-source');

    expect(() => new SourceRegistry([first, second])).toThrow(
      'Duplicate result sourceId registered: "dup-source"',
    );
  });

  it('allows consensus code to iterate sources without knowing concrete types', async () => {
    const resultA: SourceResult = {
      outcome: 'home',
      homeScore: 2,
      awayScore: 1,
      fetchedAt: new Date('2026-01-01T00:00:00Z'),
      sourceId: 'source-a',
    };
    const resultB: SourceResult = {
      outcome: 'home',
      homeScore: 2,
      awayScore: 1,
      fetchedAt: new Date('2026-01-01T00:00:01Z'),
      sourceId: 'source-b',
    };

    const registry = new SourceRegistry([
      createStubSource('source-a', resultA),
      createStubSource('source-b', resultB),
    ]);

    const results = await Promise.all(
      registry.getAll().map((source) => source.fetchResult('12345')),
    );

    expect(results).toEqual([resultA, resultB]);
  });

  it('wires ApiFootballResultSource into SourceRegistry via ValidatorModule', async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ValidatorModule],
    })
      .overrideProvider(HttpService)
      .useValue({ get: jest.fn() })
      .overrideProvider(ConfigService)
      .useValue({ get: jest.fn() })
      .compile();

    const registry = module.get(SourceRegistry);
    const apiFootball = registry.get('api-football');

    expect(apiFootball).toBeDefined();
    expect(apiFootball).toBeInstanceOf(ApiFootballResultSource);
    expect(registry.getAll()).toHaveLength(1);
  });
});

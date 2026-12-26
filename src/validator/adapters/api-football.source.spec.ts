import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { ApiFootballResultSource } from './api-football.source';

describe('ApiFootballResultSource', () => {
  let httpService: { get: jest.Mock };
  let configService: { get: jest.Mock };
  let adapter: ApiFootballResultSource;

  beforeEach(() => {
    httpService = { get: jest.fn() };
    configService = {
      get: jest.fn((key: string) => {
        if (key === 'API_FOOTBALL_BASE_URL') {
          return 'https://v3.football.api-sports.io';
        }
        if (key === 'API_FOOTBALL_KEY') {
          return 'test-api-key';
        }
        return undefined;
      }),
    };
    adapter = new ApiFootballResultSource(
      httpService as unknown as HttpService,
      configService as unknown as ConfigService,
    );
  });

  it('exposes sourceId "api-football"', () => {
    expect(adapter.sourceId).toBe('api-football');
  });

  it('maps a finished FT home-win fixture to SourceResult', async () => {
    httpService.get.mockReturnValue(
      of({
        data: {
          response: [
            {
              fixture: { id: 1001, status: { short: 'FT', long: 'Match Finished' } },
              goals: { home: 3, away: 1 },
            },
          ],
        },
      }),
    );

    const result = await adapter.fetchResult(1001);

    expect(httpService.get).toHaveBeenCalledWith('https://v3.football.api-sports.io/fixtures', {
      params: { id: 1001 },
      headers: { 'x-apisports-key': 'test-api-key' },
    });
    expect(result).toEqual({
      outcome: 'home',
      homeScore: 3,
      awayScore: 1,
      fetchedAt: expect.any(Date),
      sourceId: 'api-football',
    });
  });

  it('maps finished FT away-win and draw fixtures accurately', async () => {
    httpService.get.mockReturnValueOnce(
      of({
        data: {
          response: [
            {
              fixture: { id: 1002, status: { short: 'AET' } },
              goals: { home: 1, away: 2 },
            },
          ],
        },
      }),
    );

    const awayWin = await adapter.fetchResult('1002');
    expect(awayWin).toMatchObject({
      outcome: 'away',
      homeScore: 1,
      awayScore: 2,
      sourceId: 'api-football',
    });

    httpService.get.mockReturnValueOnce(
      of({
        data: {
          response: [
            {
              fixture: { id: 1003, status: { short: 'FT' } },
              goals: { home: 2, away: 2 },
            },
          ],
        },
      }),
    );

    const draw = await adapter.fetchResult(1003);
    expect(draw).toMatchObject({
      outcome: 'draw',
      homeScore: 2,
      awayScore: 2,
      sourceId: 'api-football',
    });
  });

  it('resolves PEN fixture outcome using penalty shootout scores when goals are tied', async () => {
    httpService.get.mockReturnValue(
      of({
        data: {
          response: [
            {
              fixture: { id: 1004, status: { short: 'PEN' } },
              goals: { home: 1, away: 1 },
              score: { penalty: { home: 4, away: 5 } },
            },
          ],
        },
      }),
    );

    const result = await adapter.fetchResult(1004);
    expect(result).toMatchObject({
      outcome: 'away',
      homeScore: 1,
      awayScore: 1,
      sourceId: 'api-football',
    });
  });

  it.each(['CANC', 'ABD'])('maps voided/cancelled status %s to outcome "void"', async (status) => {
    httpService.get.mockReturnValue(
      of({
        data: {
          response: [
            {
              fixture: { id: 1005, status: { short: status } },
              goals: { home: null, away: null },
            },
          ],
        },
      }),
    );

    const result = await adapter.fetchResult(1005);
    expect(result).toEqual({
      outcome: 'void',
      homeScore: null,
      awayScore: null,
      fetchedAt: expect.any(Date),
      sourceId: 'api-football',
    });
  });

  it.each(['TBD', 'NS', '1H', 'HT', '2H', 'ET', 'PST', 'SUSP'])(
    'returns null when match is not finished (status=%s)',
    async (status) => {
      httpService.get.mockReturnValue(
        of({
          data: {
            response: [
              {
                fixture: { id: 2001, status: { short: status } },
                goals: { home: 1, away: 0 },
              },
            ],
          },
        }),
      );

      const result = await adapter.fetchResult(2001);
      expect(result).toBeNull();
    },
  );

  it('returns null without throwing when response is empty or missing score data', async () => {
    httpService.get.mockReturnValueOnce(of({ data: { response: [] } }));
    await expect(adapter.fetchResult(3001)).resolves.toBeNull();

    httpService.get.mockReturnValueOnce(
      of({
        data: {
          response: [
            {
              fixture: { id: 3002, status: { short: 'FT' } },
              goals: { home: null, away: null },
            },
          ],
        },
      }),
    );
    await expect(adapter.fetchResult(3002)).resolves.toBeNull();
  });

  it('throws on transport errors', async () => {
    httpService.get.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));

    await expect(adapter.fetchResult(4001)).rejects.toThrow('ECONNREFUSED');
  });
});

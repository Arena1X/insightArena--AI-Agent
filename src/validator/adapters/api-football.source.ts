import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import {
  FixtureRef,
  MatchOutcome,
  ResultSource,
  SourceResult,
} from '../interfaces/result-source.interface';

interface ApiFootballFixtureItem {
  fixture?: {
    id?: number;
    status?: {
      short?: string;
      long?: string;
    };
  };
  goals?: {
    home?: number | null;
    away?: number | null;
  };
  score?: {
    penalty?: {
      home?: number | null;
      away?: number | null;
    };
  };
}

interface ApiFootballFixturesResponse {
  response?: ApiFootballFixtureItem[];
}

const FINISHED_STATUSES = new Set(['FT', 'AET', 'PEN']);
const VOID_STATUSES = new Set(['CANC', 'ABD']);
const DEFAULT_BASE_URL = 'https://v3.football.api-sports.io';

/**
 * Result source adapter backed by API-Football's `/fixtures` endpoint.
 *
 * Follows the {@link ResultSource} null-vs-throw contract:
 * - Returns `null` when the fixture is missing, has no score data, or is not finished.
 * - Throws only on transport/HTTP errors from the underlying HTTP client.
 */
@Injectable()
export class ApiFootballResultSource implements ResultSource {
  readonly sourceId = 'api-football';
  private readonly logger = new Logger(ApiFootballResultSource.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async fetchResult(fixtureRef: FixtureRef): Promise<SourceResult | null> {
    const baseUrl = this.configService.get<string>('API_FOOTBALL_BASE_URL') || DEFAULT_BASE_URL;
    const apiKey = this.configService.get<string>('API_FOOTBALL_KEY') || '';

    const { data } = await firstValueFrom(
      this.httpService.get<ApiFootballFixturesResponse>(`${baseUrl.replace(/\/+$/, '')}/fixtures`, {
        params: { id: fixtureRef },
        headers: apiKey ? { 'x-apisports-key': apiKey } : undefined,
      }),
    );

    const item = data?.response?.[0];
    if (!item) {
      this.logger.debug(`No fixture data returned for ref=${fixtureRef}`);
      return null;
    }

    const status = item.fixture?.status?.short;
    if (!status) {
      return null;
    }

    const fetchedAt = new Date();

    if (VOID_STATUSES.has(status)) {
      return {
        outcome: 'void',
        homeScore: null,
        awayScore: null,
        fetchedAt,
        sourceId: this.sourceId,
      };
    }

    if (!FINISHED_STATUSES.has(status)) {
      return null;
    }

    const homeScore = item.goals?.home;
    const awayScore = item.goals?.away;
    if (typeof homeScore !== 'number' || typeof awayScore !== 'number') {
      return null;
    }

    const outcome = this.resolveOutcome(status, homeScore, awayScore, item);

    return {
      outcome,
      homeScore,
      awayScore,
      fetchedAt,
      sourceId: this.sourceId,
    };
  }

  private resolveOutcome(
    status: string,
    homeScore: number,
    awayScore: number,
    item: ApiFootballFixtureItem,
  ): MatchOutcome {
    if (homeScore > awayScore) {
      return 'home';
    }
    if (homeScore < awayScore) {
      return 'away';
    }

    if (status === 'PEN') {
      const penHome = item.score?.penalty?.home;
      const penAway = item.score?.penalty?.away;
      if (typeof penHome === 'number' && typeof penAway === 'number') {
        if (penHome > penAway) {
          return 'home';
        }
        if (penHome < penAway) {
          return 'away';
        }
      }
    }

    return 'draw';
  }
}

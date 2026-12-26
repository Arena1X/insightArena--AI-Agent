/**
 * Supported normalized outcomes for a fixture result.
 */
export type MatchOutcome = 'home' | 'draw' | 'away' | 'void';

/**
 * External or internal reference identifying a fixture to query.
 */
export type FixtureRef = string | number;

/**
 * Normalized result returned by a result source adapter.
 */
export interface SourceResult {
  outcome: MatchOutcome;
  homeScore: number | null;
  awayScore: number | null;
  fetchedAt: Date;
  sourceId: string;
}

/**
 * NestJS multi-provider injection token used by result source adapters
 * to register themselves with {@link SourceRegistry}.
 */
export const RESULT_SOURCES = Symbol('RESULT_SOURCES');

/**
 * Contract for independent sports result source adapters used by consensus validation.
 *
 * Null-vs-throw contract:
 * - Return a {@link SourceResult} when the fixture has a definitive outcome.
 * - Return `null` when data is unavailable (e.g. fixture not found, empty payload,
 *   or match not yet finished). Implementations MUST NOT throw for missing or
 *   unfinished data.
 * - Throw an `Error` only on transport or infrastructure failures (e.g. network
 *   errors, timeouts, or non-2xx HTTP responses).
 */
export interface ResultSource {
  readonly sourceId: string;
  fetchResult(fixtureRef: FixtureRef): Promise<SourceResult | null>;
}

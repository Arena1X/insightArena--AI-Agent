import { Inject, Injectable, Optional } from '@nestjs/common';
import { RESULT_SOURCES, ResultSource } from './interfaces/result-source.interface';

/**
 * Registry of independent {@link ResultSource} adapters.
 *
 * Adapters register via the {@link RESULT_SOURCES} NestJS provider token so
 * consensus logic can iterate over all configured sources without depending on
 * concrete adapter implementations.
 */
@Injectable()
export class SourceRegistry {
  private readonly sources = new Map<string, ResultSource>();

  constructor(
    @Optional()
    @Inject(RESULT_SOURCES)
    registeredSources: ResultSource | ResultSource[] = [],
  ) {
    const list = Array.isArray(registeredSources)
      ? registeredSources
      : registeredSources
      ? [registeredSources]
      : [];

    for (const source of list) {
      if (this.sources.has(source.sourceId)) {
        throw new Error(`Duplicate result sourceId registered: "${source.sourceId}"`);
      }
      this.sources.set(source.sourceId, source);
    }
  }

  /**
   * Returns all registered result source adapters.
   */
  getAll(): ResultSource[] {
    return Array.from(this.sources.values());
  }

  /**
   * Resolves a single result source adapter by its {@link ResultSource.sourceId}.
   */
  get(sourceId: string): ResultSource | undefined {
    return this.sources.get(sourceId);
  }
}

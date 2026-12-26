import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { RESULT_SOURCES, ResultSource } from './interfaces/result-source.interface';
import { SourceRegistry } from './source-registry.service';
import { ApiFootballResultSource } from './adapters/api-football.source';

@Module({
  imports: [HttpModule, ConfigModule],
  providers: [
    ApiFootballResultSource,
    {
      provide: RESULT_SOURCES,
      useFactory: (...sources: ResultSource[]) => sources,
      inject: [ApiFootballResultSource],
    },
    SourceRegistry,
  ],
  exports: [SourceRegistry, RESULT_SOURCES, ApiFootballResultSource],
})
export class ValidatorModule {}

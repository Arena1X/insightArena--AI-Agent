import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ADMIN_API_KEY_HEADER } from '../common/guards/admin-api-key.guard';
import { MarketCreatorAdminGuard } from './guards/market-creator-admin.guard';
import { MarketCreatorRunReport } from './interfaces/market-creator.interface';
import { MarketCreatorScheduler } from './market-creator.scheduler';

@ApiTags('market-creator')
@Controller('market-creator')
export class MarketCreatorController {
  constructor(private readonly scheduler: MarketCreatorScheduler) {}

  @Post('run')
  @HttpCode(HttpStatus.OK)
  @UseGuards(MarketCreatorAdminGuard)
  @ApiOperation({
    summary: 'Manually trigger a market creation pipeline run',
    description:
      'Executes the full market creation pipeline (ingest -> score -> create) for upcoming fixtures ' +
      'within the configured horizon (MARKET_HORIZON_HOURS, default 72h). Protected by the admin API key guard. ' +
      'Returns 409 Conflict if another run is already in progress.',
  })
  @ApiHeader({
    name: ADMIN_API_KEY_HEADER,
    description:
      'Admin API key matching the ADMIN_API_KEY environment variable configured on the server.',
    required: true,
    example: 'super-secret-admin-key',
  })
  @ApiResponse({
    status: 200,
    description: 'Market creation run completed and run report returned.',
  })
  @ApiResponse({
    status: 401,
    description: 'ADMIN_API_KEY is not configured on the server.',
  })
  @ApiResponse({
    status: 403,
    description: `Missing or invalid ${ADMIN_API_KEY_HEADER} header.`,
  })
  @ApiResponse({
    status: 409,
    description: 'A market creation run is already active.',
  })
  async triggerRun(): Promise<MarketCreatorRunReport> {
    return this.scheduler.triggerManualRun();
  }
}

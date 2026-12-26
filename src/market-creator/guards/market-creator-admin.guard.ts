import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { ADMIN_API_KEY_HEADER } from '../../common/guards/admin-api-key.guard';

/**
 * MarketCreatorAdminGuard
 *
 * Unconditionally requires a valid `x-admin-api-key` header matching
 * `ADMIN_API_KEY` for admin-only market creator endpoints.
 */
@Injectable()
export class MarketCreatorAdminGuard implements CanActivate {
  constructor(@Optional() private readonly configService?: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const configuredKey =
      this.configService?.get<string>('ADMIN_API_KEY') ?? process.env.ADMIN_API_KEY;

    if (!configuredKey) {
      throw new UnauthorizedException(
        'Admin API key is not configured on this server. Contact the platform administrator.',
      );
    }

    const headerValue = request.headers[ADMIN_API_KEY_HEADER];
    const providedKey = Array.isArray(headerValue) ? headerValue[0] : headerValue;

    if (!providedKey || !this.keysMatch(providedKey, configuredKey)) {
      throw new ForbiddenException('A valid admin API key is required to trigger market creation.');
    }

    return true;
  }

  private keysMatch(provided: string, expected: string): boolean {
    const providedBuf = Buffer.from(provided);
    const expectedBuf = Buffer.from(expected);
    if (providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return timingSafeEqual(providedBuf, expectedBuf);
  }
}

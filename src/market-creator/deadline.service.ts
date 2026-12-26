import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const DEFAULT_DEADLINE_BUFFER_MINUTES = 15;
export const TOO_LATE_SKIP_REASON = 'too-late' as const;
const MS_PER_MINUTE = 60_000;

export type DeadlineSkipReason = typeof TOO_LATE_SKIP_REASON;

export type DeadlineValidationResult =
  | {
      valid: true;
      deadlineUtc: Date;
    }
  | {
      valid: false;
      deadlineUtc: Date;
      reason: DeadlineSkipReason;
    };

/**
 * Pure UTC helper that subtracts `bufferMinutes` from `kickoffUtc` using
 * epoch milliseconds so local timezone rules and DST transitions never shift
 * the calculated deadline.
 */
export function calculateDeadlineUtc(kickoffUtc: Date, bufferMinutes: number): Date {
  if (!(kickoffUtc instanceof Date) || Number.isNaN(kickoffUtc.getTime())) {
    throw new RangeError('kickoffUtc must be a valid Date');
  }

  if (typeof bufferMinutes !== 'number' || !Number.isFinite(bufferMinutes) || bufferMinutes < 0) {
    throw new RangeError('MARKET_DEADLINE_BUFFER_MINUTES must be a non-negative finite number');
  }

  const kickoffMs = kickoffUtc.getTime();
  const deadlineMs = kickoffMs - bufferMinutes * MS_PER_MINUTE;

  return new Date(deadlineMs);
}

/**
 * Pure helper validating that a prediction deadline is strictly in the future
 * relative to `nowUtc` and never after `kickoffUtc`.
 */
export function evaluateDeadlineUtc(
  kickoffUtc: Date,
  nowUtc: Date,
  bufferMinutes: number,
): DeadlineValidationResult {
  if (!(nowUtc instanceof Date) || Number.isNaN(nowUtc.getTime())) {
    throw new RangeError('nowUtc must be a valid Date');
  }

  const deadlineUtc = calculateDeadlineUtc(kickoffUtc, bufferMinutes);

  if (deadlineUtc.getTime() <= nowUtc.getTime()) {
    return {
      valid: false,
      deadlineUtc,
      reason: TOO_LATE_SKIP_REASON,
    };
  }

  return {
    valid: true,
    deadlineUtc,
  };
}

@Injectable()
export class DeadlineService {
  constructor(@Optional() private readonly configService?: ConfigService) {}

  getBufferMinutes(): number {
    const raw =
      this.configService?.get<string | number>('MARKET_DEADLINE_BUFFER_MINUTES') ??
      process.env.MARKET_DEADLINE_BUFFER_MINUTES;

    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return DEFAULT_DEADLINE_BUFFER_MINUTES;
    }

    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new RangeError(
        `Invalid MARKET_DEADLINE_BUFFER_MINUTES="${String(
          raw,
        )}": must be a non-negative finite number`,
      );
    }

    return parsed;
  }

  /**
   * Calculates the UTC prediction deadline as `kickoffUtc - bufferMinutes`.
   * Pure UTC arithmetic: does not mutate `kickoffUtc`.
   */
  calculateDeadline(kickoffUtc: Date, bufferMinutes?: number): Date {
    const resolvedBuffer = bufferMinutes ?? this.getBufferMinutes();
    return calculateDeadlineUtc(kickoffUtc, resolvedBuffer);
  }

  /**
   * Validates that the calculated prediction deadline is strictly in the future
   * at creation time (`nowUtc`). Returns `{ valid: false, reason: 'too-late' }`
   * when the deadline has already passed or equals `nowUtc`.
   */
  validateDeadline(
    kickoffUtc: Date,
    nowUtc: Date = new Date(),
    bufferMinutes?: number,
  ): DeadlineValidationResult {
    const resolvedBuffer = bufferMinutes ?? this.getBufferMinutes();
    return evaluateDeadlineUtc(kickoffUtc, nowUtc, resolvedBuffer);
  }
}

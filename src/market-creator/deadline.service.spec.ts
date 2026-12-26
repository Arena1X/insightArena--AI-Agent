import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_DEADLINE_BUFFER_MINUTES,
  DeadlineService,
  TOO_LATE_SKIP_REASON,
  calculateDeadlineUtc,
} from './deadline.service';

describe('DeadlineService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('buffer application and env configuration', () => {
    it('subtracts the default 15-minute buffer in UTC when env is unset', () => {
      delete process.env.MARKET_DEADLINE_BUFFER_MINUTES;
      const service = new DeadlineService();
      const kickoff = new Date('2026-08-15T15:00:00.000Z');
      const originalKickoffMs = kickoff.getTime();

      const deadline = service.calculateDeadline(kickoff);

      expect(service.getBufferMinutes()).toBe(DEFAULT_DEADLINE_BUFFER_MINUTES);
      expect(deadline.toISOString()).toBe('2026-08-15T14:45:00.000Z');
      expect(deadline.getTime()).toBeLessThanOrEqual(kickoff.getTime());
      // Pure: input Date is not mutated and a fresh Date instance is returned
      expect(kickoff.getTime()).toBe(originalKickoffMs);
      expect(deadline).not.toBe(kickoff);
    });

    it('respects MARKET_DEADLINE_BUFFER_MINUTES from ConfigService', () => {
      const configService = new ConfigService({
        MARKET_DEADLINE_BUFFER_MINUTES: '30',
      });
      const service = new DeadlineService(configService);
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const deadline = service.calculateDeadline(kickoff);

      expect(service.getBufferMinutes()).toBe(30);
      expect(deadline.toISOString()).toBe('2026-08-15T14:30:00.000Z');
    });

    it('respects MARKET_DEADLINE_BUFFER_MINUTES from process.env when ConfigService is absent', () => {
      process.env.MARKET_DEADLINE_BUFFER_MINUTES = '45';
      const service = new DeadlineService();
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const deadline = service.calculateDeadline(kickoff);

      expect(deadline.toISOString()).toBe('2026-08-15T14:15:00.000Z');
    });

    it('allows zero buffer without placing deadline after kickoff', () => {
      const configService = new ConfigService({
        MARKET_DEADLINE_BUFFER_MINUTES: '0',
      });
      const service = new DeadlineService(configService);
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const deadline = service.calculateDeadline(kickoff);

      expect(deadline.toISOString()).toBe('2026-08-15T15:00:00.000Z');
      expect(deadline.getTime()).toBeLessThanOrEqual(kickoff.getTime());
    });

    it('rejects negative buffer values so no market can ever get a deadline after kickoff', () => {
      const configService = new ConfigService({
        MARKET_DEADLINE_BUFFER_MINUTES: '-10',
      });
      const service = new DeadlineService(configService);
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      expect(() => service.calculateDeadline(kickoff)).toThrow(RangeError);
      expect(() => calculateDeadlineUtc(kickoff, -1)).toThrow(RangeError);
    });

    it('rejects invalid non-numeric buffer values and invalid Date inputs', () => {
      const configService = new ConfigService({
        MARKET_DEADLINE_BUFFER_MINUTES: 'not-a-number',
      });
      const service = new DeadlineService(configService);

      expect(() => service.getBufferMinutes()).toThrow(RangeError);
      expect(() => calculateDeadlineUtc(new Date('invalid'), 15)).toThrow(RangeError);
    });
  });

  describe('past-deadline validation (too-late)', () => {
    it('accepts a fixture whose deadline is strictly in the future', () => {
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      const now = new Date('2026-08-15T14:44:59.000Z');
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const result = service.validateDeadline(kickoff, now);

      expect(result).toEqual({
        valid: true,
        deadlineUtc: new Date('2026-08-15T14:45:00.000Z'),
      });
    });

    it('rejects with reason "too-late" when deadline is in the past even if kickoff is still in the future', () => {
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      // 10 minutes before kickoff -> 5 minutes past the 15-minute deadline
      const now = new Date('2026-08-15T14:50:00.000Z');
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const result = service.validateDeadline(kickoff, now);

      expect(result).toEqual({
        valid: false,
        deadlineUtc: new Date('2026-08-15T14:45:00.000Z'),
        reason: TOO_LATE_SKIP_REASON,
      });
    });

    it('rejects with reason "too-late" when deadline equals current creation time', () => {
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      const now = new Date('2026-08-15T14:45:00.000Z');
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const result = service.validateDeadline(kickoff, now);

      expect(result).toEqual({
        valid: false,
        deadlineUtc: new Date('2026-08-15T14:45:00.000Z'),
        reason: 'too-late',
      });
    });

    it('rejects with reason "too-late" when kickoff itself has already passed', () => {
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      const now = new Date('2026-08-15T16:00:00.000Z');
      const kickoff = new Date('2026-08-15T15:00:00.000Z');

      const result = service.validateDeadline(kickoff, now);

      expect(result).toEqual({
        valid: false,
        deadlineUtc: new Date('2026-08-15T14:45:00.000Z'),
        reason: 'too-late',
      });
    });
  });

  describe('DST-boundary fixtures', () => {
    it('does not shift deadlines across European spring-forward DST transition (CET -> CEST)', () => {
      // Europe/Berlin transitions 2026-03-29 02:00+01:00 -> 03:00+02:00 (01:00:00Z).
      // Kickoff is 5 minutes after the DST jump: 03:05+02:00 === 01:05:00Z.
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      const kickoff = new Date('2026-03-29T03:05:00+02:00');

      const deadline = service.calculateDeadline(kickoff);

      expect(kickoff.toISOString()).toBe('2026-03-29T01:05:00.000Z');
      expect(deadline.toISOString()).toBe('2026-03-29T00:50:00.000Z');
      expect(kickoff.getTime() - deadline.getTime()).toBe(15 * 60_000);
    });

    it('does not shift deadlines across European fall-back DST transition (CEST -> CET)', () => {
      // Europe/Berlin transitions 2026-10-25 03:00+02:00 -> 02:00+01:00 (01:00:00Z).
      // Kickoff is 5 minutes after the DST fallback: 02:05+01:00 === 01:05:00Z.
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '15' }),
      );
      const kickoff = new Date('2026-10-25T02:05:00+01:00');

      const deadline = service.calculateDeadline(kickoff);

      expect(kickoff.toISOString()).toBe('2026-10-25T01:05:00.000Z');
      expect(deadline.toISOString()).toBe('2026-10-25T00:50:00.000Z');
      expect(kickoff.getTime() - deadline.getTime()).toBe(15 * 60_000);
    });

    it('produces identical UTC deadlines across UTC midnight rollover and DST transition', () => {
      const service = new DeadlineService(
        new ConfigService({ MARKET_DEADLINE_BUFFER_MINUTES: '30' }),
      );
      const kickoff = new Date('2026-03-29T00:10:00.000Z');

      const deadline = service.calculateDeadline(kickoff);

      expect(deadline.toISOString()).toBe('2026-03-28T23:40:00.000Z');
      expect(kickoff.getTime() - deadline.getTime()).toBe(30 * 60_000);
    });
  });
});

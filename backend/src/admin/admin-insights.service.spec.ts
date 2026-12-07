import { BadRequestException } from '@nestjs/common';
import { AdminInsightsService, summarizeUsage } from './admin-insights.service';

describe('Admin usage analytics', () => {
  it('counts only recorded successful charges and never treats estimates as actual costs', () => {
    const result = summarizeUsage([
      { status: 'success', actualCostCredits: 2, estimatedCostCredits: 4, durationMs: 1000 },
      { status: 'success', estimatedCostCredits: 4 },
      { status: 'failed', estimatedCostCredits: 4, actualCostCredits: 9, durationMs: 3000 },
      { status: 'started', estimatedCostCredits: 4, durationMs: 99999 },
    ] as any);
    expect(result).toMatchObject({ runs: 4, creditsCharged: 2, estimatedCredits: 16, success: 2, failed: 1, running: 1, avgDurationMs: 2000 });
    expect(result.providerCostUsd).toBeNull();
    expect(result.inputTokens).toBeNull();
  });

  it('tracks coverage for partial reports, accepts real zero values, and excludes invalid values', () => {
    const result = summarizeUsage([
      { status: 'success', actualCostCredits: 0, providerCostUsd: 0, inputTokens: 100, outputTokens: 0, inputBytes: 19000, briefBytes: 7000 },
      { status: 'failed', providerCostUsd: 0.12, inputTokens: NaN, outputTokens: 10 },
      { status: 'started', providerCostUsd: -4, inputTokens: 10 },
    ] as any);
    expect(result).toMatchObject({ creditsCharged: 0, providerCostUsd: 0.12, costCoverage: 2, inputTokens: 100, outputTokens: 0, tokenCoverage: 1, compressed: 1 });
  });

  it('uses UTC date boundaries, fills missing days, and distinguishes full-stack from React', async () => {
    const usage = { find: jest.fn(async () => [
      { userId: 'deleted', status: 'success', actualCostCredits: 2, framework: 'react', generationMode: 'fullstack', startedAt: new Date('2026-12-07T01:00:00Z') },
      { userId: 'present', status: 'failed', framework: 'react', startedAt: new Date('2026-12-05T23:59:00Z') },
    ]) };
    const service = new AdminInsightsService(usage as any, { find: jest.fn(async () => [{ id: 'present', name: 'Krishna', email: 'person@example.test' }]) } as any);
    const now = new Date('2026-12-07T05:30:00Z');
    const result = await service.analytics(3, now);
    expect(usage.find).toHaveBeenCalledWith({ where: { startedAt: { $gte: new Date('2026-12-05T00:00:00Z'), $lte: now } } });
    expect(result.daily.map((row) => [row.key, row.runs])).toEqual([['2026-12-05', 1], ['2026-12-06', 0], ['2026-12-07', 1]]);
    expect(result.byStack.map((row) => row.key)).toEqual(['fullstack', 'react']);
    expect(result.byUser[0].name).toBe('Deleted / unavailable user');
    expect(result.byUser[1].name).toBe('Krishna');
  });

  it.each([0, -1, 367, NaN, 1.5])('rejects invalid period %s before querying', async (days) => {
    const find = jest.fn();
    const service = new AdminInsightsService({ find } as any, {} as any);
    await expect(service.analytics(days)).rejects.toBeInstanceOf(BadRequestException);
    expect(find).not.toHaveBeenCalled();
  });
});

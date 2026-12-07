import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GenerationUsage } from '../entities/generation-usage.entity';
import { User } from '../entities/user.entity';

const known = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export function summarizeUsage(rows: GenerationUsage[]) {
  const charged = rows.filter((row) => row.status === 'success');
  const reportedCosts = rows.filter((row) => known(row.providerCostUsd));
  const reportedTokens = rows.filter((row) => known(row.inputTokens) && known(row.outputTokens));
  const durations = rows.filter((row) => row.status !== 'started' && known(row.durationMs));
  return {
    runs: rows.length, success: charged.length,
    failed: rows.filter((row) => row.status === 'failed').length,
    running: rows.filter((row) => row.status === 'started').length,
    creditsCharged: charged.reduce((sum, row) => sum + (known(row.actualCostCredits) ? row.actualCostCredits : 0), 0),
    estimatedCredits: rows.reduce((sum, row) => sum + (known(row.estimatedCostCredits) ? row.estimatedCostCredits : 0), 0),
    providerCostUsd: reportedCosts.length ? reportedCosts.reduce((sum, row) => sum + row.providerCostUsd!, 0) : null,
    costCoverage: reportedCosts.length,
    inputTokens: reportedTokens.length ? reportedTokens.reduce((sum, row) => sum + row.inputTokens!, 0) : null,
    outputTokens: reportedTokens.length ? reportedTokens.reduce((sum, row) => sum + row.outputTokens!, 0) : null,
    tokenCoverage: reportedTokens.length,
    avgDurationMs: durations.length ? Math.round(durations.reduce((sum, row) => sum + row.durationMs!, 0) / durations.length) : null,
    compressed: rows.filter((row) => known(row.inputBytes) && known(row.briefBytes) && row.briefBytes < row.inputBytes).length,
  };
}

@Injectable()
export class AdminInsightsService {
  constructor(
    @InjectRepository(GenerationUsage) private readonly usage: Repository<GenerationUsage>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}
  async analytics(days: number, now = new Date()) {
    if (!Number.isInteger(days) || days < 1 || days > 366) throw new BadRequestException('Days must be between 1 and 366');
    const start = new Date(now); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() - days + 1);
    const [records, users] = await Promise.all([
      this.usage.find({ where: { startedAt: { $gte: start, $lte: now } } as any }),
      this.users.find({ select: ['id', 'name', 'email'] }),
    ]);
    const names = new Map(users.map((user: any) => [String(user.id || user._id), user]));
    const groups = (keyFor: (row: GenerationUsage) => string) => {
      const grouped = new Map<string, GenerationUsage[]>();
      for (const row of records) { const key = keyFor(row); if (!grouped.has(key)) grouped.set(key, []); grouped.get(key)!.push(row); }
      return [...grouped].map(([key, rows]) => ({ key, ...summarizeUsage(rows) }));
    };
    const dates = new Map(groups((row) => new Date(row.startedAt).toISOString().slice(0, 10)).map((row) => [row.key, row]));
    const daily = Array.from({ length: days }, (_, index) => {
      const date = new Date(start); date.setUTCDate(date.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return dates.get(key) || { key, ...summarizeUsage([]) };
    });
    return {
      days, timezone: 'UTC', from: start.toISOString(), to: now.toISOString(), totals: summarizeUsage(records), daily,
      byStack: groups((row) => row.generationMode === 'fullstack' ? 'fullstack' : row.framework || 'unknown'),
      byUser: groups((row) => row.userId).map((row) => ({ ...row, name: names.get(row.key)?.name || 'Deleted / unavailable user', email: names.get(row.key)?.email || '' }))
        .sort((a, b) => b.creditsCharged - a.creditsCharged).slice(0, 50),
    };
  }
}

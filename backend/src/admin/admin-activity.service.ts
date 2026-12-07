import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ObjectId } from 'mongodb';
import { AdminActivity } from '../entities/admin-activity.entity';
import { User } from '../entities/user.entity';
import { WebsiteTemplate } from '../entities/website-template.entity';
import { diagnosticText } from '../common/diagnostic-text';

@Injectable()
export class AdminActivityService {
  private readonly logger = new Logger(AdminActivityService.name);
  constructor(
    @InjectRepository(AdminActivity) private readonly activities: Repository<AdminActivity>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(WebsiteTemplate) private readonly templates: Repository<WebsiteTemplate>,
  ) {}

  async start(request: any) {
    const route = String(request.route?.path || '');
    const targetType = route.includes('users/') ? 'user' : 'template';
    const targetId = request.params.id;
    let targetName: string | undefined;
    if (targetId && ObjectId.isValid(targetId)) {
      const repository = targetType === 'user' ? this.users : this.templates;
      const target: any = await repository.findOne({ where: { _id: new ObjectId(targetId) } as any });
      targetName = targetType === 'user' ? target?.email : target?.name;
    }
    const details: Record<string, string | number | boolean> = {};
    // Never persist arbitrary request bodies, prompts, tokens or generated code.
    for (const key of ['amount', 'reason', 'name', 'status', 'isFeatured', 'isPremium', 'sortOrder']) {
      const value = request.body?.[key];
      if (['string', 'number', 'boolean'].includes(typeof value)) details[key] = typeof value === 'string' ? diagnosticText(value).slice(0, 500) : value;
    }
    if (request.params.websiteId) details.sourceWebsiteId = String(request.params.websiteId).slice(0, 100);
    return this.activities.save(this.activities.create({
      actorId: String(request.user.id || request.user._id),
      actorName: request.user.name || 'Admin', actorEmail: request.user.email || '',
      action: `${request.method} ${route}`, targetType, targetId, targetName,
      status: 'pending', details,
    }));
  }

  async finish(entry: AdminActivity, status: 'success' | 'failed', responseStatus: number, result?: any) {
    entry.status = status;
    entry.responseStatus = responseStatus;
    entry.finishedAt = new Date();
    if (!entry.targetId && result?.id) entry.targetId = String(result.id);
    if (!entry.targetName && result?.name) entry.targetName = String(result.name).slice(0, 200);
    try { await this.activities.save(entry); }
    catch { this.logger.error(`Could not finalize admin activity ${entry.id}; its pending entry is retained`); }
  }

  async list() {
    const rows = await this.activities.find({ order: { createdAt: 'DESC' }, take: 500 });
    return rows.map((row) => ({ ...row, id: row.id?.toString() }));
  }
}

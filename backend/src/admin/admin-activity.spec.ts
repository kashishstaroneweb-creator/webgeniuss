import { lastValueFrom, of, throwError } from 'rxjs';
import { ObjectId } from 'mongodb';
import { BadRequestException } from '@nestjs/common';
import { AdminActivityService } from './admin-activity.service';
import { AdminActivityInterceptor } from './admin-activity.interceptor';
import { diagnosticText } from '../common/diagnostic-text';

describe('Admin activity recording', () => {
  const userId = new ObjectId().toHexString();
  const request = {
    method: 'POST', route: { path: '/admin/users/:id/credits' }, params: { id: userId },
    user: { id: 'admin', name: 'Support', email: 'support@example.test' },
    body: { amount: -2, reason: 'Correction', password: 'private-password', prompt: 'private prompt', token: 'secret-token', code: 'private code' },
  };
  it('snapshots actor and target and persists only allowed metadata', async () => {
    const repo = { create: jest.fn((value) => value), save: jest.fn(async (value) => value) };
    const service = new AdminActivityService(repo as any, { findOne: jest.fn(async () => ({ email: 'target@example.test' })) } as any, {} as any);
    const entry = await service.start(request);
    expect(entry).toMatchObject({ actorName: 'Support', actorEmail: 'support@example.test', targetName: 'target@example.test', targetType: 'user', status: 'pending', details: { amount: -2, reason: 'Correction' } });
    expect(JSON.stringify(entry)).not.toContain('private');
    await service.finish(entry, 'success', 201);
    expect(repo.save).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'success', finishedAt: expect.any(Date) }));
  });

  const context = (method: string) => ({ switchToHttp: () => ({ getRequest: () => ({ method }), getResponse: () => ({ statusCode: 201 }) }) }) as any;

  it('requires durable recording before running mutations', async () => {
    const activity = { start: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    const handle = jest.fn();
    await expect(new AdminActivityInterceptor(activity as any).intercept(context('DELETE'), { handle })).rejects.toThrow('database unavailable');
    expect(handle).not.toHaveBeenCalled();
  });

  it('records a successful mutation without changing its response', async () => {
    const entry = { id: 'activity' };
    const activity = { start: jest.fn(async () => entry), finish: jest.fn(async () => undefined) };
    const result = { success: true };
    const stream = await new AdminActivityInterceptor(activity as any).intercept(context('POST'), { handle: () => {
      expect(activity.start).toHaveBeenCalledTimes(1);
      return of(result);
    } });
    expect(await lastValueFrom(stream)).toEqual(result);
    expect(activity.finish).toHaveBeenCalledWith(entry, 'success', 201, result);
  });

  it('records a failed mutation and preserves the original HTTP error', async () => {
    const entry = { id: 'activity' };
    const activity = { start: jest.fn(async () => entry), finish: jest.fn(async () => undefined) };
    const error = new BadRequestException('Invalid amount');
    const stream = await new AdminActivityInterceptor(activity as any).intercept(context('PATCH'), { handle: () => throwError(() => error) });
    await expect(lastValueFrom(stream)).rejects.toBe(error);
    expect(activity.finish).toHaveBeenCalledWith(entry, 'failed', 400);
  });

  it('does not record read-only admin requests', async () => {
    const activity = { start: jest.fn() };
    const stream = await new AdminActivityInterceptor(activity as any).intercept(context('GET'), { handle: () => of([]) });
    expect(await lastValueFrom(stream)).toEqual([]);
    expect(activity.start).not.toHaveBeenCalled();
  });

  it('keeps a pending entry if the final write fails without making a completed action appear failed', async () => {
    const stored = { id: new ObjectId(), status: 'pending' } as any;
    const repo = { save: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    const service = new AdminActivityService(repo as any, {} as any, {} as any);
    await expect(service.finish({ ...stored }, 'success', 200)).resolves.toBeUndefined();
    expect(stored.status).toBe('pending');
  });

  it('redacts common provider credentials from error text', () => {
    const result = diagnosticText('Bearer secret123 api_key=hidden456 password="private" https://user:pass@example.test sk-longsecret12345 v0_longsecret12345');
    for (const secret of ['secret123', 'hidden456', 'private', 'user:pass', 'longsecret12345']) expect(result).not.toContain(secret);
    expect(result).toContain('[redacted]');
  });
});

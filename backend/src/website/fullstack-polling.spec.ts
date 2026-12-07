import { WebsiteService } from './website.service';

describe('Full-stack provider polling', () => {
  let service: any;
  const originalEnv = { ...process.env };
  beforeEach(() => {
    jest.useFakeTimers();
    process.env.V0_POLL_MAX_MS = '10';
    process.env.V0_POLL_INITIAL_DELAY_MS = '1';
    process.env.V0_POLL_INTERVAL_MS = '1';
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    service = Object.create(WebsiteService.prototype);
    service.getV0ChatByIdRest = jest.fn().mockResolvedValue({ id: 'existing-chat', latestVersion: { status: 'pending', files: [] } });
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); process.env = { ...originalEnv }; });

  it('reports incomplete generation with the existing chat ID and HTTP 504', async () => {
    const result = service.waitForV0ChatReady({ id: 'existing-chat' }, true, { preservePendingChat: true });
    const error = result.catch((value: any) => value);
    await jest.advanceTimersByTimeAsync(30);
    const pending = await error;
    expect(pending.code).toBe('V0_GENERATION_PENDING');
    expect(pending.getStatus()).toBe(504);
    expect(pending.getResponse()).toMatchObject({ code: 'V0_GENERATION_PENDING', v0ChatId: 'existing-chat' });
    expect(pending.message).not.toContain('invalid');
  });

  it('never submits a duplicate request after an incomplete generation, even if retries were configured', async () => {
    const pending = Object.assign(new Error('Still running'), { code: 'V0_GENERATION_PENDING' });
    service.invokeV0ChatCreate = jest.fn().mockRejectedValue(pending);
    await expect(service.fetchWebsiteCodeFromV0('System', 'App', undefined, { maxAttempts: 3, preservePendingChat: true })).rejects.toBe(pending);
    expect(service.invokeV0ChatCreate).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a provider-reported failure from a polling timeout', async () => {
    service.getV0ChatByIdRest.mockResolvedValue({ id: 'existing-chat', latestVersion: { status: 'failed', files: [] } });
    const error = service.waitForV0ChatReady({ id: 'existing-chat' }, true, { preservePendingChat: true }).catch((value: any) => value);
    await jest.advanceTimersByTimeAsync(5);
    const failed = await error;
    expect(failed.code).toBe('V0_GENERATION_FAILED');
    expect(failed.getStatus()).toBe(502);
  });

  it('keeps existing frontend-only polling behavior', async () => {
    const result = service.waitForV0ChatReady({ id: 'existing-chat' }, true);
    await jest.advanceTimersByTimeAsync(30);
    await expect(result).resolves.toMatchObject({ id: 'existing-chat' });
  });
});

import { WebsiteService } from './website.service';

describe('Generation diagnostics persistence', () => {
  let service: any;
  let save: jest.Mock;
  beforeEach(() => {
    save = jest.fn(async (value) => value);
    service = Object.create(WebsiteService.prototype);
    service.generationUsageRepository = { create: jest.fn((value) => value), save };
    service.userRepository = { save: jest.fn() };
    service.creditLedgerRepository = { save: jest.fn() };
  });

  it('records compression failures before credit validation without charging', async () => {
    const error = Object.assign(new Error('Provider unavailable Bearer private-secret'), { code: 'ECONNRESET', status: 502 });
    await service.recordPreflightFailure({ userId: 'owner', prompt: 'Very long requirements', framework: 'react', generationMode: 'fullstack', failureStage: 'compression', durationMs: 2000 }, error);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner', status: 'failed', generationMode: 'fullstack', failureStage: 'compression',
      estimatedCostCredits: 0, actualCostCredits: 0, inputBytes: 22,
      errorCode: 'ECONNRESET', providerStatus: 502, errorMessage: 'Provider unavailable Bearer [redacted]',
      finishedAt: expect.any(Date),
    }));
    expect(save.mock.calls[0][0].durationMs).toBeGreaterThanOrEqual(2000);
    expect(service.userRepository.save).not.toHaveBeenCalled();
    expect(service.creditLedgerRepository.save).not.toHaveBeenCalled();
  });

  it('records provider failures with a stage and safe diagnostics', async () => {
    const usage = { status: 'started', startedAt: new Date() };
    await service.completeUsageFailed(usage, Object.assign(new Error('api_key=private-value'), { response: { status: 429 } }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', failureStage: 'generation', providerStatus: 429, errorMessage: 'api_key=[redacted]' }));
  });

  it('preserves an unfinished provider chat ID without charging generation credits', async () => {
    await service.completeUsageFailed({ status: 'started', startedAt: new Date() }, Object.assign(new Error('Generation still pending'), { code: 'V0_GENERATION_PENDING', status: 504, v0ChatId: 'existing-chat' }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ v0ChatId: 'existing-chat', errorCode: 'V0_GENERATION_PENDING', providerStatus: 504 }));
    expect(service.userRepository.save).not.toHaveBeenCalled();
    expect(service.creditLedgerRepository.save).not.toHaveBeenCalled();
  });

  it('does not replace an original failure when diagnostic storage is unavailable', async () => {
    save.mockRejectedValue(new Error('DB down'));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(service.recordPreflightFailure({ userId: 'owner', prompt: 'Build app', framework: 'react', generationMode: 'fullstack', failureStage: 'backend_plan', durationMs: 10 }, new Error('Plan failed'))).resolves.toBeUndefined();
    log.mockRestore();
  });
});

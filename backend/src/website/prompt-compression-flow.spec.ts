import { BadGatewayException } from '@nestjs/common';
import { WebsiteService } from './website.service';

describe('Prompt compression in generation flows', () => {
  let service: any;
  const original = 'Original detailed website requirements. '.repeat(600);
  beforeEach(() => {
    service = Object.create(WebsiteService.prototype);
    service.promptCompressor = { compress: jest.fn().mockResolvedValue('Compact brief') };
    service.resolveTemplateForGeneration = jest.fn().mockResolvedValue(null);
    service.buildPromptWithTemplate = jest.fn((prompt) => prompt);
    service.beginUsage = jest.fn().mockResolvedValue({ id: 'usage' });
    service.getV0WebsiteSystemPrompt = jest.fn().mockReturnValue('Stack system instructions');
    service.buildV0GenerationUserMessage = jest.fn((prompt) => prompt);
    service.getV0ModelConfiguration = jest.fn();
    service.fetchWebsiteCodeFromV0 = jest.fn().mockResolvedValue({ websiteCode: {}, responseContent: '{}', v0ChatId: 'chat', v0DemoUrl: 'https://example.com' });
    service.persistWebsiteAfterV0Generation = jest.fn().mockResolvedValue({ id: 'website' });
    service.completeUsageSuccess = jest.fn();
    service.completeUsageFailed = jest.fn();
    service.recordPreflightFailure = jest.fn();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['next', 'react', 'html'])('passes the brief to %s generation and stores the original prompt', async (framework) => {
    await service.generateWebsite('owner', original, 'My site', framework);
    expect(service.promptCompressor.compress).toHaveBeenCalledWith(original, framework);
    expect(service.fetchWebsiteCodeFromV0).toHaveBeenCalledWith('Stack system instructions', 'Compact brief', undefined, undefined);
    expect(service.persistWebsiteAfterV0Generation).toHaveBeenCalledWith(expect.objectContaining({ prompt: original, displayPrompt: original }));
    expect(service.beginUsage).toHaveBeenCalledWith(expect.objectContaining({ prompt: original }));
    expect(service.beginUsage).toHaveBeenCalledWith(expect.objectContaining({ diagnostics: expect.objectContaining({ inputBytes: Buffer.byteLength(original), briefBytes: Buffer.byteLength('Compact brief') }) }));
  });

  it('preserves a generated full-stack contract override', async () => {
    await service.generateWebsite('owner', original, 'My site', 'react', undefined, original, undefined, false, { userPromptOverride: 'Exact API contract' });
    expect(service.promptCompressor.compress).not.toHaveBeenCalled();
    expect(service.fetchWebsiteCodeFromV0.mock.calls[0][1]).toBe('Exact API contract');
  });

  it('does not start generation or usage when compression fails', async () => {
    service.promptCompressor.compress.mockRejectedValue(new BadGatewayException('Compression unavailable'));
    await expect(service.generateWebsite('owner', original, 'My site', 'html')).rejects.toThrow('Compression unavailable');
    expect(service.beginUsage).not.toHaveBeenCalled();
    expect(service.fetchWebsiteCodeFromV0).not.toHaveBeenCalled();
    expect(service.recordPreflightFailure).toHaveBeenCalledWith(expect.objectContaining({ failureStage: 'compression', generationMode: 'website' }), expect.any(BadGatewayException));
  });

  it.each(['next', 'react', 'html'])('compresses before starting the %s streaming flow', async (framework) => {
    // Stop after message construction so no network or real stream is needed.
    service.buildV0GenerationUserMessage.mockImplementation(() => { throw new Error('stop after compression'); });
    await expect(service.pipeV0GenerationStream({}, 'owner', original, 'My site', framework)).rejects.toThrow('stop after compression');
    expect(service.promptCompressor.compress).toHaveBeenCalledWith(original, framework);
    expect(service.buildV0GenerationUserMessage).toHaveBeenCalledWith('Compact brief', 'My site', framework);
    expect(service.beginUsage).toHaveBeenCalledWith(expect.objectContaining({ prompt: original }));
  });

  it('returns a clear streaming error before opening a stream or starting usage', async () => {
    service.promptCompressor.compress.mockRejectedValue(new BadGatewayException('Compression unavailable'));
    const response: any = { headersSent: false, status: jest.fn().mockReturnThis(), json: jest.fn() };
    await service.pipeV0GenerationStream(response, 'owner', original, 'My site', 'react');
    expect(response.status).toHaveBeenCalledWith(502);
    expect(response.json).toHaveBeenCalledWith({ message: 'Compression unavailable' });
    expect(service.beginUsage).not.toHaveBeenCalled();
  });
});

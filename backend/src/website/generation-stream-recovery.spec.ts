import { PassThrough, Writable } from 'stream';
import axios from 'axios';
import { WebsiteService } from './website.service';

jest.mock('axios');

describe('Website generation stream recovery', () => {
  let service: any;
  let upstream: PassThrough;
  let response: any;
  let output: string;
  let finished: Promise<void>;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    output = '';
    upstream = new PassThrough();
    response = new Writable({ write(chunk, _encoding, done) { output += chunk.toString(); done(); } });
    response.status = jest.fn().mockReturnValue(response);
    response.setHeader = jest.fn();
    response.flushHeaders = jest.fn();
    finished = new Promise((resolve) => response.once('finish', resolve));
    (axios.post as jest.Mock).mockResolvedValue({ status: 200, headers: { 'x-chat-id': 'existing-chat' }, data: upstream });
    service = Object.create(WebsiteService.prototype);
    Object.assign(service, {
      promptCompressor: { compress: jest.fn().mockResolvedValue('Short brief') },
      resolveTemplateForGeneration: jest.fn().mockResolvedValue(null),
      beginUsage: jest.fn().mockResolvedValue({ id: 'usage' }),
      getV0WebsiteSystemPrompt: jest.fn().mockReturnValue('System'),
      buildPromptWithTemplate: jest.fn((prompt) => prompt),
      buildV0GenerationUserMessage: jest.fn((prompt) => prompt),
      getV0ModelConfiguration: jest.fn(),
      getV0BaseUrl: jest.fn().mockReturnValue('https://provider.example'),
      getV0ApiKeyOrThrow: jest.fn().mockReturnValue('test-key'),
      waitForV0ChatReady: jest.fn().mockResolvedValue({ id: 'existing-chat' }),
      finalizeWebsiteFromV0Chat: jest.fn().mockResolvedValue({ id: 'saved-site', v0ChatId: 'existing-chat' }),
      completeUsageSuccess: jest.fn(),
      completeUsageFailed: jest.fn(),
    });
  });

  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); upstream.destroy(); });

  const reset = () => Object.assign(new Error('aborted'), { code: 'ECONNRESET' });

  it.each(['next', 'react', 'html'])('recovers an interrupted %s generation using the same chat', async (framework) => {
    await service.pipeV0GenerationStream(response, 'owner', 'Original request', 'My site', framework);
    upstream.write('data: {"partial":');
    upstream.destroy(reset());
    await finished;
    expect(service.waitForV0ChatReady).toHaveBeenCalledWith({ id: 'existing-chat' }, true);
    expect(service.finalizeWebsiteFromV0Chat).toHaveBeenCalledWith('owner', 'existing-chat', 'My site', 'Original request', framework, undefined, undefined);
    expect(output).toContain('event: generation-progress');
    expect(output).toContain('event: website-saved');
    expect(output).not.toContain('event: website-error');
    expect(service.completeUsageSuccess).toHaveBeenCalledTimes(1);
    expect(service.completeUsageFailed).not.toHaveBeenCalled();
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('captures the chat ID from provider events when no header is present', async () => {
    (axios.post as jest.Mock).mockResolvedValue({ status: 200, headers: {}, data: upstream });
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.write('data: {"object":"chat","id":"existing-');
    upstream.write('chat"}\n\n');
    upstream.destroy(reset());
    await finished;
    expect(service.waitForV0ChatReady).toHaveBeenCalledWith({ id: 'existing-chat' }, true);
    expect(output).toContain('event: website-saved');
  });

  it('does not create another generation when the chat ID is unavailable', async () => {
    (axios.post as jest.Mock).mockResolvedValue({ status: 200, headers: {}, data: upstream });
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.destroy(reset());
    await finished;
    expect(service.completeUsageFailed).toHaveBeenCalledTimes(1);
    expect(service.completeUsageSuccess).not.toHaveBeenCalled();
    expect(service.waitForV0ChatReady).not.toHaveBeenCalled();
    expect(output).toContain('event: website-error');
    expect(output).toContain('before a chat ID was received');
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('records a failed recovery once without charging credits', async () => {
    service.waitForV0ChatReady.mockRejectedValue(new Error('Recovery timed out'));
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.emit('error', reset());
    upstream.emit('error', reset());
    upstream.destroy();
    await finished;
    expect(service.completeUsageFailed).toHaveBeenCalledTimes(1);
    expect(service.completeUsageSuccess).not.toHaveBeenCalled();
    expect(service.finalizeWebsiteFromV0Chat).not.toHaveBeenCalled();
    expect(output).toContain('Recovery timed out');
  });

  it('recovers a premature close even when the provider emits no error event', async () => {
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.destroy();
    await finished;
    expect(service.waitForV0ChatReady).toHaveBeenCalledTimes(1);
    expect(service.completeUsageSuccess).toHaveBeenCalledTimes(1);
  });

  it('finalizes a healthy stream once without entering recovery', async () => {
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.end('data: {"type":"done"}\n\n');
    await finished;
    expect(service.waitForV0ChatReady).not.toHaveBeenCalled();
    expect(service.finalizeWebsiteFromV0Chat).toHaveBeenCalledTimes(1);
    expect(service.completeUsageSuccess).toHaveBeenCalledTimes(1);
  });

  it('keeps the browser connection alive while polling, then clears the timer', async () => {
    jest.useFakeTimers();
    let finishPoll: () => void;
    service.waitForV0ChatReady.mockImplementation(() => new Promise<void>((resolve) => { finishPoll = resolve; }));
    await service.pipeV0GenerationStream(response, 'owner', 'Original', 'My site', 'react');
    upstream.emit('error', reset());
    jest.advanceTimersByTime(15000);
    expect(output).toContain(': generation-in-progress');
    finishPoll!();
    await jest.runAllTimersAsync();
    await finished;
    expect(jest.getTimerCount()).toBe(0);
  });
});

import { BadGatewayException, BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { PromptCompressorService, PromptFramework } from './prompt-compressor.service';

jest.mock('axios');
const post = axios.post as jest.Mock;
const completed = (text: string) => ({ data: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ brief: text }) }] }] } });

describe('Long prompt compression', () => {
  let service: PromptCompressorService;
  const originalEnv = { ...process.env };
  beforeEach(() => {
    jest.resetAllMocks();
    for (const key of Object.keys(process.env)) if (key.startsWith('PROMPT_COMPRESSION_')) delete process.env[key];
    process.env.OPENAI_API_KEY = 'test-key';
    service = new PromptCompressorService();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => { process.env = { ...originalEnv }; jest.restoreAllMocks(); });

  it('leaves short prompts exactly unchanged without calling an LLM', async () => {
    delete process.env.OPENAI_API_KEY;
    await expect(service.compress('  Build a cafe website.  ', 'html')).resolves.toBe('  Build a cafe website.  ');
    expect(post).not.toHaveBeenCalled();
  });

  it('compresses frontend narrative using an explicit budget independently of general compression thresholds', async () => {
    post.mockResolvedValue(completed('Create/publish collections; visitors submit inquiries.'));
    const narrative = 'Workflow requirements. '.repeat(150);
    expect(await service.compressFrontendNarrative(narrative, 2000)).toContain('visitors submit inquiries');
    expect(post.mock.calls[0][1].input).toBe(narrative);
    expect(post.mock.calls[0][1].instructions).toContain('API contract and exact design are supplied separately');
    expect(post.mock.calls[0][1].text.format.schema.properties.brief.maxLength).toBe(2000);
  });

  it.each<PromptFramework>(['next', 'react', 'html'])('compresses a long request for %s', async (framework) => {
    post.mockResolvedValue(completed('Cafe: home, menu, reservations; green branding.'));
    const result = await service.compress('Build a cafe. '.repeat(1500), framework);
    expect(result).toContain('reservations');
    expect(post.mock.calls[0][1]).toEqual(expect.objectContaining({ store: false, max_output_tokens: 4096 }));
    expect(post.mock.calls[0][1].instructions).toContain(`Target stack is ${framework}`);
    expect(post.mock.calls[0][1].text.format.schema.properties.brief.maxLength).toBe(6000);
  });

  it('includes the final chunk and reduces all summaries in order', async () => {
    post.mockImplementation(async (_url, body) => completed(body.input.includes('FINAL_REQUIREMENT') ? 'Include FINAL_REQUIREMENT. ' + 'details '.repeat(450) : 'First pages. ' + 'details '.repeat(450)));
    const prompt = 'A'.repeat(96000) + 'FINAL_REQUIREMENT';
    const result = await service.compress(prompt, 'react');
    expect(result).toContain('FINAL_REQUIREMENT');
    expect(post.mock.calls.some(([, body]) => body.input.endsWith('FINAL_REQUIREMENT'))).toBe(true);
    expect(post.mock.calls.length).toBeGreaterThan(2);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(8000);
  });

  it('splits multilingual input without dropping or breaking Unicode characters', async () => {
    const prompt = '\u{1F680}'.repeat(9000) + '\u0928\u092e\u0938\u094d\u0924\u0947';
    post.mockResolvedValue(completed('Multilingual website with all specified sections.'));
    await service.compress(prompt, 'html');
    const inputs = (service as any).chunks(prompt, 32000) as string[];
    expect(inputs.join('')).toBe(prompt);
    expect(inputs.every((input) => Buffer.byteLength(input) <= 32000)).toBe(true);
  });

  it('accepts a completed brief within the final budget even if above the intermediate target', async () => {
    post.mockResolvedValueOnce(completed('x'.repeat(7000)));
    await expect(service.compress('x'.repeat(20000), 'next')).resolves.toBe('x'.repeat(7000));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('refines a completed oversized brief rather than retrying the original prompt', async () => {
    post.mockResolvedValueOnce(completed('x'.repeat(11000))).mockResolvedValueOnce(completed('All essential requirements.'));
    await expect(service.compress('x'.repeat(20000), 'next')).resolves.toBe('All essential requirements.');
    expect(post.mock.calls[1][1].input).toBe('x'.repeat(11000));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('increases output allowance when a response reaches its token limit', async () => {
    post.mockResolvedValueOnce({ data: { ...completed('Partial').data, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { output_tokens: 4096 } } })
      .mockResolvedValueOnce(completed('A complete compact brief.'));
    await expect(service.compress('x'.repeat(20000), 'html')).resolves.toBe('A complete compact brief.');
    expect(post.mock.calls[0][1].max_output_tokens).toBe(4096);
    expect(post.mock.calls[1][1].max_output_tokens).toBe(8192);
    expect(post.mock.calls[1][1].input).toBe('x'.repeat(20000));
    expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('incomplete:max_output_tokens'));
  });

  it('logs correlated response diagnostics without logging credentials or prompt content', async () => {
    post.mockResolvedValue({ data: { ...completed('Compact brief').data, id: 'resp_test', usage: { input_tokens: 5000, output_tokens: 30 } } });
    await service.compress('PRIVATE_CUSTOMER_REQUIREMENT '.repeat(800), 'react');
    const logs = (Logger.prototype.log as jest.Mock).mock.calls.map(([line]) => line);
    const trace = logs[0].match(/^\[([^\]]+)\]/)[1];
    expect(logs.every((line) => line.startsWith(`[${trace}]`))).toBe(true);
    expect(logs.join('\n')).toContain('compression.started');
    expect(logs.join('\n')).toContain('"responseId":"resp_test"');
    expect(logs.join('\n')).toContain('"inputTokens":5000');
    expect(logs.join('\n')).toContain('compression.completed');
    expect(logs.join('\n')).not.toContain('PRIVATE_CUSTOMER_REQUIREMENT');
    expect(logs.join('\n')).not.toContain('test-key');
  });

  it('logs provider HTTP status without dumping the provider error payload', async () => {
    post.mockRejectedValue({ response: { status: 429, data: { error: { message: 'secret provider payload' } } } });
    await expect(service.compress('x'.repeat(20000), 'html')).rejects.toBeInstanceOf(BadGatewayException);
    const logs = (Logger.prototype.error as jest.Mock).mock.calls.map(([line]) => line).join('\n');
    expect(logs).toContain('"httpStatus":429');
    expect(logs).not.toContain('secret provider payload');
  });

  it('rejects incomplete responses instead of forwarding partial requirements', async () => {
    post.mockResolvedValue({ data: { ...completed('Partial').data, status: 'incomplete' } });
    await expect(service.compress('x'.repeat(20000), 'react')).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('retries malformed structured output without treating it as a brief', async () => {
    post.mockResolvedValueOnce({ data: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"brief":"unfinished' }] }] } })
      .mockResolvedValueOnce(completed('Complete brief'));
    await expect(service.compress('x'.repeat(20000), 'react')).resolves.toBe('Complete brief');
    expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('invalid_json'));
  });

  it.each([{ output: [] }, { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No' }] }] }])('rejects empty or refused responses', async ({ output }) => {
    post.mockResolvedValue({ data: { status: 'completed', output } });
    await expect(service.compress('x'.repeat(20000), 'html')).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('returns a clear error when the provider fails', async () => {
    post.mockRejectedValue(new Error('secret provider payload'));
    await expect(service.compress('x'.repeat(20000), 'html')).rejects.toThrow('Unable to summarize');
  });

  it('requires credentials only for long prompts', async () => {
    delete process.env.OPENAI_API_KEY;
    await expect(service.compress('x'.repeat(20000), 'next')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(post).not.toHaveBeenCalled();
  });

  it('rejects inputs beyond the documented bound before any provider call', async () => {
    await expect(service.compress('x'.repeat(512001), 'next')).rejects.toBeInstanceOf(BadRequestException);
    expect(post).not.toHaveBeenCalled();
  });
});

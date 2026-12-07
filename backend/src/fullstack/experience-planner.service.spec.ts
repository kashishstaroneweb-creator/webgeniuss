import axios from 'axios';
import { ExperiencePlannerService } from './experience-planner.service';

describe('Full-stack experience planning', () => {
  const key = process.env.OPENAI_API_KEY;
  const valid = (overrides: any = {}) => ({ version: 1, functionalBrief: 'Owner-scoped photography projects with published-only public browsing and private inquiries.', designBrief: 'Editorial serif typography; ivory #F2EEE6, rust #A84A32; asymmetric image-led layout; discreet studio login.', pages: [{ path: '/', name: 'Home', purpose: 'Public photography', access: 'public' }, { path: '/studio', name: 'Studio', purpose: 'Private management', access: 'authenticated' }], initialDestination: '/', ...overrides });
  beforeEach(() => { process.env.OPENAI_API_KEY = 'test-key'; });
  afterEach(() => { jest.restoreAllMocks(); if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key; });

  it('extracts visual and functional requirements together from short prompts', async () => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { status: 'completed', output_text: JSON.stringify(valid()) } });
    const result = await new ExperiencePlannerService().plan('Photography portfolio, ivory #F2EEE6 and rust #A84A32, asymmetric photos, public work and private studio.', 'Framehouse');
    expect(result.designBrief).toContain('#A84A32');
    expect(result.initialDestination).toBe('/');
    const payload = post.mock.calls[0][1] as any;
    expect(payload.instructions).toContain('When unspecified, infer a coherent direction suited to this product');
    expect(payload.instructions).toContain('typography');
    expect(payload.text.format.strict).toBe(true);
    expect(payload.input).toContain('#F2EEE6');
  });

  it('extracts the entire original long request including the tail before an ordered merge', async () => {
    const source = 'Original layout notes. '.repeat(1700) + ' FINAL: use #A84A32, editorial serif and images from https://images.example.test/final.jpg';
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { output_text: JSON.stringify(valid()) } });
    await new ExperiencePlannerService().plan(source, 'Framehouse');
    expect(post).toHaveBeenCalledTimes(3);
    const input = post.mock.calls.slice(0, 2).map((call) => JSON.parse((call[1] as any).input).requirements).join('');
    expect(input).toBe(source);
    expect((post.mock.calls[2][1] as any).instructions).toContain('Later explicit corrections override earlier values');
  });

  it('handles multibyte chunks without losing text', async () => {
    const source = '美しい写真'.repeat(3000);
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { output_text: JSON.stringify(valid()) } });
    await new ExperiencePlannerService().plan(source, 'Photos');
    const originalChunks = post.mock.calls.slice(0, 2).map((call) => JSON.parse((call[1] as any).input).requirements);
    expect(originalChunks.join('')).toBe(source);
    expect(originalChunks.every((chunk) => Buffer.byteLength(chunk) <= 32000)).toBe(true);
  });

  it.each([
    '{broken',
    JSON.stringify(valid({ designBrief: 'x'.repeat(6001) })),
    JSON.stringify(valid({ initialDestination: '/unknown' })),
    JSON.stringify(valid({ pages: [{ path: '//external.test', name: 'Bad', purpose: '', access: 'public' }] })),
  ])('retries invalid output once and fails clearly without a generic fallback', async (output_text) => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ data: { output_text } });
    await expect(new ExperiencePlannerService().plan('Build photos', 'Photos')).rejects.toThrow('No generation credits were charged');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('recovers on the one allowed retry', async () => {
    jest.spyOn(axios, 'post').mockResolvedValueOnce({ data: { status: 'incomplete', output_text: JSON.stringify(valid()) } }).mockResolvedValueOnce({ data: { output_text: JSON.stringify(valid()) } });
    expect((await new ExperiencePlannerService().plan('Build photos', 'Photos')).version).toBe(1);
  });

  it('enforces actual UTF-8 brief limits rather than character limits', () => {
    expect(() => new ExperiencePlannerService().validate(valid({ designBrief: '美'.repeat(2100) }))).toThrow('oversized');
  });

  it('rejects oversized input before sending it to a provider', async () => {
    const post = jest.spyOn(axios, 'post');
    await expect(new ExperiencePlannerService().plan('x'.repeat(512001), 'Photos')).rejects.toThrow('512000');
    expect(post).not.toHaveBeenCalled();
  });
});

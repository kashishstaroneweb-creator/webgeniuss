import { BlueprintPromptService } from './blueprint-prompt.service';
import { FullStackBlueprint } from '../entities/website.entity';

describe('BlueprintPromptService', () => {
  const expectApi = (prompt: string, api: any[]) => {
    for (const endpoint of api) {
      expect(prompt).toContain(`${endpoint.method} ${endpoint.path} [${endpoint.access || 'authenticated'}]`);
      expect(prompt).toContain(endpoint.responseShape);
      if (endpoint.description) expect(prompt).toContain(endpoint.description);
      for (const field of endpoint.requestBody || []) expect(prompt).toContain(`${field.name}${field.required ? '' : '?'}:${field.type}`);
    }
    expect(prompt).not.toContain('bodyColumns');
    expect(prompt).not.toContain('"rows":');
  };
  const experience: any = { version: 1, functionalBrief: 'Public photography and private management.', designBrief: 'Asymmetric photography; serif typography; #F2EEE6 and #A84A32; discreet footer login.', pages: [{ path: '/', name: 'Home', purpose: 'Browse', access: 'public' }], initialDestination: '/' };

  it('removes duplicate backend planning metadata without another provider call for small briefs', async () => {
    const compressor = { compressFrontendNarrative: jest.fn() };
    const blueprint: any = { projectName: 'Studio', summary: 'backend-only prose '.repeat(500), features: ['backend internals'], modules: [{ description: 'internal module' }], api: [{ method: 'GET', path: '/api/photos', access: 'authenticated', requestBody: [], responseShape: '{photos: Photo[]}' }], dataModels: [{ name: 'Photo', fields: [{ name: 'title', type: 'string', required: true }] }] };
    const result = await new BlueprintPromptService(compressor as any).prepareFrontendPrompt(blueprint, experience);
    expect(compressor.compressFrontendNarrative).not.toHaveBeenCalled();
    expect(result).not.toContain('backend-only prose');
    expect(result).not.toContain('internal module');
    expectApi(result, blueprint.api);
    expect(result).toContain('title');
    expect(result).toContain(experience.designBrief);
    expect(Buffer.byteLength(result)).toBeLessThan(8000);
  });

  it('compresses only lengthy workflow prose and leaves exact design, page access and the entire API untouched', async () => {
    const functionalBrief = 'Create and publish collections. '.repeat(220) + 'Final correction: visitors can submit inquiries without login.';
    const compressor = { compressFrontendNarrative: jest.fn().mockResolvedValue(experience.designBrief + ' Create/publish collections; anonymous visitor inquiries.') };
    const blueprint: any = { projectName: 'Studio', api: [{ method: 'POST', path: '/api/public/:ownerId/inquiries', access: 'public', description: 'Submit inquiries', requestBody: [{ name: 'message', type: 'string', required: true }], responseShape: '{inquiry: {id: string, message: string, status: "unread" | "read"}}' }] };
    const result = await new BlueprintPromptService(compressor as any).prepareFrontendPrompt(blueprint, { ...experience, functionalBrief });
    expect(compressor.compressFrontendNarrative).toHaveBeenCalledWith(expect.stringContaining(functionalBrief), expect.any(Number), true);
    expect(compressor.compressFrontendNarrative.mock.calls[0][0]).toContain(experience.designBrief);
    expect(compressor.compressFrontendNarrative.mock.calls[0][0]).not.toContain('/api/');
    expectApi(result, blueprint.api);
    expect(result).toContain(experience.designBrief);
    expect(result).toContain('/ [public] Home');
    expect(result).toContain('Initial destination: /');
    expect(result).toContain('anonymous visitor inquiries');
    expect(Buffer.byteLength(result)).toBeLessThan(8000);
  });

  it('rejects contracts that cannot fit the restored hard budget before spending on compression', async () => {
    const compressor = { compressFrontendNarrative: jest.fn() };
    const service = new BlueprintPromptService(compressor as any);
    const api: any = [{ method: 'GET', path: '/api/photos', responseShape: 'x'.repeat(5000) }];
    await expect(service.prepareFrontendPrompt({ api } as any, experience)).rejects.toThrow('5000-byte');
    expect(compressor.compressFrontendNarrative).not.toHaveBeenCalled();
  });

  it('rejects an oversized or visually incomplete compressed brief before frontend generation', async () => {
    const blueprint: any = { projectName: 'Studio', api: [] };
    const long = { ...experience, functionalBrief: 'Workflow. '.repeat(600) };
    const compressor = { compressFrontendNarrative: jest.fn().mockResolvedValue('Generic dashboard') };
    await expect(new BlueprintPromptService(compressor as any).prepareFrontendPrompt(blueprint, long)).rejects.toThrow('omitted an exact color');
    compressor.compressFrontendNarrative.mockResolvedValue(experience.designBrief + 'x'.repeat(5000));
    await expect(new BlueprintPromptService(compressor as any).prepareFrontendPrompt(blueprint, long)).rejects.toThrow('5000-byte');
  });

  it('preserves the full design, routes, enums and response shapes without truncation', () => {
    const responseShape = '{ projects: [{ id: string, title: string, description: string, imageUrl: string, location: string, year: number, published: boolean }], nextCursor: string | null }';
    const blueprint: any = { projectName: 'Framehouse', summary: 'Photography', dataModels: [], features: [], api: [{ method: 'GET', path: '/api/public/:ownerId/projects', access: 'public', requestBody: [], responseShape }] };
    const prompt = new BlueprintPromptService().createMinimalV0FrontendPrompt('Original', blueprint, experience);
    expect(prompt).toContain(experience.designBrief);
    expect(prompt).toContain(responseShape);
    expect(prompt).toContain('"access":"public"');
    expect(prompt).toContain('Initial destination: /');
    expect(prompt).toContain('Do not redirect public visitors to login');
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(32000);
  });

  it('rejects oversized full contracts without silently dropping endpoints', () => {
    const blueprint: any = { projectName: 'Big app', api: [{ method: 'GET', path: '/api/items', responseShape: 'x'.repeat(33000) }] };
    expect(() => new BlueprintPromptService().createFrontendPrompt('', blueprint, experience)).toThrow('was not truncated');
  });

  it('enforces the design budget in UTF-8 bytes', () => {
    expect(() => new BlueprintPromptService().createFrontendPrompt('', {} as any, { ...experience, designBrief: '美'.repeat(2100) })).toThrow('6000-byte');
  });

  it('turns the shared API contract into a frontend-only v0 prompt', () => {
    const blueprint: FullStackBlueprint = {
      projectName: 'Tasks',
      summary: 'Task tracker',
      features: ['Create tasks'],
      dataModels: [],
      api: [
        {
          method: 'POST',
          path: '/api/tasks',
          description: 'Create a task',
          requestBody: [{ name: 'title', type: 'string', required: true }],
          responseShape: 'Task',
        },
      ],
    };

    const prompt = new BlueprintPromptService().createFrontendPrompt('Build tasks', blueprint);

    expect(prompt).toContain('POST');
    expect(prompt).toContain('/api/tasks');
    expect(prompt).toContain('globalThis.__WEBGENIUS_API_BASE__');
    expect(prompt).toContain("fetch(API_BASE + '/api/tasks')");
    expect(prompt).toContain('Do not generate API routes');
  });

  it('creates a compact production v0 prompt from a generic API plan', () => {
    const blueprint: FullStackBlueprint = {
      projectName: 'Gym Desk',
      summary: 'Membership, class booking, and trainer scheduling',
      features: ['Members', 'Classes', 'Bookings'],
      dataModels: [
        { name: 'Member', fields: [{ name: 'name', type: 'string', required: true }] },
        { name: 'Class', fields: [{ name: 'title', type: 'string', required: true }] },
      ],
      api: [
        {
          method: 'GET',
          path: '/api/members',
          description: 'List members',
          requestBody: [],
          responseShape: 'Member[]',
        },
        {
          method: 'POST',
          path: '/api/bookings',
          description: 'Create booking',
          requestBody: [{ name: 'memberId', type: 'string', required: true }],
          responseShape: 'Booking',
        },
      ],
    };

    const service = new BlueprintPromptService();
    const prompt = service.createMinimalV0FrontendPrompt('Build a gym app', blueprint);
    const systemPrompt = service.createMinimalV0SystemPrompt();

    expect(prompt).toContain('App: Gym Desk');
    expect(prompt).toContain('GET /api/members');
    expect(prompt).toContain('POST /api/bookings body memberId:string');
    expect(prompt).toContain("API_BASE = globalThis.__WEBGENIUS_API_BASE__ || ''");
    expect(prompt).not.toContain('routes.js');
    expect(prompt).not.toContain('backendFiles');
    expect(prompt.length).toBeLessThan(3_500);
    expect(systemPrompt.length).toBeLessThan(2_000);
  });
});

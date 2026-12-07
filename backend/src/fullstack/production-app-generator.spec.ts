import axios from 'axios';
import * as fs from 'fs/promises';
import { Server } from 'http';
import * as os from 'os';
import * as path from 'path';
import * as vm from 'vm';
import ts from 'typescript';
import { AppPlannerService } from './app-planner.service';
import { BackendBuilderService } from './backend-builder.service';
import { BlueprintPromptService } from './blueprint-prompt.service';
import { GenerationValidatorService } from './generation-validator.service';
import { ProjectMergerService } from './project-merger.service';
import { FrontendBuilderService } from './frontend-builder.service';
import { FullStackCoordinatorService } from './fullstack-coordinator.service';

const dynamicPlan: any = {
  blueprint: {
    projectName: 'Inventory Desk',
    summary: 'Inventory and vendor management',
    features: ['Products'],
    dataModels: [{ name: 'Product', fields: [{ name: 'name', type: 'string', required: true }] }],
    api: [
      { method: 'GET', path: '/api/products', description: 'List products', requestBody: [], responseShape: 'Product[]' },
      { method: 'POST', path: '/api/products', description: 'Create product', requestBody: [{ name: 'name', type: 'string', required: true }], responseShape: 'Product' },
    ],
  },
  backendFiles: [
    { path: 'routes.js', content: 'module.exports = function(app) {};' },
    { path: 'package.json', content: '{}' },
    { path: 'data.json', content: '{}' },
    { path: 'server.js', content: '' },
    { path: 'auth.js', content: '' },
  ],
  backendStatus: 'generated',
};

function loadGeneratedSource(source: string, resolve: (name: string) => any, directory: string) {
  const compiled = vm.runInThisContext(`(function(require, module, __dirname) { ${source}\n})`);
  const module = { exports: {} };
  compiled(resolve, module, directory);
  return module.exports as any;
}

describe('Production app generator', () => {
  const validator = new GenerationValidatorService();
  const planner = new AppPlannerService();
  const builder = new BackendBuilderService(validator);

  it('creates a V2 core CRM blueprint with required modules and APIs', () => {
    const blueprint = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');

    expect(blueprint.blueprintVersion).toBe(2);
    expect(blueprint.modules?.map((module) => module.key)).toEqual(expect.arrayContaining([
      'dashboard', 'contacts', 'companies', 'deals', 'tasks', 'notes',
    ]));
    expect(blueprint.api.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual(expect.arrayContaining([
      'GET /api/dashboard',
      'GET /api/contacts',
      'POST /api/companies',
      'PATCH /api/deals/:id',
      'DELETE /api/notes/:id',
    ]));
    expect(() => validator.validateProductionCrmBlueprint(blueprint)).not.toThrow();
  });

  it('rejects duplicate endpoints, missing modules, and invalid relations', () => {
    const duplicate = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    duplicate.api.push({ ...duplicate.api[0] });
    expect(() => validator.validateProductionCrmBlueprint(duplicate)).toThrow('Duplicate API endpoint');

    const missingModule = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    missingModule.modules = missingModule.modules?.filter((module) => module.key !== 'contacts');
    expect(() => validator.validateProductionCrmBlueprint(missingModule)).toThrow('missing modules');

    const invalidRelation = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    invalidRelation.relations?.push({ from: 'Ghost', to: 'Company', type: 'many-to-one', field: 'companyId' });
    expect(() => validator.validateProductionCrmBlueprint(invalidRelation)).toThrow('Invalid relation');
  });

  it('builds safe modular backend files for the CRM runtime', () => {
    const blueprint = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    const files = builder.buildProductionCrmBackend(blueprint);

    expect(files.map((file) => file.path)).toEqual(expect.arrayContaining([
      'routes.js', 'package.json', 'data.json', 'server.js', 'auth.js',
    ]));
    expect(files.find((file) => file.path === 'routes.js')?.content).toContain("app.get('/api/dashboard'");
    expect(files.find((file) => file.path === 'routes.js')?.content).toContain('registerCrud(app, entity)');
    expect(() => validator.validateBackendFiles(files)).not.toThrow();
  });

  it('accepts safe object-style route exports in generated backend files', () => {
    expect(() => validator.validateBackendFiles([
      {
        path: 'routes.js',
        content: [
          'function registerRoutes(app) {',
          "  app.get('/api/items', (req, res) => res.json([]));",
          '}',
          'exports.registerRoutes = registerRoutes;',
        ].join('\n'),
      },
      { path: 'package.json', content: JSON.stringify({ dependencies: { express: '4.21.2' } }) },
      { path: 'data.json', content: '{}' },
    ])).not.toThrow();
  });

  it('preserves multi-module APIs through merge and frontend prompting', () => {
    const blueprint = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    const backendFiles = builder.buildProductionCrmBackend(blueprint);
    const prompt = new BlueprintPromptService().createMinimalV0FrontendPrompt('Build a CRM', blueprint);
    const project = new ProjectMergerService(validator).merge({ blueprint, backendFiles }, prompt);

    expect(project.backendFiles).toHaveLength(6);
    expect(project.frontendPrompt).toContain('App: SalesPilot');
    expect(project.frontendPrompt).toContain('Contacts:');
    expect(project.frontendPrompt).toContain('/api/deals');
    expect(project.frontendPrompt).not.toContain('routes.js');
    expect(project.frontendPrompt.length).toBeLessThan(4_000);
  });

  it('emits parseable React app frontend source', () => {
    const blueprint = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    const frontend = new FrontendBuilderService().buildContractFrontend(blueprint);
    const app = frontend.components.find((file) => file.path === 'src/App.jsx');
    expect(app?.code).toContain('const API_BASE = globalThis.__WEBGENIUS_API_BASE__');
    expect(app?.code).toContain('/api/contacts');
    const result = ts.transpileModule(app?.code || '', {
      compilerOptions: { jsx: ts.JsxEmit.React, allowJs: true },
      reportDiagnostics: true,
    });
    expect((result.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)).toHaveLength(0);
  });

  it('emits generic multi-page frontend from any backend blueprint', () => {
    const blueprint: any = {
      projectName: 'Inventory Desk',
      summary: 'Inventory and vendor management',
      features: ['Products', 'Vendors'],
      dataModels: [
        { name: 'Product', fields: [{ name: 'name', type: 'string', required: true }, { name: 'stock', type: 'number', required: false }] },
        { name: 'Vendor', fields: [{ name: 'name', type: 'string', required: true }, { name: 'email', type: 'string', required: false }] },
      ],
      api: [
        { method: 'GET', path: '/api/products', description: 'List products', requestBody: [], responseShape: 'Product[]' },
        { method: 'POST', path: '/api/products', description: 'Create product', requestBody: [{ name: 'name', type: 'string', required: true }, { name: 'stock', type: 'number', required: false }], responseShape: 'Product' },
        { method: 'GET', path: '/api/vendors', description: 'List vendors', requestBody: [], responseShape: 'Vendor[]' },
        { method: 'POST', path: '/api/vendors', description: 'Create vendor', requestBody: [{ name: 'name', type: 'string', required: true }], responseShape: 'Vendor' },
      ],
    };
    const frontend = new FrontendBuilderService().buildContractFrontend(blueprint);
    const app = frontend.components[0].code;

    expect(app).toContain('/api/products');
    expect(app).toContain('/api/vendors');
    expect(app).toContain('Inventory Desk');
    const result = ts.transpileModule(app, {
      compilerOptions: { jsx: ts.JsxEmit.React, allowJs: true },
      reportDiagnostics: true,
    });
    expect((result.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)).toHaveLength(0);
  });

  it('boots the generated CRM backend and owner-scopes records', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'webgenius-crm-test-'));
    const blueprint = planner.createProductionCrmBlueprint('Build a CRM', 'SalesPilot');
    const files = builder.buildProductionCrmBackend(blueprint);
    await fs.writeFile(path.join(directory, 'data.json'), files.find((file) => file.path === 'data.json')!.content, 'utf8');
    const authFactory = loadGeneratedSource(files.find((file) => file.path === 'auth.js')!.content, require, directory);
    const routes = loadGeneratedSource(files.find((file) => file.path === 'routes.js')!.content, require, directory);
    const app = loadGeneratedSource(files.find((file) => file.path === 'server.js')!.content, (name) => {
      if (name === './auth') return () => authFactory({ storePath: path.join(directory, 'auth-data.json') });
      if (name === './routes') return routes;
      if (name === 'dotenv') return { config: () => {} };
      return require(name);
    }, directory);
    const server = await new Promise<Server>((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const baseURL = `http://127.0.0.1:${(server.address() as any).port}`;
    const request = (method: string, url: string, data?: any, token?: string) => axios.request({
      baseURL,
      method,
      url,
      data,
      proxy: false,
      validateStatus: () => true,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    try {
      expect((await request('GET', '/api/health')).status).toBe(200);
      const first = await request('POST', '/api/auth/signup', {
        email: 'owner@example.com',
        password: 'A long test password!',
        name: 'Owner',
      });
      const second = await request('POST', '/api/auth/signup', {
        email: 'other@example.com',
        password: 'A long test password!',
        name: 'Other',
      });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);

      const created = await request('POST', '/api/contacts', {
        name: 'Ada Lovelace',
        email: 'ada@example.com',
      }, first.data.token);
      expect(created.status).toBe(201);
      expect(created.data).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com' });
      expect(created.data.userId).toBeUndefined();

      const ownContacts = await request('GET', '/api/contacts', undefined, first.data.token);
      const otherContacts = await request('GET', '/api/contacts', undefined, second.data.token);
      expect(ownContacts.data).toHaveLength(1);
      expect(otherContacts.data).toHaveLength(0);
      expect((await request('GET', '/api/dashboard', undefined, first.data.token)).data.contactCount).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('production app coordinator uses OpenAI backend plan plus one-shot compact v0 frontend generation', async () => {
    const saved: any = {
      id: { toString: () => '507f1f77bcf86cd799439011' },
      userId: 'user-1',
      websiteName: 'CRM',
      framework: 'react',
    };
    const repo: any = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ ...value, id: saved.id })),
      findOne: jest.fn(async () => ({ ...saved, id: saved.id })),
    };
    const websiteService: any = {
      generateWebsite: jest.fn(async () => saved),
      rebuildReactPreview: jest.fn(async () => saved),
    };
    const runtime: any = {
      start: jest.fn(async () => ({ ...saved, backendStatus: 'running' })),
    };
    const coordinator = new FullStackCoordinatorService(
      { generate: jest.fn(), generateDirect: jest.fn(async () => dynamicPlan) } as any,
      new BlueprintPromptService(),
      new ProjectMergerService(validator),
      websiteService,
      runtime,
      planner,
      builder,
      new FrontendBuilderService(),
      validator,
      repo,
      { plan: jest.fn(async (prompt: string) => ({ version: 1, functionalBrief: prompt, designBrief: 'Product-specific editorial typography, strong hierarchy and responsive layouts.', pages: [{ path: '/', name: 'Inventory', purpose: 'Manage inventory', access: 'authenticated' }], initialDestination: '/' })) } as any,
    );

    const result = await coordinator.generate('user-1', 'Build inventory management', 'Inventory Desk', 'production-app');

    expect(result.backendStatus).toBe('running');
    expect(websiteService.generateWebsite).toHaveBeenCalledTimes(1);
    const call = websiteService.generateWebsite.mock.calls[0];
    expect(call[1]).toContain('Inventory Desk');
    expect(call[1]).toContain('/api/products');
    expect(call[8]).toMatchObject({
      maxAttempts: 1,
      retryWithSync: false,
      promptHardLimitBytes: 5000,
      label: 'fullstack-production-v0',
    });
    expect(call[8].systemPromptOverride.length).toBeLessThan(2_000);
    expect(websiteService.rebuildReactPreview).toHaveBeenCalledWith('507f1f77bcf86cd799439011', 'user-1');
    expect(runtime.start).toHaveBeenCalledWith('507f1f77bcf86cd799439011', 'user-1');
    expect(repo.save.mock.calls[0][0].backendFiles).toEqual(dynamicPlan.backendFiles);
    expect(repo.save.mock.calls[0][0].fullStackBlueprint).toEqual(dynamicPlan.blueprint);
  });

  it('delegates full-stack visual edits to the existing website edit flow', async () => {
    const websiteId = '507f1f77bcf86cd799439011';
    const existing: any = {
      id: { toString: () => websiteId },
      userId: 'user-1',
      websiteName: 'Inventory Desk',
      framework: 'react',
      fullStackBlueprint: dynamicPlan.blueprint,
      backendFiles: dynamicPlan.backendFiles,
    };
    const repo: any = {
      findOne: jest.fn(async () => existing),
      save: jest.fn(async (value) => value),
    };
    const websiteService: any = {
      editWebsite: jest.fn(async () => ({ ...existing, id: websiteId, websiteName: 'Inventory Desk' })),
      rebuildReactPreview: jest.fn(),
    };
    const runtime: any = { stop: jest.fn(), start: jest.fn() };
    const openAI: any = {
      generate: jest.fn(),
      generateDirect: jest.fn(),
      edit: jest.fn(),
      classifyEditImpact: jest.fn(async () => ({ mode: 'frontend', reason: 'visual-only change' })),
    };
    const coordinator = new FullStackCoordinatorService(
      openAI,
      new BlueprintPromptService(),
      new ProjectMergerService(validator),
      websiteService,
      runtime,
      planner,
      builder,
      new FrontendBuilderService(),
      validator,
      repo,
      { plan: jest.fn(async (prompt: string) => ({ version: 1, functionalBrief: prompt, designBrief: 'Product-specific editorial typography, strong hierarchy and responsive layouts.', pages: [{ path: '/', name: 'Inventory', purpose: 'Manage inventory', access: 'authenticated' }], initialDestination: '/' })) } as any,
    );

    const result = await coordinator.edit('user-1', websiteId, { editPrompt: 'make the primary button blue' } as any);

    expect(result.editMode).toBe('frontend');
    expect(openAI.classifyEditImpact).toHaveBeenCalledWith(
      existing.fullStackBlueprint,
      'make the primary button blue',
      'Inventory Desk',
    );
    expect(websiteService.editWebsite).toHaveBeenCalledWith(
      websiteId,
      'user-1',
      'make the primary button blue',
      'react',
      undefined,
      undefined,
    );
    expect(openAI.edit).not.toHaveBeenCalled();
    expect(runtime.start).not.toHaveBeenCalled();
  });

  it('updates backend-impacting full-stack edits while preserving existing data.json', async () => {
    const websiteId = '507f1f77bcf86cd799439011';
    const currentFiles = [
      { path: 'routes.js', content: 'module.exports = function(app) {};' },
      { path: 'package.json', content: JSON.stringify({ dependencies: { express: '4.21.2' } }) },
      { path: 'data.json', content: '{"products":[{"id":"p1","name":"Desk"}]}' },
      { path: 'server.js', content: '' },
      { path: 'auth.js', content: '' },
    ];
    const existing: any = {
      id: { toString: () => websiteId },
      userId: 'user-1',
      websiteName: 'Inventory Desk',
      framework: 'react',
      prompt: 'Build inventory',
      fullStackBlueprint: dynamicPlan.blueprint,
      backendFiles: currentFiles,
    };
    const editedPlan: any = {
      blueprint: {
        ...dynamicPlan.blueprint,
        dataModels: [{ name: 'Product', fields: [{ name: 'name', type: 'string', required: true }, { name: 'status', type: 'string', required: false }] }],
        api: dynamicPlan.blueprint.api,
      },
      backendFiles: [
        { path: 'routes.js', content: 'module.exports = function(app) {};' },
        { path: 'package.json', content: JSON.stringify({ dependencies: { express: '4.21.2', cors: '2.8.5', dotenv: '16.6.1' } }) },
        { path: 'data.json', content: '{"products":[]}' },
        { path: 'server.js', content: '' },
        { path: 'auth.js', content: '' },
      ],
    };
    const repo: any = {
      findOne: jest.fn(async () => existing),
      save: jest.fn(async (value) => ({ ...value, id: existing.id })),
    };
    const websiteService: any = {
      editWebsite: jest.fn(async () => ({ ...existing, id: websiteId })),
      rebuildReactPreview: jest.fn(async () => ({ ...existing, id: existing.id })),
    };
    const runtime: any = {
      stop: jest.fn(async () => ({ ...existing, backendStatus: 'stopped' })),
      start: jest.fn(async () => ({ ...existing, backendStatus: 'running' })),
    };
    const coordinator = new FullStackCoordinatorService(
      {
        generate: jest.fn(),
        generateDirect: jest.fn(),
        edit: jest.fn(async () => editedPlan),
        classifyEditImpact: jest.fn(async () => ({ mode: 'fullstack', reason: 'adds a persisted Product field' })),
      } as any,
      new BlueprintPromptService(),
      new ProjectMergerService(validator),
      websiteService,
      runtime,
      planner,
      builder,
      new FrontendBuilderService(),
      validator,
      repo,
      { plan: jest.fn(async (prompt: string) => ({ version: 1, functionalBrief: prompt, designBrief: 'Product-specific editorial typography, strong hierarchy and responsive layouts.', pages: [{ path: '/', name: 'Inventory', purpose: 'Manage inventory', access: 'authenticated' }], initialDestination: '/' })) } as any,
    );

    const result = await coordinator.edit('user-1', websiteId, { editPrompt: 'add a status field to products and save it' } as any);

    expect(result.editMode).toBe('fullstack');
    expect(websiteService.editWebsite.mock.calls[0][2]).toContain('UPDATED backend contract');
    expect(repo.save).toHaveBeenCalled();
    const saved = repo.save.mock.calls[0][0];
    expect(saved.backendFiles.find((file: any) => file.path === 'data.json')?.content).toBe(currentFiles[2].content);
    expect(saved.fullStackBlueprint.dataModels[0].fields.map((field: any) => field.name)).toContain('status');
    expect(websiteService.rebuildReactPreview).toHaveBeenCalledWith(websiteId, 'user-1');
    expect(runtime.stop).toHaveBeenCalledWith(websiteId, 'user-1');
    expect(runtime.start).toHaveBeenCalledWith(websiteId, 'user-1');
  });

  it('forces the frontend prompt to add controls for new backend request fields like priority', async () => {
    const websiteId = '507f1f77bcf86cd799439011';
    const existing: any = {
      id: { toString: () => websiteId },
      userId: 'user-1',
      websiteName: 'todo',
      framework: 'react',
      prompt: 'Create a todo app',
      fullStackBlueprint: {
        projectName: 'todo',
        summary: 'Todo app',
        features: ['Todos'],
        dataModels: [{ name: 'Todo', fields: [{ name: 'title', type: 'string', required: true }] }],
        api: [
          { method: 'GET', path: '/api/todos', description: 'List todos', requestBody: [], responseShape: 'Todo[]' },
          { method: 'POST', path: '/api/todos', description: 'Create todo', requestBody: [{ name: 'title', type: 'string', required: true }], responseShape: 'Todo' },
          { method: 'PATCH', path: '/api/todos/:id', description: 'Update todo', requestBody: [{ name: 'title', type: 'string', required: false }], responseShape: 'Todo' },
        ],
      },
      backendFiles: [
        { path: 'routes.js', content: 'module.exports = function(app) {};' },
        { path: 'package.json', content: JSON.stringify({ dependencies: { express: '4.21.2' } }) },
        { path: 'data.json', content: '{"todos":[]}' },
      ],
    };
    const editedPlan: any = {
      blueprint: {
        ...existing.fullStackBlueprint,
        dataModels: [{ name: 'Todo', fields: [{ name: 'title', type: 'string', required: true }, { name: 'priority', type: 'string', required: true }] }],
        api: [
          existing.fullStackBlueprint.api[0],
          {
            method: 'POST',
            path: '/api/todos',
            description: 'Create todo',
            requestBody: [
              { name: 'title', type: 'string', required: true },
              { name: 'priority', type: 'string', required: true },
            ],
            responseShape: 'Todo',
          },
          {
            method: 'PATCH',
            path: '/api/todos/:id',
            description: 'Update todo',
            requestBody: [
              { name: 'title', type: 'string', required: false },
              { name: 'priority', type: 'string', required: false },
            ],
            responseShape: 'Todo',
          },
        ],
      },
      backendFiles: existing.backendFiles,
    };
    const repo: any = {
      findOne: jest.fn(async () => existing),
      save: jest.fn(async (value) => ({ ...value, id: existing.id })),
    };
    const websiteService: any = {
      editWebsite: jest.fn(async () => ({ ...existing, id: websiteId })),
      rebuildReactPreview: jest.fn(async () => ({ ...existing, id: existing.id })),
    };
    const runtime: any = {
      stop: jest.fn(async () => ({ ...existing, backendStatus: 'stopped' })),
      start: jest.fn(async () => ({ ...existing, backendStatus: 'running' })),
    };
    const coordinator = new FullStackCoordinatorService(
      {
        generate: jest.fn(),
        generateDirect: jest.fn(),
        edit: jest.fn(async () => editedPlan),
        classifyEditImpact: jest.fn(async () => ({ mode: 'fullstack', reason: 'adds priority field' })),
      } as any,
      new BlueprintPromptService(),
      new ProjectMergerService(validator),
      websiteService,
      runtime,
      planner,
      builder,
      new FrontendBuilderService(),
      validator,
      repo,
      { plan: jest.fn(async (prompt: string) => ({ version: 1, functionalBrief: prompt, designBrief: 'Product-specific editorial typography, strong hierarchy and responsive layouts.', pages: [{ path: '/', name: 'Inventory', purpose: 'Manage inventory', access: 'authenticated' }], initialDestination: '/' })) } as any,
    );

    await coordinator.edit('user-1', websiteId, { editPrompt: 'add priority field low medium high to todos' } as any);

    const frontendPrompt = websiteService.editWebsite.mock.calls[0][2];
    expect(frontendPrompt).toContain('priority on POST /api/todos: required string');
    expect(frontendPrompt).toContain('Render a select control with options: low, medium, high');
    expect(frontendPrompt).toContain('Every field in POST/PATCH requestBody must have a visible create/edit form control');
    expect(frontendPrompt).toContain('Include every visible form field in the POST/PATCH JSON body');
    expect(frontendPrompt).toContain('Render new fields in todo/task/item cards');
  });

  it('overrides a frontend LLM intent when the edit adds a persisted todo field', async () => {
    const websiteId = '507f1f77bcf86cd799439011';
    const existing: any = {
      id: { toString: () => websiteId },
      userId: 'user-1',
      websiteName: 'todo',
      framework: 'react',
      prompt: 'Create a todo app with title and completed status',
      fullStackBlueprint: dynamicPlan.blueprint,
      backendFiles: dynamicPlan.backendFiles,
    };
    const editedPlan: any = {
      blueprint: {
        ...dynamicPlan.blueprint,
        dataModels: [{ name: 'Todo', fields: [{ name: 'title', type: 'string', required: true }, { name: 'dueDate', type: 'string', required: false }] }],
      },
      backendFiles: dynamicPlan.backendFiles,
    };
    const repo: any = {
      findOne: jest.fn(async () => existing),
      save: jest.fn(async (value) => ({ ...value, id: existing.id })),
    };
    const websiteService: any = {
      editWebsite: jest.fn(async () => ({ ...existing, id: websiteId })),
      rebuildReactPreview: jest.fn(async () => ({ ...existing, id: existing.id })),
    };
    const runtime: any = {
      stop: jest.fn(async () => ({ ...existing, backendStatus: 'stopped' })),
      start: jest.fn(async () => ({ ...existing, backendStatus: 'running' })),
    };
    const openAI: any = {
      generate: jest.fn(),
      generateDirect: jest.fn(),
      edit: jest.fn(async () => editedPlan),
      classifyEditImpact: jest.fn(async () => ({ mode: 'frontend', reason: 'mistaken visual classification' })),
    };
    const coordinator = new FullStackCoordinatorService(
      openAI,
      new BlueprintPromptService(),
      new ProjectMergerService(validator),
      websiteService,
      runtime,
      planner,
      builder,
      new FrontendBuilderService(),
      validator,
      repo,
      { plan: jest.fn(async (prompt: string) => ({ version: 1, functionalBrief: prompt, designBrief: 'Product-specific editorial typography, strong hierarchy and responsive layouts.', pages: [{ path: '/', name: 'Inventory', purpose: 'Manage inventory', access: 'authenticated' }], initialDestination: '/' })) } as any,
    );

    const result = await coordinator.edit('user-1', websiteId, { editPrompt: 'add due date to todos' } as any);

    expect(result.editMode).toBe('fullstack');
    expect(result.editIntentReason).toContain('Safety override');
    expect(openAI.edit).toHaveBeenCalled();
    expect(websiteService.editWebsite.mock.calls[0][2]).toContain('UPDATED backend contract');
    expect(runtime.start).toHaveBeenCalledWith(websiteId, 'user-1');
  });
});

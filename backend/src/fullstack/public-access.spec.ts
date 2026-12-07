import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as vm from 'vm';
import { Server } from 'http';
import axios from 'axios';
import { GENERATED_AUTH_SOURCE, GENERATED_SERVER_SOURCE } from './generated-auth.template';
import { compileAccessPolicy, withAccessPolicy } from './access-policy';

function load(source: string, resolve: (name: string) => any, directory: string) {
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,__dirname){${source}\n})`)(resolve, module, directory);
  return module.exports as any;
}
const blueprint: any = { api: [
  { method: 'GET', path: '/api/public/:ownerId/projects', access: 'public' },
  { method: 'POST', path: '/api/public/:ownerId/inquiries', access: 'public', requestBody: [{ name: 'message', type: 'string', required: true }] },
  { method: 'GET', path: '/api/inquiries', access: 'authenticated' },
] };

describe('Compiled public/private backend access (real HTTP)', () => {
  let directory: string;
  let server: Server;
  let baseURL: string;
  let alice: any;
  let bob: any;
  const inquiries: any[] = [];
  const projects: any[] = [];
  const request = (method: string, url: string, data?: any, token?: string) => axios.request({ baseURL, method, url, data, proxy: false, validateStatus: () => true, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'webgenius-public-test-'));
    await fs.writeFile(path.join(directory, 'access-policy.json'), compileAccessPolicy(blueprint));
    const authFactory = load(GENERATED_AUTH_SOURCE, require, directory);
    const app = load(GENERATED_SERVER_SOURCE, (name) => {
      if (name === './auth') return () => authFactory({ storePath: path.join(directory, 'auth-data.json') });
      if (name === 'dotenv') return { config: () => {} };
      if (name === './routes') return (application: any) => {
        application.get('/api/public/:ownerId/projects', (req, res) => res.json(projects.filter((project) => project.userId === req.publicOwner.id && project.published === true).map(({ title }) => ({ title }))));
        application.post('/api/public/:ownerId/inquiries', (req, res) => {
          if (typeof req.body.message !== 'string' || !req.body.message.trim()) return res.status(400).json({ message: 'Message required' });
          inquiries.push({ userId: req.publicOwner.id, message: req.body.message });
          res.status(201).json({ ok: true });
        });
        application.get('/api/inquiries', (req, res) => res.json(inquiries.filter((inquiry) => inquiry.userId === req.user.id)));
        application.delete('/api/public/:ownerId/projects', (_req, res) => res.json({ shouldBeProtected: true }));
        application.get('/api/public/:ownerId/unlisted', (_req, res) => res.json({ shouldBeProtected: true }));
      };
      return require(name);
    }, directory);
    server = await new Promise<Server>((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    baseURL = `http://127.0.0.1:${(server.address() as any).port}`;
    alice = (await request('POST', '/api/auth/signup', { email: 'alice@example.test', password: 'Very long test password!', name: 'Alice' })).data;
    bob = (await request('POST', '/api/auth/signup', { email: 'bob@example.test', password: 'Very long test password!', name: 'Bob' })).data;
    projects.push({ userId: alice.user.id, published: true, title: 'Published', privateNote: 'secret' }, { userId: alice.user.id, published: false, title: 'Draft' }, { userId: bob.user.id, published: true, title: 'Other account' });
  }, 20000);
  afterAll(async () => {
    if (server?.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (directory && path.dirname(directory) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith('webgenius-public-test-')) await fs.rm(directory, { recursive: true, force: true });
  });

  it('allows published browsing without login and excludes drafts, foreign records and private fields', async () => {
    const response = await request('GET', `/api/public/${alice.user.id}/projects`);
    expect(response.status).toBe(200);
    expect(response.data).toEqual([{ title: 'Published' }]);
  });

  it('assigns anonymous submissions to the resolved owner and keeps inquiry reads private', async () => {
    const response = await request('POST', `/api/public/${alice.user.id}/inquiries`, { message: 'A real inquiry' });
    expect(response.status).toBe(201);
    expect((await request('GET', '/api/inquiries')).status).toBe(401);
    expect((await request('GET', '/api/inquiries', undefined, alice.token)).data).toEqual([{ userId: alice.user.id, message: 'A real inquiry' }]);
    expect((await request('GET', '/api/inquiries', undefined, bob.token)).data).toEqual([]);
  });

  it('rejects unknown owners, body ownership spoofing and invalid submissions', async () => {
    expect((await request('GET', '/api/public/missing/projects')).status).toBe(404);
    expect((await request('POST', `/api/public/${alice.user.id}/inquiries`, { userId: bob.user.id, message: 'Spoof' })).status).toBe(400);
    expect((await request('POST', `/api/public/${alice.user.id}/inquiries`, {})).status).toBe(400);
  });

  it('does not open other methods, HEAD, unlisted paths or near-matching paths', async () => {
    for (const [method, url] of [['DELETE', `/api/public/${alice.user.id}/projects`], ['HEAD', `/api/public/${alice.user.id}/projects`], ['GET', `/api/public/${alice.user.id}/unlisted`], ['GET', `/api/public/${alice.user.id}/projects-extra`]]) {
      expect((await request(method, url)).status).toBe(401);
    }
  });
});

describe('Access policy compiler', () => {
  it.each([
    { method: 'DELETE', path: '/api/public/:ownerId/items' },
    { method: 'GET', path: '/api/private' },
    { method: 'GET', path: '/api/public/:ownerId/*' },
    { method: 'POST', path: '/api/public/:ownerId/items', requestBody: [{ name: 'userId' }] },
  ])('rejects an unsafe public declaration', (endpoint) => {
    expect(() => compileAccessPolicy({ api: [{ ...endpoint, access: 'public' }] } as any)).toThrow();
  });
  it('ignores model-supplied manifests and defaults missing access to protected', () => {
    const files = withAccessPolicy([{ path: 'access-policy.json', content: '{"routes":["*"]}' }], { api: [{ method: 'GET', path: '/api/old' }] } as any);
    expect(JSON.parse(files[0].content)).toEqual({ version: 1, routes: [] });
  });
  it('rejects overlapping public/private namespaces rather than opening private routes', () => {
    expect(() => compileAccessPolicy({ api: [...blueprint.api, { method: 'GET', path: '/api/public/:ownerId/projects/drafts', access: 'authenticated' }] } as any)).toThrow('namespace');
  });
});

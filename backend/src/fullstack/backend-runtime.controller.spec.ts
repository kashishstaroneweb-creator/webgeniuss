import axios from 'axios';
import { BackendRuntimeController } from './backend-runtime.controller';

describe('Generated backend gateway authentication', () => {
  afterEach(() => jest.restoreAllMocks());
  it('forwards the generated app bearer token and preserves auth errors without caching', async () => {
    const upstream = jest.spyOn(axios, 'request').mockResolvedValue({ status: 401, headers: {}, data: { message: 'Expired' } });
    const controller = new BackendRuntimeController({ getRuntime: () => ({ port: 4100 }) } as any);
    const req = { method: 'GET', params: { 0: 'auth/me' }, query: {}, get: (name: string) => name === 'authorization' ? 'Bearer generated-app-token' : undefined };
    const res = { status: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), send: jest.fn() };
    await controller.proxy('project', req as any, res as any);
    expect(upstream).toHaveBeenCalledWith(expect.objectContaining({ headers: { 'content-type': 'application/json', authorization: 'Bearer generated-app-token' } }));
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('starts stopped public preview runtimes without requiring the WebGenius owner user id', async () => {
    const upstream = jest.spyOn(axios, 'request').mockResolvedValue({ status: 200, headers: {}, data: { token: 'generated-token' } });
    let runtime: any;
    const runtimes = {
      getRuntime: jest.fn(() => runtime),
      startPublicPreview: jest.fn(async () => {
        runtime = { port: 4101 };
      }),
      start: jest.fn(),
    };
    const controller = new BackendRuntimeController(runtimes as any);
    const req = {
      method: 'POST',
      params: { 0: 'auth/login' },
      query: {},
      body: { email: 'a@test.com', password: 'password123456' },
      get: (name: string) => name === 'content-type' ? 'application/json' : undefined,
    };
    const res = { status: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), send: jest.fn() };

    await controller.proxy('507f1f77bcf86cd799439011', req as any, res as any);

    expect(runtimes.startPublicPreview).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
    expect(runtimes.start).not.toHaveBeenCalled();
    expect(upstream).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://127.0.0.1:4101/api/auth/login',
      data: { email: 'a@test.com', password: 'password123456' },
    }));
    expect(res.status).toHaveBeenCalledWith(200);
  });
});

import { FullStackPlan } from './fullstack.types';

export function addAuthenticationContract(plan: FullStackPlan): void {
  const user = "{ id: string, email: string, name: string, role: 'admin' | 'user' }";
  const credentials = [
    { name: 'email', type: 'string', required: true },
    { name: 'password', type: 'string (12–128 characters)', required: true },
  ];
  plan.blueprint.api = plan.blueprint.api.filter((endpoint) =>
    endpoint.path !== '/api/health' && !/^\/api\/(?:auth|admin)(?:\/|$)/.test(endpoint.path));
  plan.blueprint.api.push(
    { method: 'GET', path: '/api/health', description: 'Public health check', requestBody: [], responseShape: '{ ok: true }' },
    { method: 'POST', path: '/api/auth/signup', description: 'Public registration; 201 on success, 400 invalid fields, 409 duplicate email, 429 rate limited',
      requestBody: [...credentials, { name: 'name', type: 'string (at most 100 characters)', required: false }],
      responseShape: `{ user: ${user}, token: string, expiresAt: string (ISO date, 24 hours) }` },
    { method: 'POST', path: '/api/auth/login', description: 'Public login; 401 invalid credentials, 429 rate limited',
      requestBody: credentials, responseShape: `{ user: ${user}, token: string, expiresAt: string (ISO date, 24 hours) }` },
    { method: 'GET', path: '/api/auth/me', description: 'Requires Authorization: Bearer <token>; 401 when expired or invalid',
      requestBody: [], responseShape: `{ user: ${user} }` },
    { method: 'POST', path: '/api/auth/logout', description: 'Requires Authorization: Bearer <token>; revokes the current session',
      requestBody: [], responseShape: '{ ok: true }' },
    { method: 'GET', path: '/api/admin/users', description: 'Admin only; list generated-app accounts',
      requestBody: [], responseShape: `${user}[]` },
    { method: 'PATCH', path: '/api/admin/users/:id/role', description: 'Admin only; promote or demote an account; cannot remove the last admin',
      requestBody: [{ name: 'role', type: "'admin' | 'user'", required: true }], responseShape: user },
    { method: 'DELETE', path: '/api/admin/users/:id', description: 'Admin only; delete another account and revoke its sessions',
      requestBody: [], responseShape: '{ ok: true }' },
  );
  const feature = 'Email/password authentication with admin/user roles; first signup is admin; application endpoints require authentication';
  if (!plan.blueprint.features.includes(feature)) plan.blueprint.features.push(feature);
}

import { BadGatewayException } from '@nestjs/common';
import { FullStackBlueprint, GeneratedProjectFile } from '../entities/website.entity';

export function compileAccessPolicy(blueprint: FullStackBlueprint): string {
  const routes: Array<{ method: string; path: string }> = [];
  for (const endpoint of blueprint.api || []) {
    if (endpoint.access !== undefined && !['public', 'authenticated'].includes(endpoint.access)) throw new BadGatewayException('Unknown API access policy');
    if (endpoint.access !== 'public' || endpoint.path === '/api/health' || endpoint.path.startsWith('/api/auth/')) continue;
    if (!['GET', 'POST'].includes(endpoint.method) || !/^\/api\/public\/:ownerId\/[A-Za-z0-9_-]+(?:\/(?:[A-Za-z0-9_-]+|:[A-Za-z][A-Za-z0-9_]*))*$/.test(endpoint.path)) {
      throw new BadGatewayException('Public APIs must use GET/POST /api/public/:ownerId/... with simple paths');
    }
    if (endpoint.requestBody?.some((field) => /^(?:userId|ownerId|createdBy)$/i.test(field.name))) throw new BadGatewayException('Public requests cannot accept record ownership');
    routes.push({ method: endpoint.method, path: endpoint.path });
  }
  if (routes.length && blueprint.api.some((endpoint) => endpoint.path.startsWith('/api/public/') && endpoint.access !== 'public')) {
    throw new BadGatewayException('The public API namespace cannot also contain protected routes; use separate management paths');
  }
  return JSON.stringify({ version: 1, routes });
}

export function withAccessPolicy(files: GeneratedProjectFile[], blueprint: FullStackBlueprint): GeneratedProjectFile[] {
  return [...files.filter((file) => file.path !== 'access-policy.json'), { path: 'access-policy.json', content: compileAccessPolicy(blueprint) }];
}

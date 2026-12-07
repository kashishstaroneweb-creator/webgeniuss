import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FullStackBlueprint, FullStackExperience } from '../entities/website.entity';
import { PromptCompressorService } from '../website/prompt-compressor.service';

@Injectable()
export class BlueprintPromptService {
  private readonly logger = new Logger(BlueprintPromptService.name);
  constructor(private readonly compressor: PromptCompressorService = new PromptCompressorService()) {}

  async prepareFrontendPrompt(blueprint: FullStackBlueprint, experience: FullStackExperience): Promise<string> {
    const started = Date.now();
    const apiLines = (blueprint.api || []).map(endpoint => {
      const body = endpoint.requestBody?.length ? ` body ${endpoint.requestBody.map(field => `${field.name}${field.required ? '' : '?'}:${field.type}`).join(',')}` : '';
      return `${endpoint.method} ${endpoint.path} [${endpoint.access || 'authenticated'}]${body} -> ${endpoint.responseShape || '{}'}${endpoint.description ? ` (${endpoint.description})` : ''}`;
    });
    const models = [
      ...(blueprint.dataModels || []).map(model => `${model.name}: ${model.fields.map(field => `${field.name}${field.required ? '' : '?'}:${field.type}`).join(',')}`),
      ...(blueprint.entities || []).map(entity => `${entity.name}: ${entity.fields.map(field => `${field.name}${field.required ? '' : '?'}:${field.type}${field.options ? '[' + field.options.join('|') + ']' : ''}${field.relationTo ? '->' + field.relationTo : ''}`).join(',')}`),
    ];
    const fixed = `App: ${blueprint.projectName}
Pages:
${experience.pages.map(page => `${page.path} [${page.access}] ${page.name}`).join('\n')}
Initial destination: ${experience.initialDestination}
API:
${apiLines.join('\n')}
${models.length ? 'Models:\n' + models.join('\n') : ''}
${blueprint.relations?.length ? 'Relations: ' + JSON.stringify(blueprint.relations) : ''}
${blueprint.roles?.length ? 'Roles: ' + JSON.stringify(blueprint.roles) : ''}
${blueprint.dashboardWidgets?.length ? 'Widgets: ' + JSON.stringify(blueprint.dashboardWidgets) : ''}
Design and workflows:
`;
    const budget = 5000 - Buffer.byteLength(fixed);
    if (budget < 400) throw new BadRequestException('The API contract and pages leave insufficient room for design within the 5000-byte frontend budget. Split this app into a smaller first build. The API contract was not truncated.');
    const narrative = `DESIGN: ${experience.designBrief}
WORKFLOWS: ${experience.functionalBrief}
PAGE PURPOSES: ${experience.pages.map(page => `${page.path}: ${page.purpose}`).join('; ')}`;
    let brief = narrative;
    const summarized = Buffer.byteLength(narrative) > budget;
    if (summarized) brief = await this.compressor.compressFrontendNarrative(narrative, budget, true);
    const literals = experience.designBrief.match(/#[0-9a-fA-F]{3,8}\b|https?:\/\/[^\s)]+/g) || [];
    if (literals.some(literal => !brief.includes(literal))) throw new BadRequestException('The compact design brief omitted an exact color or image URL. Please retry; no frontend generation was submitted.');
    const prompt = fixed + brief;
    if (Buffer.byteLength(prompt) > 5000) throw new BadRequestException('The compact frontend brief exceeds the 5000-byte budget. Please simplify the request; no frontend generation was submitted.');
    this.logger.log(`frontend.compacted ${JSON.stringify({ beforeBytes: Buffer.byteLength(fixed + narrative), outputBytes: Buffer.byteLength(prompt), targetBytes: 5000, summarized, durationMs: Date.now() - started })}`);
    return prompt;
  }
  createMinimalV0SystemPrompt(): string {
    return `You generate complete React 18 + Vite frontends.
Return only a valid JSON object with:
{ "components": [{ "name": "...", "type": "component|page|util", "path": "src/...", "code": "...", "language": "jsx|js|css" }], "viteConfig": { "packageJson": "...", "viteConfig": "...", "indexHtml": "...", "mainJsx": "...", "styleCss": "..." } }
Frontend only. No backend/server/API route files.
Use functional JSX, React hooks, react-router-dom, and custom CSS.
Use real fetch calls from the provided API contract.
Do not use mock/static app data except empty/loading/error UI states.
Define API_BASE exactly as: globalThis.__WEBGENIUS_API_BASE__ || ''
All API fetches must use API_BASE + '/api/...'.
Build a polished responsive multi-page app following the supplied product-specific design, typography, imagery, exact colors and mobile layout. Do not force a dashboard/sidebar.
Gate authenticated pages/calls only; public pages open directly. Auth returns {user,token,expiresAt}; keep token in memory and send Bearer on protected calls. Passwords 12-128 characters. On 401 clear session; logout calls /api/auth/logout. Public owner comes from share URL, never hardcode it; offer share links using user.id. Public submissions omit ownership fields. Static branding/decorative images allowed; business data must come from APIs. Include accessible loading/empty/error states.`;
  }

  createMinimalV0FrontendPrompt(originalPrompt: string, blueprint: FullStackBlueprint, experience?: FullStackExperience): string {
    if (experience) return this.createExperienceFrontendPrompt(blueprint, experience);
    const appName = this.oneLine(blueprint.projectName || 'Generated app', 60);
    const goal = this.oneLine(blueprint.summary || originalPrompt, 140);
    const pageLines = this.pageLines(blueprint);
    const apiLines = (blueprint.api || [])
      .filter((endpoint) => endpoint.path?.startsWith('/api/'))
      .map((endpoint) => {
        const body = endpoint.requestBody?.length
          ? ` body ${endpoint.requestBody.map((field) => `${field.name}${field.required ? '' : '?'}:${field.type}`).join(',')}`
          : '';
        const description = endpoint.description ? ` (${this.oneLine(endpoint.description, 60)})` : '';
        return `${endpoint.method} ${endpoint.path}${body} -> ${this.oneLine(endpoint.responseShape || '{}', 70)}${description}`;
      });

    const lines = [
      `App: ${appName}`,
      `Goal: ${goal}`,
      '',
      'Pages:',
      ...pageLines,
      '',
      'API:',
      ...(apiLines.length ? apiLines : ['GET /api/health -> { ok: true }']),
      '',
      'Auth:',
      'POST /api/auth/signup body email:string,password:string,name?:string -> { user, token, expiresAt }',
      'POST /api/auth/login body email:string,password:string -> { user, token, expiresAt }',
      'GET /api/auth/me -> { user }',
      'POST /api/auth/logout -> { ok: true }',
      '',
      'Rules:',
      '- React/Vite only',
      "- use API_BASE = globalThis.__WEBGENIUS_API_BASE__ || ''",
      '- no mock data',
      '- use real API calls',
      '- responsive multi-page UI',
      '- login before protected API calls',
      '- send Authorization: Bearer <token> after login',
    ];

    return this.compactPrompt(lines.join('\n'));
  }

  createFrontendPrompt(originalPrompt: string, blueprint: FullStackBlueprint, experience?: FullStackExperience): string {
    if (experience) return this.createExperienceFrontendPrompt(blueprint, experience);
    const isV2 = blueprint.blueprintVersion === 2;
    const contract = isV2 ? this.compactProductionContract(blueprint) : JSON.stringify(blueprint, null, 2);
    const productionGuidance = isV2 ? `
Production CRM UI requirements:
- Build a real multi-page SaaS CRM shell with top navigation/sidebar, responsive layout, and separate pages for every item in navigation.
- Required pages: ${(blueprint.navigation || []).map((item) => `${item.label} (${item.path})`).join(', ')}.
- Dashboard widgets: ${(blueprint.dashboardWidgets || []).map((widget) => `${widget.title} from ${widget.sourceApi}`).join(', ')}.
- Each module page must include list, search/filter input, create form, edit/update controls, delete action, loading/empty/error states, and a clear mobile layout.
- Preserve relationships where possible: company selectors for contacts/deals, contact selectors for deals, and related record fields for tasks/notes.
- Do not collapse the CRM into one generic CRUD screen. Make the app feel like a hosted SaaS product ready for small teams.
` : '';

    return `Build the React/Vite frontend for this full-stack application.

Original request:
${originalPrompt}

The backend is generated separately. This API contract is the single source of truth:
${contract}
${productionGuidance}

Frontend integration rules:
- Generate frontend code only. Do not generate API routes, server code, databases, or mock API implementations.
- Use the exact HTTP methods, /api paths, request bodies, and response shapes in the contract.
- Define the API base exactly as: const API_BASE = globalThis.__WEBGENIUS_API_BASE__ || '';
- Every API call must use API_BASE plus a relative path beginning with /api, for example fetch(API_BASE + '/api/tasks'). Never hard-code localhost or a domain.
- Load real data from the API; do not replace application data with static arrays.
- If /api/auth/signup is in the contract, generate signup/login forms and logout controls. Passwords must contain 12 to 128 characters; show validation and duplicate-email errors.
- Signup/login return { user, token, expiresAt }. Keep the generated app token in memory (do not use the WebGenius platform token). Send Authorization: Bearer <token> on every protected API call, including /api/auth/me and /api/auth/logout.
- Application endpoints require authentication unless the contract explicitly declares access public. Do not fetch protected data until signed in; public pages and APIs do not require login. On a protected endpoint's 401, clear the session and show login. Never persist passwords. Clear user data on logout; call the logout endpoint to revoke the session.
- Include loading, empty, validation, success, and API error states.
- After every create, update, or delete action, keep the visible UI synchronized with the backend.
- Produce a polished responsive interface while preserving all requested functionality.`;
  }

  private createExperienceFrontendPrompt(blueprint: FullStackBlueprint, experience: FullStackExperience, checkBudget = true): string {
    if (Buffer.byteLength(experience.designBrief) > 6000) throw new BadRequestException('Design brief exceeds its 6000-byte budget. Please simplify the request.');
    // Keep complete endpoint objects and response-model definitions, not backend planning metadata or duplicate pages.
    const contract = { api: blueprint.api, dataModels: blueprint.dataModels, entities: blueprint.entities, relations: blueprint.relations, roles: blueprint.roles, dashboardWidgets: blueprint.dashboardWidgets };
    const prompt = `Build the complete React/Vite frontend for ${blueprint.projectName}.
DESIGN (literal choices override defaults):
${experience.designBrief}
WORKFLOWS:
${this.compactPrompt(experience.functionalBrief)}
PAGES [path,name,access,purpose]:
${JSON.stringify(experience.pages.map(page => [page.path, page.name, page.access, page.purpose]))}
Initial destination: ${experience.initialDestination}
EXACT API CONTRACT (complete endpoint objects; missing access = authenticated):
${JSON.stringify(contract)}
RULES:
Frontend only; one shared API client. Define const API_BASE = globalThis.__WEBGENIUS_API_BASE__ || ''; fetch API_BASE + '/api/...'. Exact methods, fields, enums and response shapes; no invented APIs, mock records or simulated mutations. Static branding/decorative images allowed.
Do not redirect public visitors to login. Gate protected pages/API calls only. Public /api/public/:ownerId/... uses the share URL's owner; never hardcode accounts. Offer share links using signup/login user.id. Missing owner: useful landing/link entry; unknown owner: not found. Public submissions omit ownerId/userId/createdBy.
Auth returns {user,token,expiresAt}; token in memory; Authorization: Bearer <token> on protected requests; /api/auth/me validates sessions. Protected 401 clears session; logout calls /api/auth/logout and clears private data. Passwords 12-128 characters. No unsupported OAuth/email flows.
Implement all forms/controls and publication toggles. Refresh data after mutations; preserve drafts on errors. Include accessible responsive navigation, keyboard controls, image fallbacks, loading/empty/validation/error/success states. Preserve the supplied composition, typography, exact colors, imagery and mobile behavior. Use shared components and concise code without reducing functionality; avoid unnecessary libraries, excessive files or elaborate animations. Return code JSON only.`;
    if (checkBudget) this.checkExperienceBudget(prompt);
    return prompt;
  }

  private checkExperienceBudget(prompt: string): void {
    if (Buffer.byteLength(prompt) > 32000) throw new BadRequestException('The complete frontend design and API contract exceed the 32000-byte budget. Split the app into a smaller first build and follow-up edits; the API contract was not truncated.');
  }

  private compactProductionContract(blueprint: FullStackBlueprint): string {
    const endpointLines = (blueprint.api || [])
      .map((endpoint) => {
        const body = endpoint.requestBody?.length
          ? ` body: ${endpoint.requestBody.map((field) => `${field.name}${field.required ? '' : '?'}:${field.type}`).join(', ')}`
          : '';
        return `- ${endpoint.method} ${endpoint.path} -> ${endpoint.responseShape}.${body}`;
      })
      .join('\n');
    const entityLines = (blueprint.entities || [])
      .map((entity) => `- ${entity.name} (${entity.collection}): ${entity.fields.map((field) => {
        const options = field.options?.length ? `[${field.options.join('|')}]` : '';
        const relation = field.relationTo ? `->${field.relationTo}` : '';
        return `${field.name}${field.required ? '' : '?'}:${field.type}${relation}${options}`;
      }).join(', ')}`)
      .join('\n');
    const pageLines = (blueprint.pages || [])
      .map((page) => `- ${page.name} ${page.path}: ${page.purpose}`)
      .join('\n');
    const navigation = (blueprint.navigation || []).map((item) => `${item.label}:${item.path}`).join(', ');
    return [
      `Blueprint v2: ${blueprint.projectName}`,
      `Summary: ${blueprint.summary}`,
      `Navigation: ${navigation}`,
      '',
      'Pages:',
      pageLines,
      '',
      'Entities and fields:',
      entityLines,
      '',
      'API endpoints:',
      endpointLines,
      '',
      'Auth endpoints:',
      '- POST /api/auth/signup body: email, password, name? -> { user, token, expiresAt }',
      '- POST /api/auth/login body: email, password -> { user, token, expiresAt }',
      '- GET /api/auth/me -> { user }',
      '- POST /api/auth/logout -> { ok: true }',
      '- GET /api/health -> { ok: true }',
    ].join('\n');
  }

  private pageLines(blueprint: FullStackBlueprint): string[] {
    if (blueprint.pages?.length) {
      return blueprint.pages
        .slice(0, 12)
        .map((page) => `- ${this.oneLine(page.name, 36)}: ${this.oneLine(page.purpose || page.path, 90)}`);
    }
    if (blueprint.dataModels?.length) {
      const modelPages = blueprint.dataModels
        .slice(0, 10)
        .map((model) => `- ${this.pluralize(model.name)}: list, search, create, edit, delete ${this.pluralize(model.name).toLowerCase()}`);
      return modelPages;
    }
    const collections = Array.from(new Set((blueprint.api || [])
      .map((endpoint) => endpoint.path.match(/^\/api\/([^/:]+)/)?.[1])
      .filter(Boolean) as string[]));
    if (collections.length) {
      return collections.slice(0, 10).map((collection) => `- ${this.titleCase(collection)}: manage ${collection}`);
    }
    return ['- Main: manage records'];
  }

  private compactPrompt(value: string): string {
    return value
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private oneLine(value: string, max: number): string {
    const clean = (value || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, Math.max(0, max - 3))}...` : clean;
  }

  private pluralize(value: string): string {
    const clean = this.titleCase(value || 'Items');
    if (/s$/i.test(clean)) return clean;
    if (/y$/i.test(clean)) return `${clean.slice(0, -1)}ies`;
    return `${clean}s`;
  }

  private titleCase(value: string): string {
    return (value || '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }
}

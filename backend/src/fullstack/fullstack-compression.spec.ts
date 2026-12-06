import { validate } from 'class-validator';
import { FullStackCoordinatorService } from './fullstack-coordinator.service';
import { GenerateFullStackDto } from './dto/generate-fullstack.dto';

describe('Full-stack long prompt flow', () => {
  it.each(['production-app', 'production-crm', 'simple'] as const)(
    'compresses before planning and preserves original history and contracts in %s mode', async (mode) => {
      const original = 'Detailed requirements. '.repeat(1500);
      const brief = 'StudioFlow: authenticated, owner-scoped tasks; teal interface.';
      const contract = 'GET /api/tasks -> Task[]; POST /api/tasks {title:string}';
      const id = '507f1f77bcf86cd799439011';
      const website: any = { id: { toString: () => id } };
      const plan = { blueprint: {}, backendFiles: [], runtimeId: 'running' };
      const compressor = { compress: jest.fn(async () => brief) };
      const prompts = {
        createMinimalV0FrontendPrompt: jest.fn(() => contract),
        createFrontendPrompt: jest.fn(() => contract),
        createMinimalV0SystemPrompt: jest.fn(() => 'React app'),
      };
      const websites = { generateWebsite: jest.fn(async () => website), rebuildReactPreview: jest.fn() };
      const coordinator = new FullStackCoordinatorService(
        {} as any, prompts as any,
        { merge: jest.fn(() => ({ ...plan, frontendPrompt: contract })) } as any,
        websites as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        { findOne: jest.fn(async () => website), save: jest.fn(async (value) => value) } as any,
        compressor as any,
      );
      const planning = jest.spyOn(coordinator as any, 'createBackendPlan').mockImplementation(async () => {
        expect(compressor.compress).toHaveBeenCalledWith(original, 'react');
        return plan;
      });
      await coordinator.generate('user-1', original, 'StudioFlow', mode);
      expect(planning).toHaveBeenCalledWith(brief, 'StudioFlow', mode);
      const promptBuilder = mode === 'simple' ? prompts.createFrontendPrompt : prompts.createMinimalV0FrontendPrompt;
      expect(promptBuilder).toHaveBeenCalledWith(brief, plan.blueprint);
      const args = websites.generateWebsite.mock.calls[0] as any[];
      expect(args[1]).toBe(contract);
      expect(args[5]).toBe(original);
      expect(args[8].userPromptOverride).toBe(contract);
      expect(website.prompt).toBe(original);
      expect(compressor.compress).toHaveBeenCalledTimes(1);
    },
  );

  it('accepts a large prompt and rejects input above the request limit', async () => {
    const dto = new GenerateFullStackDto();
    dto.prompt = 'Long full-stack requirements. '.repeat(1200);
    expect(await validate(dto)).toHaveLength(0);
    dto.prompt = 'x'.repeat(512001);
    expect((await validate(dto)).some((error) => error.property === 'prompt')).toBe(true);
  });
});

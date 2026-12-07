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
      const plan = { blueprint: { api: [] }, backendFiles: [], runtimeId: 'running' };
      const experience = { version: 1, functionalBrief: brief, designBrief: 'Teal custom design', pages: [{ path: '/', name: 'Tasks', purpose: 'Tasks', access: 'authenticated' }], initialDestination: '/' };
      const compressor = { plan: jest.fn(async () => experience) };
      const prompts = {
        prepareFrontendPrompt: jest.fn(async () => contract),
        createMinimalV0FrontendPrompt: jest.fn(() => contract),
        createFrontendPrompt: jest.fn(() => contract),
        createMinimalV0SystemPrompt: jest.fn(() => 'React app'),
      };
      const websites = { generateWebsite: jest.fn(async () => website), rebuildReactPreview: jest.fn() };
      const coordinator = new FullStackCoordinatorService(
        {} as any, prompts as any,
        { merge: jest.fn(() => ({ ...plan, frontendPrompt: contract })) } as any,
        websites as any, {} as any, {} as any, {} as any, {} as any, { validateApi: jest.fn() } as any,
        { findOne: jest.fn(async () => website), save: jest.fn(async (value) => value) } as any,
        compressor as any,
      );
      const planning = jest.spyOn(coordinator as any, 'createBackendPlan').mockImplementation(async () => {
        expect(compressor.plan).toHaveBeenCalledWith(original, 'StudioFlow');
        return plan;
      });
      await coordinator.generate('user-1', original, 'StudioFlow', mode);
      expect(planning).toHaveBeenCalledWith(expect.stringContaining(brief), 'StudioFlow', mode);
      expect(prompts.prepareFrontendPrompt).toHaveBeenCalledWith(plan.blueprint, experience);
      const args = websites.generateWebsite.mock.calls[0] as any[];
      expect(args[1]).toBe(contract);
      expect(args[5]).toBe(original);
      expect(args[8].userPromptOverride).toBe(contract);
      expect(website.prompt).toBe(original);
      expect(compressor.plan).toHaveBeenCalledTimes(1);
      expect(website.fullStackExperience).toEqual(experience);
    },
  );

  it.each(['experience_plan', 'backend_plan'] as const)('records a %s failure without invoking frontend generation', async (stage) => {
    const error = new Error('Upstream unavailable');
    const recordPreflightFailure = jest.fn();
    const generateWebsite = jest.fn();
    const compressor = { plan: stage === 'experience_plan' ? jest.fn().mockRejectedValue(error) : jest.fn().mockResolvedValue({ functionalBrief: 'Brief', pages: [] }) };
    const service = new FullStackCoordinatorService(
      {} as any, {} as any, {} as any, { recordPreflightFailure, generateWebsite } as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, compressor as any,
    );
    jest.spyOn(service as any, 'createBackendPlan').mockRejectedValue(error);
    await expect(service.generate('owner', 'Build a full-stack app', 'StudioFlow')).rejects.toBe(error);
    expect(recordPreflightFailure).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner', generationMode: 'fullstack', failureStage: stage }), error);
    expect(generateWebsite).not.toHaveBeenCalled();
  });

  it('accepts a large prompt and rejects input above the request limit', async () => {
    const dto = new GenerateFullStackDto();
    dto.prompt = 'Long full-stack requirements. '.repeat(1200);
    expect(await validate(dto)).toHaveLength(0);
    dto.prompt = 'x'.repeat(512001);
    expect((await validate(dto)).some((error) => error.property === 'prompt')).toBe(true);
  });
});

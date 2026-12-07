import { FullStackCoordinatorService } from './fullstack-coordinator.service';
import { GenerationValidatorService } from './generation-validator.service';
import { BlueprintPromptService } from './blueprint-prompt.service';

describe('Full-stack experience and access across edits', () => {
  const id = '507f1f77bcf86cd799439011';
  function setup(mode: 'frontend' | 'fullstack', changesAccess = false) {
    const experience: any = { version: 1, functionalBrief: 'Public portfolio and private inquiries.', designBrief: 'Ivory and rust editorial photography', pages: [{ path: '/', name: 'Home', purpose: 'Public browsing', access: 'public' }], initialDestination: '/' };
    const blueprint: any = { projectName: 'Photos', summary: 'Photos', features: [], dataModels: [], api: [
      { method: 'GET', path: '/api/public/:ownerId/projects', access: 'public', requestBody: [], responseShape: 'Project[]' },
      { method: 'GET', path: '/api/inquiries', access: 'authenticated', requestBody: [], responseShape: 'Inquiry[]' },
    ] };
    const backendFiles = [{ path: 'routes.js', content: 'module.exports = function(app) {};' }, { path: 'package.json', content: '{"dependencies":{}}' }, { path: 'data.json', content: '{}' }];
    const website: any = { id: { toString: () => id }, userId: 'owner', websiteName: 'Photos', framework: 'react', fullStackExperience: experience, fullStackBlueprint: blueprint, backendFiles };
    const repository: any = { findOne: jest.fn(async () => ({ ...website })), save: jest.fn(async (value) => value) };
    const updated = { blueprint: JSON.parse(JSON.stringify(blueprint)), backendFiles };
    const backend: any = { classifyEditImpact: jest.fn(async () => ({ mode, changesAccess, reason: 'Requested edit' })), edit: jest.fn(async () => updated) };
    const frontend: any = { editWebsite: jest.fn(async () => ({ id })), rebuildReactPreview: jest.fn() };
    const planner: any = { plan: jest.fn(async () => ({ ...experience, designBrief: 'New warm editorial serif direction', pages: [{ ...experience.pages[0], access: 'authenticated' }] })) };
    const runtime: any = { stop: jest.fn(), start: jest.fn(async () => website) };
    const service = new FullStackCoordinatorService(backend, new BlueprintPromptService(), {} as any, frontend, runtime, {} as any, {} as any, {} as any, new GenerationValidatorService(), repository, planner);
    return { service, website, repository, backend, frontend, planner, updated };
  }

  it('redesigns login presentation without regenerating the backend or changing public page access', async () => {
    const { service, website, repository, backend, frontend } = setup('frontend');
    await service.edit('owner', id, { editPrompt: 'Change login layout to a warm editorial serif design' });
    expect(backend.edit).not.toHaveBeenCalled();
    expect(frontend.editWebsite.mock.calls[0][2]).toContain('New warm editorial serif direction');
    expect(repository.save).toHaveBeenCalledWith(expect.objectContaining({
      backendFiles: website.backendFiles, fullStackBlueprint: website.fullStackBlueprint,
      fullStackExperience: expect.objectContaining({ functionalBrief: website.fullStackExperience.functionalBrief, pages: website.fullStackExperience.pages }),
    }));
  });

  it('keeps existing access and revised visual direction during a backend edit', async () => {
    const { service, repository, frontend, website } = setup('fullstack');
    await service.edit('owner', id, { editPrompt: 'Add priority field to saved inquiries' });
    expect(frontend.editWebsite.mock.calls[0][2]).toContain('New warm editorial serif direction');
    expect(repository.save).toHaveBeenCalledWith(expect.objectContaining({
      fullStackBlueprint: expect.objectContaining({ api: website.fullStackBlueprint.api }),
      fullStackExperience: expect.objectContaining({ pages: website.fullStackExperience.pages }),
    }));
  });

  it('rejects an unrequested access change before editing the frontend', async () => {
    const { service, updated, frontend } = setup('fullstack');
    updated.blueprint.api[0].access = 'authenticated';
    await expect(service.edit('owner', id, { editPrompt: 'Add priority field to saved inquiries' })).rejects.toThrow('without an explicit access-change');
    expect(frontend.editWebsite).not.toHaveBeenCalled();
  });
});

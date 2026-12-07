import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ObjectId } from 'mongodb';
import { Website, FullStackExperience } from '../entities/website.entity';
import { WebsiteService } from '../website/website.service';
import { ExperiencePlannerService } from './experience-planner.service';
import { withAccessPolicy } from './access-policy';
import { BlueprintPromptService } from './blueprint-prompt.service';
import { OpenAIBackendService } from './openai-backend.service';
import { ProjectMergerService } from './project-merger.service';
import { BackendRuntimeService } from './backend-runtime.service';
import { FullStackGenerationMode } from './dto/generate-fullstack.dto';
import { AppPlannerService } from './app-planner.service';
import { BackendBuilderService } from './backend-builder.service';
import { FrontendBuilderService } from './frontend-builder.service';
import { FullStackPlan } from './fullstack.types';
import { EditWebsiteDto } from '../website/dto/edit-website.dto';
import { GenerationValidatorService } from './generation-validator.service';

@Injectable()
export class FullStackCoordinatorService {
  private readonly logger = new Logger(FullStackCoordinatorService.name);

  constructor(
    private readonly openAIBackend: OpenAIBackendService,
    private readonly blueprintPrompt: BlueprintPromptService,
    private readonly projectMerger: ProjectMergerService,
    private readonly websiteService: WebsiteService,
    private readonly backendRuntime: BackendRuntimeService,
    private readonly appPlanner: AppPlannerService,
    private readonly backendBuilder: BackendBuilderService,
    private readonly frontendBuilder: FrontendBuilderService,
    private readonly validator: GenerationValidatorService,
    @InjectRepository(Website) private readonly websiteRepository: Repository<Website>,
    private readonly experiencePlanner: ExperiencePlannerService,
  ) {}

  async generate(userId: string, prompt: string, requestedName?: string, mode: FullStackGenerationMode = 'production-app'): Promise<Website> {
    const websiteName = requestedName?.trim() || `Full-stack app ${Date.now()}`;

    this.logger.log(`Starting full-stack generation for user ${userId}, project "${websiteName}", mode "${mode}"`);
    const preflightStarted = Date.now();
    let preflightStage: 'experience_plan' | 'backend_plan' | undefined = 'experience_plan';
    try {
      // Extract functionality and visual intent from the original source before producing contracts.
      const compressionStarted = Date.now();
      const experience = await this.experiencePlanner.plan(prompt, websiteName);
      const brief = `${experience.functionalBrief}\n\nExperience pages and access:\n${JSON.stringify(experience.pages)}\nInitial destination: ${experience.initialDestination}`;
      const diagnostics = { inputBytes: Buffer.byteLength(prompt), briefBytes: Buffer.byteLength(brief), compressionDurationMs: Date.now() - compressionStarted, generationMode: 'fullstack' as const };
      preflightStage = 'backend_plan';
      const backendStarted = Date.now();
      const backendPlan = await this.createBackendPlan(brief, websiteName, mode);
      this.logger.log(`backend.planned ${JSON.stringify({ durationMs: Date.now() - backendStarted })}`);
      this.validator.validateApi(backendPlan.blueprint);
      backendPlan.blueprint.pages = experience.pages.map((page) => ({ ...page, moduleKey: page.name, primaryApi: backendPlan.blueprint.pages?.find((existing) => existing.path === page.path)?.primaryApi || [] }));
      backendPlan.backendFiles = withAccessPolicy(backendPlan.backendFiles, backendPlan.blueprint);
      this.logger.log(`access.compiled ${JSON.stringify({ publicEndpoints: backendPlan.blueprint.api.filter((endpoint) => endpoint.access === 'public' && endpoint.path.startsWith('/api/public/')).length, protectedEndpoints: backendPlan.blueprint.api.filter((endpoint) => endpoint.access !== 'public').length })}`);
      this.logger.log(`Backend plan ready for "${websiteName}" with ${backendPlan.backendFiles.length} files`);
      const isProductionMode = mode === 'production-app' || mode === 'production-crm';
      const frontendPrompt = await this.blueprintPrompt.prepareFrontendPrompt(backendPlan.blueprint, experience);
      const project = this.projectMerger.merge(backendPlan, frontendPrompt);

      preflightStage = undefined;
      if (isProductionMode && process.env.FULLSTACK_USE_LOCAL_FRONTEND_BUILDER === 'true') {
        this.logger.warn(
          `Using disabled dev fallback local frontend builder for "${websiteName}" because FULLSTACK_USE_LOCAL_FRONTEND_BUILDER=true`,
        );
        const frontend = this.frontendBuilder.buildContractFrontend(project.blueprint);
        const website = this.websiteRepository.create({
          userId,
          websiteName,
          framework: 'react',
          prompt,
          htmlCode: '',
          cssCode: '',
          jsCode: '',
          components: frontend.components,
          viteConfig: frontend.viteConfig,
          fullStackBlueprint: project.blueprint,
          fullStackExperience: experience,
          backendFiles: project.backendFiles,
          backendStatus: backendPlan.backendStatus || 'generated',
          backendLogs: backendPlan.backendLogs || 'Production app backend generated by WebGenius.',
          backendPreviewUrl: backendPlan.backendPreviewUrl,
          reactBuildStatus: 'queued',
        } as Partial<Website>);
        const saved = await this.websiteRepository.save(website);
        await this.websiteService.rebuildReactPreview(saved.id.toString(), userId);
        return this.backendRuntime.start(saved.id.toString(), userId);
      }

      const frontendStarted = Date.now();
      const generated = await this.websiteService.generateWebsite(
        userId,
        project.frontendPrompt,
        websiteName,
        'react',
        undefined,
        prompt,
        undefined,
        false,
        isProductionMode
          ? {
              systemPromptOverride: this.blueprintPrompt.createMinimalV0SystemPrompt(),
              userPromptOverride: project.frontendPrompt,
              maxAttempts: 1,
              retryWithSync: false,
              preservePendingChat: true,
              promptHardLimitBytes: 5000,
              label: 'fullstack-production-v0',
              diagnostics,
            }
          : { systemPromptOverride: this.blueprintPrompt.createMinimalV0SystemPrompt(), userPromptOverride: project.frontendPrompt, maxAttempts: 1, retryWithSync: false, preservePendingChat: true, promptHardLimitBytes: 5000, diagnostics },
      );

      this.logger.log(`frontend.generated ${JSON.stringify({ durationMs: Date.now() - frontendStarted })}`);
      const generatedId = generated.id.toString();
      const website = await this.websiteRepository.findOne({
        where: { _id: new ObjectId(generatedId) } as any,
      });
      if (!website) throw new Error('Generated website could not be reloaded for full-stack merge');
      website.prompt = prompt;
      website.fullStackBlueprint = project.blueprint;
      website.fullStackExperience = experience;
      website.backendFiles = project.backendFiles;
      website.backendStatus = backendPlan.backendStatus || 'generated';
      website.backendLogs = backendPlan.backendLogs || 'Backend generated by OpenAI.';
      website.backendPreviewUrl = backendPlan.backendPreviewUrl;
      const saved = await this.websiteRepository.save(website);
      // The original React build can be queued before backend files are attached. Queue a fresh build so the
      // R2 artifact receives its project-specific Render API gateway configuration.
      await this.websiteService.rebuildReactPreview(saved.id.toString(), userId);
      const result = backendPlan.runtimeId ? saved : await this.backendRuntime.start(saved.id.toString(), userId);
      this.logger.log(`fullstack.completed ${JSON.stringify({ durationMs: Date.now() - preflightStarted })}`);
      return result;
    } catch (error: any) {
      if (preflightStage) await this.websiteService.recordPreflightFailure({ userId, prompt, framework: 'react', generationMode: 'fullstack', failureStage: preflightStage, durationMs: Date.now() - preflightStarted }, error);
      this.logger.error(
        `Full-stack generation failed for user ${userId}, project "${websiteName}": ${error?.message || String(error)}`,
        error?.stack,
      );
      throw error;
    }
  }

  async edit(userId: string, websiteId: string, dto: EditWebsiteDto): Promise<any> {
    const website = await this.findOwnedFullStackWebsite(userId, websiteId);
    const editPrompt = (dto.editPrompt || '').trim();
    if (!editPrompt && !dto.attachments?.length) {
      throw new BadRequestException('Edit prompt or attachment is required');
    }

    const intent = await this.determineEditIntent(website, editPrompt, dto);
    let experience: FullStackExperience | undefined = website.fullStackExperience;
    if (experience) {
      const revised = await this.experiencePlanner.plan(`Existing experience (preserve requirements not explicitly changed):\n${JSON.stringify(experience)}\n\nFinal user edit:\n${editPrompt}`, website.websiteName);
      experience = intent.mode === 'frontend' ? { ...experience, designBrief: revised.designBrief } : revised;
    }
    if (intent.mode !== 'fullstack') {
      this.logger.log(`Delegating full-stack frontend-only edit for "${website.websiteName}" (${websiteId})`);
      const edited = await this.websiteService.editWebsite(
        websiteId,
        userId,
        experience ? `Apply this user edit: ${editPrompt}\nPreserve the existing API contract and access rules. Product design direction:\n${experience.designBrief}` : editPrompt,
        'react',
        dto.attachments,
        dto.displayEditPrompt,
      );
      if (experience) {
        const fresh = await this.findOwnedFullStackWebsite(userId, websiteId);
        fresh.fullStackExperience = experience;
        await this.websiteRepository.save(fresh);
      }
      return { ...edited, fullStackExperience: experience, editMode: 'frontend', editIntentReason: intent.reason };
    }

    this.logger.log(`Starting backend-impacting full-stack edit for "${website.websiteName}" (${websiteId}): ${intent.reason}`);
    const updatedPlan = await this.openAIBackend.edit(
      website.fullStackBlueprint || { projectName: website.websiteName, summary: website.prompt || '', features: [], dataModels: [], api: [] },
      website.backendFiles || [],
      editPrompt,
      website.websiteName,
    );
    if (!intent.changesAccess) {
      for (const endpoint of updatedPlan.blueprint.api) {
        const previous = website.fullStackBlueprint?.api.find((item) => item.method === endpoint.method && item.path === endpoint.path);
        if (previous && (endpoint.access || 'authenticated') !== (previous.access || 'authenticated')) {
          throw new BadRequestException('Backend edit changed API access without an explicit access-change request. Please retry with the intended permissions.');
        }
      }
      if (experience && website.fullStackExperience) {
        experience.pages = experience.pages.map((page) => ({ ...page, access: website.fullStackExperience!.pages.find((old) => old.path === page.path)?.access || page.access }));
      }
    }
    this.validator.validateApi(updatedPlan.blueprint);
    if (experience) updatedPlan.blueprint.pages = experience.pages.map((page) => ({ ...page, moduleKey: page.name, primaryApi: updatedPlan.blueprint.pages?.find((existing) => existing.path === page.path)?.primaryApi || [] }));
    updatedPlan.backendFiles = withAccessPolicy(updatedPlan.backendFiles, updatedPlan.blueprint);
    updatedPlan.backendFiles = this.withPreservedDataJson(website.backendFiles || [], updatedPlan.backendFiles);
    this.validator.validateBackendFiles(updatedPlan.backendFiles);

    const frontendPrompt = experience ? `${(await this.blueprintPrompt.prepareFrontendPrompt(updatedPlan.blueprint, experience))}\nApply the following edit to the existing frontend, preserving other pages: ${editPrompt}` : this.buildFullStackFrontendEditPrompt(
      website.fullStackBlueprint,
      updatedPlan.blueprint,
      website.prompt || editPrompt,
      editPrompt,
    );
    if (experience && Buffer.byteLength(frontendPrompt) > 32000) throw new BadRequestException('The edited frontend contract exceeds the 32000-byte budget. Split this edit into smaller steps.');

    await this.websiteService.editWebsite(
      websiteId,
      userId,
      frontendPrompt,
      'react',
      dto.attachments,
      dto.displayEditPrompt || editPrompt,
    );

    const fresh = await this.findOwnedFullStackWebsite(userId, websiteId);
    fresh.fullStackBlueprint = updatedPlan.blueprint;
    fresh.fullStackExperience = experience;
    fresh.backendFiles = updatedPlan.backendFiles;
    fresh.backendStatus = 'generated';
    fresh.backendLogs = `Backend updated by full-stack edit at ${new Date().toISOString()}.`;
    fresh.backendPreviewUrl = `/fullstack/runtime/${websiteId}`;
    fresh.prompt = `${fresh.prompt || website.prompt || ''}\n[Full-stack edit] ${editPrompt}`;
    let saved = await this.websiteRepository.save(fresh);

    await this.websiteService.rebuildReactPreview(websiteId, userId);
    await this.backendRuntime.stop(websiteId, userId);
    saved = await this.backendRuntime.start(websiteId, userId);
    return { ...saved, editMode: 'fullstack', editIntentReason: intent.reason };
  }

  private async createBackendPlan(prompt: string, websiteName: string, mode: FullStackGenerationMode): Promise<FullStackPlan> {
    if (mode === 'production-crm') {
      const blueprint = this.appPlanner.createProductionCrmBlueprint(prompt, websiteName);
      const backendFiles = this.backendBuilder.buildProductionCrmBackend(blueprint);
      return {
        blueprint,
        backendFiles,
        backendStatus: 'generated',
        backendLogs: 'Production CRM backend generated by WebGenius V2 planner.',
      };
    }
    if (mode === 'production-app') {
      return this.openAIBackend.generateDirect(prompt, websiteName);
    }
    // OpenAI owns the shared contract and small Node backend. v0 receives only the derived UI task.
    return this.openAIBackend.generate(prompt, websiteName);
  }

  private buildFullStackFrontendEditPrompt(
    previousBlueprint: Website['fullStackBlueprint'],
    updatedBlueprint: Website['fullStackBlueprint'],
    originalPrompt: string,
    editPrompt: string,
  ): string {
    const addedFields = this.describeAddedRequestFields(previousBlueprint, updatedBlueprint);
    const fieldInstructions = addedFields.length
      ? [
          'New/changed frontend fields that MUST be implemented:',
          ...addedFields.map((field) => {
            const control = this.controlInstructionForField(field.name, field.type, editPrompt, updatedBlueprint);
            return `- ${field.name} on ${field.method} ${field.path}: ${field.required ? 'required' : 'optional'} ${field.type}. ${control}`;
          }),
          '',
        ]
      : [
          'No specific new request fields were detected by diff, but still update the UI for every requestBody field in the updated API contract.',
          '',
        ];

    return [
      'Update the current React/Vite frontend for this full-stack application to match the UPDATED backend contract below.',
      'This is a full-stack edit: do not leave the UI on the old contract.',
      'Preserve the existing visual polish and layout unless the requested change requires updating it.',
      'Use real API calls only, with API_BASE exactly as globalThis.__WEBGENIUS_API_BASE__ || \'\'.',
      '',
      'User full-stack edit request:',
      editPrompt,
      '',
      ...fieldInstructions,
      'Required UI/API synchronization rules:',
      '- Every field in POST/PATCH requestBody must have a visible create/edit form control unless it is an internal id/user/auth field.',
      '- Required requestBody fields must be validated in the frontend before submit.',
      '- Include every visible form field in the POST/PATCH JSON body using the exact backend field names.',
      '- Render new fields in todo/task/item cards, tables, or detail rows so users can see saved values.',
      '- After create/update/delete, refresh or update local state so the visible UI matches the backend.',
      '- If the backend validates allowed values, use a select/radio control with exactly those values.',
      '',
      this.blueprintPrompt.createFrontendPrompt(originalPrompt, updatedBlueprint!),
    ].join('\n');
  }

  private describeAddedRequestFields(
    previousBlueprint: Website['fullStackBlueprint'],
    updatedBlueprint: Website['fullStackBlueprint'],
  ): Array<{ method: string; path: string; name: string; type: string; required: boolean }> {
    const previousKeys = new Set(
      (previousBlueprint?.api || []).flatMap((endpoint) =>
        (endpoint.requestBody || []).map((field) => `${endpoint.method} ${endpoint.path} ${field.name}`.toLowerCase()),
      ),
    );
    return (updatedBlueprint?.api || [])
      .flatMap((endpoint) =>
        (endpoint.requestBody || []).map((field) => ({
          method: endpoint.method,
          path: endpoint.path,
          name: field.name,
          type: field.type,
          required: !!field.required,
          key: `${endpoint.method} ${endpoint.path} ${field.name}`.toLowerCase(),
        })),
      )
      .filter((field) => !previousKeys.has(field.key))
      .map(({ key: _key, ...field }) => field);
  }

  private controlInstructionForField(
    fieldName: string,
    fieldType: string,
    editPrompt: string,
    updatedBlueprint: Website['fullStackBlueprint'],
  ): string {
    const lower = fieldName.toLowerCase();
    const options = this.optionsForField(fieldName, editPrompt, updatedBlueprint);
    if (options.length) return `Render a select control with options: ${options.join(', ')}.`;
    if (fieldType === 'boolean') return 'Render a checkbox/toggle control.';
    if (fieldType === 'number') return 'Render a numeric input control.';
    if (/date|deadline/.test(lower)) return 'Render a date input control.';
    return 'Render a text input or textarea control as appropriate.';
  }

  private optionsForField(
    fieldName: string,
    editPrompt: string,
    updatedBlueprint: Website['fullStackBlueprint'],
  ): string[] {
    const lower = fieldName.toLowerCase();
    const entityOptionField = (updatedBlueprint?.entities || [])
      .flatMap((entity) => entity.fields || [])
      .find((field) => field.name.toLowerCase() === lower && field.options?.length);
    if (entityOptionField?.options?.length) return entityOptionField.options;
    if (lower === 'priority' || /\bpriority\b.*\blow\b.*\bmedium\b.*\bhigh\b/i.test(editPrompt)) {
      return ['low', 'medium', 'high'];
    }
    return [];
  }

  private async findOwnedFullStackWebsite(userId: string, websiteId: string): Promise<Website> {
    if (!ObjectId.isValid(websiteId)) throw new NotFoundException('Website not found or access denied');
    const website = await this.websiteRepository.findOne({
      where: { _id: new ObjectId(websiteId) } as any,
    });
    if (!website || website.userId !== userId) throw new NotFoundException('Website not found or access denied');
    if (!website.backendFiles?.length) throw new BadRequestException('This project is not a full-stack application');
    return website;
  }

  private async determineEditIntent(
    website: Website,
    editPrompt: string,
    dto: EditWebsiteDto,
  ): Promise<{ mode: 'frontend' | 'fullstack'; reason: string; changesAccess?: boolean }> {
    try {
      const llmIntent = await this.openAIBackend.classifyEditImpact(
        website.fullStackBlueprint || { projectName: website.websiteName, summary: website.prompt || '', features: [], dataModels: [], api: [] },
        editPrompt || dto.displayEditPrompt || '',
        website.websiteName,
      );
      const fallbackFullStack = this.fallbackRequiresBackendEdit(editPrompt, dto);
      if (llmIntent.mode !== 'fullstack' && fallbackFullStack) {
        return {
          mode: 'fullstack',
          reason: `Safety override: ${llmIntent.reason}`,
        };
      }
      return llmIntent;
    } catch (error: any) {
      const fallbackFullStack = this.fallbackRequiresBackendEdit(editPrompt, dto);
      this.logger.warn(
        `Full-stack edit intent classifier failed for "${website.websiteName}"; using fallback=${fallbackFullStack ? 'fullstack' : 'frontend'}: ${error?.message || String(error)}`,
      );
      return {
        mode: fallbackFullStack ? 'fullstack' : 'frontend',
        reason: fallbackFullStack
          ? 'Fallback classifier detected a likely API/data-model edit.'
          : 'Fallback classifier detected a frontend-only edit.',
      };
    }
  }

  private fallbackRequiresBackendEdit(editPrompt: string, dto: EditWebsiteDto): boolean {
    const text = `${editPrompt || ''} ${dto.displayEditPrompt || ''}`.toLowerCase();
    if (!text.trim()) return false;
    const backendSignals = [
      /\b(api|endpoint|route|backend|server|express|database|datastore|data\.json|persist|persistence|save to|stored?)\b/,
      /\b(schema|model|entity|collection|field|property|column|table|record|relationship|relation)\b/,
      /\b(crud|create|update|delete|patch|post|get|put)\b.*\b(data|record|item|task|user|product|invoice|order|customer|contact|deal)\b/,
      /\b(session|permission|permissions|role|roles|owner|user-owned|authorization|ownership)\b/,
      /\b(add|remove|rename|change)\b.*\b(field|entity|model|endpoint|api|route|collection|database|record type)\b/,
      /\b(add|include|create|make|track|store|save|support|need|want|show|edit)\b.*\b(due date|deadline|priority|status|category|tag|tags|label|labels|assignee|assigned to|description|notes?|estimate|amount|price|quantity|total|phone|address)\b/,
      /\b(due date|deadline|priority|status|category|tag|tags|label|labels|assignee|description|notes?)\b.*\b(todo|todos|task|tasks|item|items|record|records)\b/,
      /\b(todo|todos|task|tasks|item|items|record|records)\b.*\b(due date|deadline|priority|status|category|tag|tags|label|labels|assignee|description|notes?)\b/,
    ];
    return backendSignals.some((pattern) => pattern.test(text));
  }

  private withPreservedDataJson(currentFiles: Website['backendFiles'], nextFiles: Website['backendFiles']): NonNullable<Website['backendFiles']> {
    const currentData = (currentFiles || []).find((file) => file.path === 'data.json');
    const next = [...(nextFiles || [])];
    if (!currentData) return next;
    const index = next.findIndex((file) => file.path === 'data.json');
    if (index >= 0) {
      next[index] = { ...next[index], content: currentData.content };
    } else {
      next.push({ path: 'data.json', content: currentData.content });
    }
    return next;
  }
}

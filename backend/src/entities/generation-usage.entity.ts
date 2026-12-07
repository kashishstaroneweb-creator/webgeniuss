import { Column, CreateDateColumn, Entity, ObjectIdColumn, UpdateDateColumn } from 'typeorm';
import { ObjectId } from 'mongodb';

export type GenerationUsageStatus = 'started' | 'success' | 'failed';
export type GenerationUsageKind = 'generate' | 'edit';

@Entity('generation_usage')
export class GenerationUsage {
  @ObjectIdColumn()
  id: ObjectId;

  @Column()
  userId: string;

  @Column({ nullable: true })
  websiteId?: string;

  @Column()
  kind: GenerationUsageKind;

  @Column({ nullable: true })
  promptPreview?: string;

  @Column({ nullable: true })
  framework?: 'next' | 'react' | 'html';

  @Column({ default: false })
  imageAttached: boolean;

  @Column()
  status: GenerationUsageStatus;

  @Column()
  estimatedCostCredits: number;

  @Column({ nullable: true })
  actualCostCredits?: number;

  @Column({ nullable: true })
  v0ChatId?: string;

  @Column({ nullable: true })
  v0DemoUrl?: string;

  @Column({ nullable: true })
  durationMs?: number;

  @Column({ type: 'text', nullable: true })
  errorMessage?: string;

  @Column({ nullable: true }) errorCode?: string;
  @Column({ nullable: true }) failureStage?: 'compression' | 'experience_plan' | 'backend_plan' | 'generation';
  @Column({ nullable: true }) providerStatus?: number;
  @Column({ nullable: true }) inputBytes?: number;
  @Column({ nullable: true }) briefBytes?: number;
  @Column({ nullable: true }) compressionDurationMs?: number;
  @Column({ nullable: true }) generationMode?: 'website' | 'fullstack';
  @Column({ nullable: true }) providerCostUsd?: number;
  @Column({ nullable: true }) inputTokens?: number;
  @Column({ nullable: true }) outputTokens?: number;

  @CreateDateColumn()
  startedAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ nullable: true })
  finishedAt?: Date;
}

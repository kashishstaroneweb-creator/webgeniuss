import { Column, CreateDateColumn, Entity, ObjectIdColumn } from 'typeorm';
import { ObjectId } from 'mongodb';

@Entity('admin_activity')
export class AdminActivity {
  @ObjectIdColumn() id: ObjectId;
  @Column() actorId: string;
  @Column() actorName: string;
  @Column() actorEmail: string;
  @Column() action: string;
  @Column() targetType: string;
  @Column({ nullable: true }) targetId?: string;
  @Column({ nullable: true }) targetName?: string;
  @Column() status: 'pending' | 'success' | 'failed';
  @Column({ nullable: true }) details?: Record<string, string | number | boolean>;
  @Column({ nullable: true }) responseStatus?: number;
  @CreateDateColumn() createdAt: Date;
  @Column({ nullable: true }) finishedAt?: Date;
}

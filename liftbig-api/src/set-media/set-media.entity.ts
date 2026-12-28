import {
  Check,
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';

// JobStatus in Vision's contract (contracts/openapi/vision-v1.yaml)
export type VisionJobStatus =
  | 'awaiting_upload'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed';

// What a workout screen needs of a finished job without asking Vision. The
// full results (bar path, velocity per rep, model versions) stay at Vision
// and are read by visionJobId. Reasons are Vision's ReasonCode values.
export interface VisionResultSummary {
  // null = the reps could not be counted
  repCount: number | null;
  // Features that came back without a result, with the reason
  unanalysable: Record<string, string>;
  // Only for a failed job
  failure: { reason: string; retryable: boolean } | null;
}

// The video of one set and its analysis (LB-R01; see notes/spec.md § Tier 3
// Vision pilot). The unique setId allows one video per set. It is not the
// primary key, because save() on a taken key would replace the first video
// instead of being refused. Deleting the set deletes this row, not the clip
// at Vision (L1c).
@Entity('set_media')
@Check('"durationMs" > 0')
export class SetMedia {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  setId: string;

  @OneToOne(() => WorkoutSet, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'setId' })
  set: WorkoutSet;

  @Column({ type: 'int' })
  durationMs: number;

  // When the clip was filmed, which can be long before it is uploaded
  @Column({ type: 'timestamp' })
  recordedAt: Date;

  // Model of the phone that filmed it, when known
  @Column({ type: 'varchar', nullable: true })
  sourceDevice: string | null;

  // Vision stores the clip, so this id is also how the video is found. Null
  // until Vision has accepted the job.
  @Column({ type: 'varchar', nullable: true, unique: true })
  visionJobId: string | null;

  @Column({ type: 'varchar', nullable: true })
  visionJobStatus: VisionJobStatus | null;

  // Null unless the job is completed or failed; a re-analysis clears it
  @Column({ type: 'jsonb', nullable: true })
  resultSummary: VisionResultSummary | null;

  @Column({ type: 'timestamp' })
  createdAt: Date;
}

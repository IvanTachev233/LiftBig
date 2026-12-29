import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';
import { decimalTransformer } from '../common/decimal.transformer';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';

// A user's own set video in LiftBig's bucket (ADR 0040). It belongs to the
// user: a set that disappears without the user deleting it leaves the video
// without a set. Never delete a row without VideoDeletionService, which keeps
// the object key until the file is gone too.
@Entity('video')
@Index(['userId', 'recordedAt'])
@Check('"durationMs" > 0')
@Check('"sizeBytes" > 0')
export class Video {
  // Made by the phone, so that asking twice is about the same video
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  // RESTRICT: a user deleted without their videos fails, instead of leaving
  // files in the bucket that nothing points to
  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'userId' })
  user: User;

  // Unique: at most one video per set
  @Column({ type: 'uuid', nullable: true })
  setId: string | null;

  @OneToOne(() => WorkoutSet, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'setId' })
  set: WorkoutSet | null;

  // As they were when the video was filmed; null when the phone didn't keep
  // them. The set's own values can change afterwards.
  @Column({ type: 'varchar', nullable: true })
  exerciseName: string | null;

  // In kg
  @Column('decimal', {
    precision: 6,
    scale: 2,
    nullable: true,
    transformer: decimalTransformer,
  })
  weight: number | null;

  @Column({ type: 'int', nullable: true })
  reps: number | null;

  // When it was filmed, which can be long before the upload
  @Column({ type: 'timestamp' })
  recordedAt: Date;

  @Column({ type: 'int' })
  durationMs: number;

  @Column({ type: 'int' })
  sizeBytes: number;

  @Column({ type: 'varchar' })
  contentType: string;

  // Random, and the same for every session of this video, so a file that
  // arrives through an older session still is this video's file
  @Column({ type: 'varchar', unique: true })
  objectKey: string;

  // The current upload session. Its address works without signing in, so it
  // never goes into a log; both are cleared once the file is there.
  @Column({ type: 'varchar', nullable: true })
  sessionUrl: string | null;

  @Column({ type: 'timestamp', nullable: true })
  sessionExpiresAt: Date | null;

  // When the API first saw the whole file in the bucket; null until then
  @Column({ type: 'timestamp', nullable: true })
  uploadedAt: Date | null;

  @Column({ type: 'timestamp' })
  createdAt: Date;
}

import { Column, Entity, PrimaryColumn } from 'typeorm';

// A video its user deleted, kept until its file can't be in the bucket any
// more (VideoDeletionService). Names no user, since it outlives the account.
@Entity('video_deletion')
export class VideoDeletion {
  @PrimaryColumn({ type: 'varchar' })
  objectKey: string;

  // So that a phone still uploading it is told, instead of making it again
  @Column({ type: 'uuid' })
  videoId: string;

  @Column({ type: 'timestamp' })
  deletedAt: Date;

  @Column({ type: 'timestamp' })
  nextAttemptAt: Date;
}

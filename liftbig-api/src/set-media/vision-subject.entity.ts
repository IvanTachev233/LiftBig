import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../auth/user.entity';

// The opaque id Vision knows a user by (LB-R01; see notes/spec.md § Tier 3
// Vision pilot › LiftBig API and Vision). The database generates it at
// random; never set it from the user's id or email. A user has a row only
// once something of theirs is sent to Vision, and it goes with the account.
@Entity('vision_subject')
export class VisionSubject {
  @PrimaryGeneratedColumn('uuid')
  subjectId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @OneToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'timestamp' })
  createdAt: Date;
}

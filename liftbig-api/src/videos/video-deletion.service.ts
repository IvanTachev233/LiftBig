import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  FindOptionsWhere,
  In,
  LessThanOrEqual,
  Repository,
} from 'typeorm';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { VideoStorage } from './storage/video-storage';
import { VideoDeletion } from './video-deletion.entity';
import { Video } from './video.entity';

const DAY_MS = 24 * 3600_000;

// Deleting a video ends its upload session, but that can fail, and a session
// that was replaced before stays open, so the file can still arrive. Its
// deletion is repeated daily for this long. Has to be longer than the week
// Cloud Storage keeps a session open. The rest is for a phone that was offline:
// while the row is here, starting the deleted video again is refused.
const LATE_FILE_MS = 30 * DAY_MS;

// Each run asks the database once, which wakes Neon, so not more often.
const SWEEP_INTERVAL_MS = 6 * 3600_000;
const RETRY_MS = 3600_000;
const SWEEP_BATCH = 100;

// How long a request that deletes videos waits for the bucket
const REQUEST_WAIT_MS = 5_000;

// What is left to do in the bucket for a video whose row is gone
export type RemovedVideo = Pick<Video, 'objectKey' | 'sessionUrl'>;

/**
 * Deletes videos their user no longer wants: the row in the caller's
 * transaction, the file afterwards and again until it is gone (ADR 0040).
 * The timer only runs while Cloud Run gives the instance CPU, which the
 * uptime check does every few minutes; every start of an instance runs it too.
 */
@Injectable()
export class VideoDeletionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('Videos');
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(VideoDeletion)
    private readonly deletions: Repository<VideoDeletion>,
    private readonly storage: VideoStorage,
  ) {}

  onApplicationBootstrap(): void {
    void this.trySweep();
    this.timer = setInterval(() => void this.trySweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Removes the rows of these videos inside the caller's transaction and
   * returns what deleteFiles needs, once that has committed.
   */
  async remove(
    manager: EntityManager,
    where: FindOptionsWhere<Video>,
  ): Promise<RemovedVideo[]> {
    const result = await manager
      .createQueryBuilder()
      .delete()
      .from(Video)
      .where(where)
      .returning(['id', 'objectKey', 'sessionUrl'])
      .execute();
    const removed = result.raw as (RemovedVideo & Pick<Video, 'id'>)[];
    if (removed.length === 0) return [];
    const now = new Date();
    await manager.insert(
      VideoDeletion,
      removed.map(({ id, objectKey }) => ({
        objectKey,
        videoId: id,
        deletedAt: now,
        nextAttemptAt: now,
      })),
    );
    return removed;
  }

  /**
   * remove() for the videos of sets the user is deleting; call it before the
   * sets go. Locks the sets first, so a video being added to one of them is
   * either seen here or refused.
   */
  async removeOfSets(
    manager: EntityManager,
    setIds: string[],
  ): Promise<RemovedVideo[]> {
    if (setIds.length === 0) return [];
    await manager
      .createQueryBuilder(WorkoutSet, 'set')
      .select('set.id')
      .where('set.id IN (:...setIds)', { setIds })
      .orderBy('set.id')
      .setLock('pessimistic_write')
      .getMany();
    return this.remove(manager, { setId: In(setIds) });
  }

  /**
   * Ends the uploads of removed videos, then makes the first attempt at their
   * files. Never fails, and gives up waiting after a few seconds: files that
   * are left, or arrive later, are deleted by sweep().
   */
  async deleteFiles(removed: RemovedVideo[]): Promise<void> {
    if (removed.length === 0 || !this.storage.configured) return;
    let timeout: NodeJS.Timeout | undefined;
    const attempts = this.endSessions(removed)
      .then(() =>
        this.deletions.findBy({
          objectKey: In(removed.map(({ objectKey }) => objectKey)),
        }),
      )
      .then((found) => this.attempt(found))
      .catch((error: unknown) => this.logFailure(error));
    await Promise.race([
      attempts,
      new Promise((done) => (timeout = setTimeout(done, REQUEST_WAIT_MS))),
    ]);
    clearTimeout(timeout);
  }

  /** Tries every deletion that is due */
  async sweep(): Promise<void> {
    if (!this.storage.configured) return;
    const now = new Date();
    let due: VideoDeletion[];
    do {
      due = await this.deletions.find({
        where: { nextAttemptAt: LessThanOrEqual(now) },
        order: { nextAttemptAt: 'ASC' },
        take: SWEEP_BATCH,
      });
      // When none of a full batch goes, storage is down: later
    } while ((await this.attempt(due)) && due.length === SWEEP_BATCH);
  }

  // Not repeated when it fails: that would mean storing the address, and
  // sweep() deletes a file that still arrives
  private async endSessions(removed: RemovedVideo[]): Promise<void> {
    await Promise.all(
      removed.map(async ({ sessionUrl }) => {
        if (!sessionUrl) return;
        try {
          await this.storage.endSession(sessionUrl);
        } catch (error) {
          this.logger.error(`Ending an upload failed: ${messageOf(error)}`);
        }
      }),
    );
  }

  // Returns whether any of them succeeded
  private async attempt(due: VideoDeletion[]): Promise<boolean> {
    const done = await Promise.all(
      due.map(async ({ objectKey, deletedAt }) => {
        try {
          await this.storage.delete(objectKey);
        } catch (error) {
          this.logFailure(error);
          await this.deletions.update(
            { objectKey },
            { nextAttemptAt: new Date(Date.now() + RETRY_MS) },
          );
          return false;
        }
        const now = Date.now();
        if (now >= deletedAt.getTime() + LATE_FILE_MS) {
          await this.deletions.delete({ objectKey });
        } else {
          await this.deletions.update(
            { objectKey },
            { nextAttemptAt: new Date(now + DAY_MS) },
          );
        }
        return true;
      }),
    );
    return done.includes(true);
  }

  private async trySweep(): Promise<void> {
    try {
      await this.sweep();
    } catch (error) {
      this.logFailure(error);
    }
  }

  private logFailure(error: unknown): void {
    this.logger.error(
      `Deleting video files failed, will retry: ${messageOf(error)}`,
    );
  }
}

// For the log: never an error object, whose fields can hold more
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

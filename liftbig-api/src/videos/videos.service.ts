import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { Brackets, IsNull, Not, Repository } from 'typeorm';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { ListVideosDto, StartVideoDto } from './dto/video.dto';
import { VideoStorage, VideoStorageError } from './storage/video-storage';
import { VideoDeletion } from './video-deletion.entity';
import { VideoDeletionService } from './video-deletion.service';
import { Video } from './video.entity';

const FOREIGN_KEY_VIOLATION = '23503';

// As Vision's upload sessions (ADR 0032). Only says when the API makes a new
// one: a file that still arrives through the old session counts.
const SESSION_MS = 24 * 3600_000;
const PLAYBACK_MS = 15 * 60_000;
// Every part of a resumable upload but the last is a multiple of this
const CHUNK_MULTIPLE_BYTES = 262_144;

// How many unconfirmed uploads the list looks for in the bucket
const MAX_UNCONFIRMED = 20;

export interface VideoView {
  id: string;
  setId: string | null;
  exerciseName: string | null;
  weight: number | null;
  reps: number | null;
  recordedAt: Date;
  durationMs: number;
  sizeBytes: number;
  status: 'awaiting_upload' | 'uploaded';
  uploadedAt: Date | null;
}

export interface VideoUpload {
  mode: 'resumable';
  method: 'PUT';
  url: string;
  chunkMultipleBytes: number;
  expiresAt: Date;
}

export interface StartedVideo extends VideoView {
  // Where to send the file; null once it has arrived
  upload: VideoUpload | null;
}

export interface VideoPage {
  videos: VideoView[];
  nextCursor: string | null;
}

function toView(video: Video): VideoView {
  return {
    id: video.id,
    setId: video.setId,
    exerciseName: video.exerciseName,
    weight: video.weight,
    reps: video.reps,
    recordedAt: video.recordedAt,
    durationMs: video.durationMs,
    sizeBytes: video.sizeBytes,
    status: video.uploadedAt ? 'uploaded' : 'awaiting_upload',
    uploadedAt: video.uploadedAt,
  };
}

function isSameFile(video: Video, dto: StartVideoDto): boolean {
  return (
    video.sizeBytes === dto.sizeBytes &&
    video.contentType === dto.contentType &&
    video.durationMs === dto.durationMs &&
    video.recordedAt.getTime() === new Date(dto.recordedAt).getTime()
  );
}

// A user's own set videos in LiftBig's bucket (ADR 0040)
@Injectable()
export class VideosService {
  private readonly logger = new Logger('Videos');

  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    @InjectRepository(VideoDeletion)
    private readonly deletions: Repository<VideoDeletion>,
    @InjectRepository(WorkoutSet)
    private readonly sets: Repository<WorkoutSet>,
    private readonly storage: VideoStorage,
    private readonly deletion: VideoDeletionService,
  ) {}

  /**
   * Stores a video and gives the session to upload its file to. Safe to
   * repeat: the same video gets the session it has, none once its file has
   * arrived, and a new one after the expiry or when storage dropped it.
   */
  async start(userId: string, dto: StartVideoDto): Promise<StartedVideo> {
    this.assertStorage();
    const video = await this.claim(userId, dto);
    if (await this.hasArrived(video)) return { ...toView(video), upload: null };

    const current = this.uploadOf(video);
    if (current && !dto.sessionGone)
      return { ...toView(video), upload: current };

    const sessionUrl = await this.ask(() =>
      this.storage.startSession({
        key: video.objectKey,
        contentType: video.contentType,
        sizeBytes: video.sizeBytes,
      }),
    );
    // Unless another request stored a session, or the file was seen, meanwhile
    await this.videos.update(
      {
        id: video.id,
        uploadedAt: IsNull(),
        sessionUrl: video.sessionUrl ?? IsNull(),
      },
      { sessionUrl, sessionExpiresAt: new Date(Date.now() + SESSION_MS) },
    );
    const stored = await this.videos.findOneBy({ id: video.id, userId });
    // Deleted meanwhile: nobody gets the new session, so no file comes
    if (!stored) throw this.deleted();
    return { ...toView(stored), upload: this.uploadOf(stored) };
  }

  /** Counts the video as uploaded, once its whole file is in the bucket */
  async confirm(userId: string, id: string): Promise<VideoView> {
    return toView(await this.arrived(userId, id));
  }

  /** A link that plays the video for 15 minutes; made anew each time */
  async playback(
    userId: string,
    id: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const video = await this.arrived(userId, id);
    this.assertStorage();
    const expiresAt = new Date(Date.now() + PLAYBACK_MS);
    const url = await this.ask(() =>
      this.storage.playbackUrl(video.objectKey, expiresAt),
    );
    return { url, expiresAt };
  }

  /** The user's uploaded videos, newest first by when they were filmed */
  async list(
    userId: string,
    { limit, cursor }: ListVideosDto,
  ): Promise<VideoPage> {
    const after = cursor === undefined ? null : readCursor(cursor);
    if (!after) await this.findUnconfirmed(userId);

    const query = this.videos
      .createQueryBuilder('video')
      .where('video.userId = :userId', { userId })
      .andWhere('video.uploadedAt IS NOT NULL')
      .orderBy('video.recordedAt', 'DESC')
      .addOrderBy('video.id', 'DESC')
      .take(limit + 1);
    if (after) {
      query.andWhere(
        new Brackets((older) =>
          older
            .where('video.recordedAt < :recordedAt')
            .orWhere('video.recordedAt = :recordedAt AND video.id < :id'),
        ),
        after,
      );
    }
    const found = await query.getMany();
    const page = found.slice(0, limit);
    return {
      videos: page.map(toView),
      nextCursor: found.length > limit ? toCursor(page[limit - 1]) : null,
    };
  }

  /** Deletes the video now and its file as soon as storage allows */
  async remove(userId: string, id: string): Promise<void> {
    const removed = await this.videos.manager.transaction((manager) =>
      this.deletion.remove(manager, { id, userId }),
    );
    if (removed.length === 0) throw this.notFound(id);
    await this.deletion.deleteFiles(removed);
  }

  // The video's row, stored before storage is asked for anything so that the
  // database refuses a second video on the set
  private async claim(userId: string, dto: StartVideoDto): Promise<Video> {
    const existing = await this.videos.findOneBy({ id: dto.id });
    // Its set may be gone by now, so the set isn't looked at again
    if (existing) return this.own(existing, userId, dto);

    if (await this.deletions.existsBy({ videoId: dto.id })) {
      throw this.deleted();
    }
    const setId = dto.setId ?? null;
    if (setId) await this.assertOwnSet(userId, setId);
    try {
      await this.videos
        .createQueryBuilder()
        .insert()
        .values({
          id: dto.id,
          userId,
          setId,
          exerciseName: dto.exerciseName ?? null,
          weight: dto.weight ?? null,
          reps: dto.reps ?? null,
          recordedAt: new Date(dto.recordedAt),
          durationMs: dto.durationMs,
          sizeBytes: dto.sizeBytes,
          contentType: dto.contentType,
          objectKey: `videos/${randomUUID()}`,
          createdAt: new Date(),
        })
        .orIgnore()
        .execute();
    } catch (error) {
      // The set was deleted meanwhile
      if ((error as { code?: string }).code === FOREIGN_KEY_VIOLATION) {
        throw this.setNotFound();
      }
      throw error;
    }
    const stored = await this.videos.findOneBy({ id: dto.id });
    if (stored) return this.own(stored, userId, dto);
    const other = setId && (await this.videos.findOneBy({ setId }));
    if (!other) throw this.deleted();
    // Named, because one that never arrived isn't in the list: the app can
    // offer to delete it
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: 'SET_HAS_VIDEO',
      message: 'This set already has a video',
      videoId: other.id,
    });
  }

  private own(video: Video, userId: string, dto: StartVideoDto): Video {
    if (video.userId !== userId) throw this.notFound(video.id);
    if (!isSameFile(video, dto)) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'VIDEO_DIFFERS',
        message: 'This id belongs to a video with another file',
      });
    }
    return video;
  }

  // A set that isn't logged yet may upload its video: abandoning its program
  // no longer deletes the video. To refuse it again, check `made` here, as
  // SetMediaService does.
  private async assertOwnSet(userId: string, setId: string): Promise<void> {
    const own = await this.sets.existsBy({
      id: setId,
      workoutExercise: { workout: { userId } },
    });
    if (!own) throw this.setNotFound();
  }

  private uploadOf(video: Video): VideoUpload | null {
    const { sessionUrl: url, sessionExpiresAt: expiresAt } = video;
    if (!url || !expiresAt || expiresAt.getTime() <= Date.now()) return null;
    return {
      mode: 'resumable',
      method: 'PUT',
      url,
      chunkMultipleBytes: CHUNK_MULTIPLE_BYTES,
      expiresAt,
    };
  }

  private async arrived(userId: string, id: string): Promise<Video> {
    const video = await this.videos.findOneBy({ id, userId });
    if (!video) throw this.notFound(id);
    if (!video.uploadedAt) this.assertStorage();
    if (!(await this.hasArrived(video))) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'VIDEO_NOT_ARRIVED',
        message: "The video hasn't been uploaded yet",
      });
    }
    return video;
  }

  // Looks in the bucket until the file has been seen there once, whichever
  // session it came through, and then marks the video as uploaded
  private async hasArrived(video: Video): Promise<boolean> {
    if (video.uploadedAt) return true;
    // Without a session no file can have come
    if (!video.sessionUrl) return false;
    const size = await this.ask(() => this.storage.sizeOf(video.objectKey));
    if (size === null) return false;
    if (size !== video.sizeBytes) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'VIDEO_WRONG_SIZE',
        message: "The uploaded file isn't this video. Delete it and try again.",
      });
    }
    const seen = {
      uploadedAt: new Date(),
      sessionUrl: null,
      sessionExpiresAt: null,
    };
    const { affected } = await this.videos.update(
      { id: video.id, uploadedAt: IsNull() },
      seen,
    );
    if (affected) {
      Object.assign(video, seen);
      return true;
    }
    // Another request saw it first, or the user deleted the video
    const current = await this.videos.findOneBy({ id: video.id });
    if (!current) throw this.notFound(video.id);
    Object.assign(video, current);
    return true;
  }

  // The phone deletes its copy when storage has the file, which can be before
  // it gets to confirm. Such a video must still show.
  private async findUnconfirmed(userId: string): Promise<void> {
    if (!this.storage.configured) return;
    const waiting = await this.videos.find({
      where: { userId, uploadedAt: IsNull(), sessionUrl: Not(IsNull()) },
      order: { sessionExpiresAt: 'DESC' },
      take: MAX_UNCONFIRMED,
    });
    await Promise.all(
      waiting.map((video) =>
        this.hasArrived(video).catch((error: unknown) => {
          // The rest of the list is still worth showing; the next one retries
          if (!(error instanceof HttpException)) throw error;
        }),
      ),
    );
  }

  // Passes a failure on as a 503, and to the log without any link
  private async ask<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof VideoStorageError)) throw error;
      this.logger.error(error.message);
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'VIDEO_STORAGE_UNAVAILABLE',
        message: "Videos aren't available right now. Try again later.",
      });
    }
  }

  private assertStorage(): void {
    if (this.storage.configured) return;
    throw new ServiceUnavailableException({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'VIDEO_STORAGE_OFF',
      message: "Videos can't be uploaded or played here yet",
    });
  }

  private notFound(id: string): NotFoundException {
    return new NotFoundException({
      statusCode: HttpStatus.NOT_FOUND,
      code: 'VIDEO_NOT_FOUND',
      message: `Video with ID "${id}" not found`,
    });
  }

  private setNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: HttpStatus.NOT_FOUND,
      code: 'SET_NOT_FOUND',
      message: 'The set of this video was not found',
    });
  }

  private deleted(): GoneException {
    return new GoneException({
      statusCode: HttpStatus.GONE,
      code: 'VIDEO_DELETED',
      message: 'This video was deleted',
    });
  }
}

function toCursor({ recordedAt, id }: Video): string {
  return Buffer.from(`${recordedAt.toISOString()}_${id}`).toString('base64url');
}

function readCursor(cursor: string): { recordedAt: Date; id: string } {
  const [time, id] = Buffer.from(cursor, 'base64url').toString().split('_');
  const recordedAt = new Date(time);
  if (Number.isNaN(recordedAt.getTime()) || !isUUID(id)) {
    throw new BadRequestException('cursor is not a nextCursor of this list');
  }
  return { recordedAt, id };
}

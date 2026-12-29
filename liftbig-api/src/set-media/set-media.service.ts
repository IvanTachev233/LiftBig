import {
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { IsNull, Repository } from 'typeorm';
import { PoliciesService } from '../policies/policies.service';
import { ConsentPurpose } from '../policies/policy-versions';
import {
  CreatedJob,
  CreateJobRequest,
  ResumableUpload,
  VisionClient,
  VisionError,
  VisionJob,
} from '../vision/vision-client';
import { Exercise } from '../workouts/entities/exercise.entity';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { CreateSetMediaDto } from './dto/create-set-media.dto';
import { SetMedia, VisionJobStatus } from './set-media.entity';
import { visionLift } from './vision-lift';
import { VisionSubject } from './vision-subject.entity';

const FOREIGN_KEY_VIOLATION = '23503';

// How many expired jobs in a row createJob steps over
const MAX_EXPIRED_JOBS = 10;

export interface SetMediaView {
  id: string;
  setId: string;
  status: VisionJobStatus;
  // Where to send the video; null once it has arrived or the job has failed
  upload: ResumableUpload | null;
}

function uploadExpired(job: VisionJob): boolean {
  return job.status === 'failed' && job.failure?.reason === 'upload_expired';
}

function isSameClip(media: SetMedia, dto: CreateSetMediaDto): boolean {
  return (
    media.durationMs === dto.durationMs &&
    media.recordedAt.getTime() === new Date(dto.recordedAt).getTime()
  );
}

@Injectable()
export class SetMediaService {
  constructor(
    @InjectRepository(SetMedia)
    private readonly media: Repository<SetMedia>,
    @InjectRepository(VisionSubject)
    private readonly subjects: Repository<VisionSubject>,
    @InjectRepository(WorkoutSet)
    private readonly sets: Repository<WorkoutSet>,
    private readonly policies: PoliciesService,
    private readonly vision: VisionClient,
  ) {}

  /**
   * Stores the clip of one of the user's sets, creates its job at Vision and
   * returns where to upload it. The same clip can be announced again, for
   * example after a lost answer: it gets the job it already has, and a new
   * one only if no video arrived and the upload expired or the training
   * consent changed. A second clip is refused.
   */
  async create(
    userId: string,
    setId: string,
    dto: CreateSetMediaDto,
  ): Promise<SetMediaView> {
    const lift = visionLift(await this.exerciseOf(userId, setId));
    const media = await this.claim(setId, dto);
    const { job, upload } = await this.jobFor(userId, media, lift, dto);

    // A known job's row is left alone: its result may just have been stored
    if (job.id !== media.visionJobId) {
      const { affected } = await this.media.update(
        { id: media.id, visionJobId: media.visionJobId ?? IsNull() },
        {
          visionJobId: job.id,
          visionJobStatus: job.status,
          resultSummary: null,
        },
      );
      if (!affected) {
        // While Vision answered, another request stored this same job, or
        // the set was deleted, got another clip or another job. In the last
        // three nobody has this upload URL, so the job expires unused.
        const current = await this.media.findOneBy({ id: media.id });
        if (!current) {
          await this.exerciseOf(userId, setId);
          throw this.hasVideo();
        }
        if (current.visionJobId !== job.id) throw this.unavailable();
      }
    }
    return {
      id: media.id,
      setId,
      status: job.status,
      upload: upload && {
        mode: upload.mode,
        method: upload.method,
        url: upload.url,
        chunkMultipleBytes: upload.chunkMultipleBytes,
        expiresAt: upload.expiresAt,
      },
    };
  }

  // The exercise of an own set that has its result logged; refuses other sets
  private async exerciseOf(userId: string, setId: string): Promise<Exercise> {
    const set = await this.sets.findOne({
      where: { id: setId, workoutExercise: { workout: { userId } } },
      relations: { workoutExercise: { exercise: true } },
    });
    if (!set) throw this.notFound(setId);
    // Abandoning a program deletes its workouts that weren't started, and
    // their videos with them. Logging a set starts its workout, so a video
    // on a logged set is safe from that (ADR 0034).
    if (set.made === null) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'SET_NOT_LOGGED',
        message: 'Log the set before adding its video',
      });
    }
    return set.workoutExercise.exercise;
  }

  // The set's row for this clip, stored before Vision is called so that the
  // database refuses a second video
  private async claim(
    setId: string,
    dto: CreateSetMediaDto,
  ): Promise<SetMedia> {
    const existing = await this.media.findOneBy({ setId });
    if (existing && isSameClip(existing, dto)) return existing;
    // A clip without a job never got an upload URL, so nothing is lost with it
    if (existing) {
      await this.media.delete({ id: existing.id, visionJobId: IsNull() });
    }

    try {
      await this.media
        .createQueryBuilder()
        .insert()
        .values({
          setId,
          durationMs: dto.durationMs,
          recordedAt: new Date(dto.recordedAt),
          sourceDevice: dto.sourceDevice ?? null,
          createdAt: new Date(),
        })
        .orIgnore()
        .execute();
    } catch (error) {
      if ((error as { code?: string }).code === FOREIGN_KEY_VIOLATION) {
        throw this.notFound(setId);
      }
      throw error;
    }
    const stored = await this.media.findOneBy({ setId });
    if (!stored) throw this.notFound(setId);
    if (!isSameClip(stored, dto)) throw this.hasVideo();
    return stored;
  }

  private async jobFor(
    userId: string,
    media: SetMedia,
    lift: CreateJobRequest['lift'],
    dto: CreateSetMediaDto,
  ): Promise<CreatedJob> {
    const subjectId = await this.subjectIdOf(userId);
    const { consents } = await this.policies.status(userId);
    const request: CreateJobRequest = {
      lift,
      features: ['bar_path', 'velocity', 'rep_count', 'verification_checks'],
      subjectId,
      trainingAllowed: consents[ConsentPurpose.VIDEO_TRAINING],
      video: {
        contentType: dto.contentType,
        sizeBytes: dto.sizeBytes,
        uploadMode: 'resumable',
      },
    };
    try {
      if (media.visionJobId) {
        // Vision forgets a key after 24 hours, so ask before creating again
        const job = await this.vision.getJob(media.visionJobId);
        if (job && job.status !== 'awaiting_upload' && !uploadExpired(job)) {
          return { job, upload: null };
        }
      }
      return await this.createJob(media.id, request);
    } catch (error) {
      if (!(error instanceof VisionError)) throw error;
      if (error.status === 413) {
        throw new PayloadTooLargeException('The video is too large');
      }
      throw this.unavailable();
    }
  }

  // The key covers the whole request, so a changed one gets a job of its own
  // instead of Vision's 409. While Vision still knows the key of a job whose
  // upload expired, that job's id makes the next key.
  private async createJob(
    mediaId: string,
    request: CreateJobRequest,
  ): Promise<CreatedJob> {
    const hash = createHash('sha256').update(JSON.stringify(request));
    const base = `${mediaId}:${hash.digest('hex').slice(0, 32)}`;
    let key = base;
    for (let i = 0; i <= MAX_EXPIRED_JOBS; i++) {
      const created = await this.vision.createJob(request, key);
      if (!uploadExpired(created.job)) return created;
      key = `${base}:${created.job.id}`;
    }
    throw new VisionError('Every job for this clip has expired');
  }

  // Made by the database when something is first sent to Vision (ADR 0033)
  private async subjectIdOf(userId: string): Promise<string> {
    await this.subjects
      .createQueryBuilder()
      .insert()
      .values({ userId, createdAt: new Date() })
      .orIgnore()
      .execute();
    return (await this.subjects.findOneByOrFail({ userId })).subjectId;
  }

  private notFound(setId: string): NotFoundException {
    return new NotFoundException(`Set with ID "${setId}" not found`);
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException(
      "Videos can't be uploaded right now. Try again later.",
    );
  }

  private hasVideo(): ConflictException {
    return new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: 'SET_HAS_VIDEO',
      message: 'This set already has a video',
    });
  }
}

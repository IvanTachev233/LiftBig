import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { User } from '../src/auth/user.entity';
import { FeatureFlag } from '../src/feature-flags/feature-flag.entity';
import { CONSENT_TEXT_VERSIONS } from '../src/policies/policy-versions';
import {
  ProgramEnrollment,
  ProgramEnrollmentStatus,
} from '../src/programs/entities/program-enrollment.entity';
import { ProgramTemplate } from '../src/programs/entities/program-template.entity';
import { SetMedia } from '../src/set-media/set-media.entity';
import { VisionSubject } from '../src/set-media/vision-subject.entity';
import { Exercise } from '../src/workouts/entities/exercise.entity';
import { WorkoutExercise } from '../src/workouts/entities/workout-exercise.entity';
import { WorkoutSet } from '../src/workouts/entities/workout-set.entity';
import { Workout } from '../src/workouts/entities/workout.entity';
import { createE2eApp, E2eUser, registerAndLogin } from './e2e-app';
import { FakeVision } from './fake-vision';

interface MediaBody {
  id: string;
  setId: string;
  status: string;
  upload: { url: string } | null;
  code?: string;
}

const CLIP = {
  durationMs: 9400,
  recordedAt: '2026-12-28T10:14:03.250Z',
  contentType: 'video/mp4',
  sizeBytes: 18874368,
  sourceDevice: 'Pixel 10 Pro',
};
const OTHER_CLIP = { ...CLIP, recordedAt: '2026-12-28T10:20:00.000Z' };

// L1a: a set's video is announced to Vision and the app gets the upload URL.
// See notes/spec.md § Tier 3 Vision pilot. Vision is a stub over real HTTP.
describe('POST /sets/:id/media (e2e)', () => {
  const vision = new FakeVision();
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let squat: Exercise;
  let user: E2eUser;

  const media = () => dataSource.getRepository(SetMedia);

  const post = (who: E2eUser, setId: string, clip: object = CLIP) =>
    request(app.getHttpServer())
      .post(`/sets/${setId}/media`)
      .set('Authorization', `Bearer ${who.token}`)
      .send(clip);

  const bodyOf = (response: { body: unknown }) => response.body as MediaBody;

  const setFlag = (userId: string, enabled: boolean) =>
    dataSource
      .getRepository(FeatureFlag)
      .insert({ userId, flag: 'vision', enabled, createdAt: new Date() });

  const pilotLifter = async () => {
    const lifter = await registerAndLogin(app);
    await setFlag(lifter.id, true);
    return lifter;
  };

  const setConsent = (who: E2eUser, granted: boolean) =>
    request(app.getHttpServer())
      .put('/users/me/consents/video_training')
      .set('Authorization', `Bearer ${who.token}`)
      .send({ granted, textVersion: CONSENT_TEXT_VERSIONS.video_training })
      .expect((res) => {
        if (res.status >= 300) throw new Error(`consent: ${res.status}`);
      });

  // One set, logged as made unless told otherwise
  const addSet = async (
    userId: string,
    {
      made = true,
      exercise = squat,
      workout: extra = {},
    }: {
      made?: boolean | null;
      exercise?: Exercise;
      workout?: Partial<Workout>;
    } = {},
  ) => {
    const workout = await dataSource.getRepository(Workout).save({
      userId,
      name: 'Squat day',
      date: new Date('2026-12-28'),
      ...extra,
    });
    const card = await dataSource.getRepository(WorkoutExercise).save({
      workoutId: workout.id,
      exerciseId: exercise.id,
      order: 1,
    });
    const set = await dataSource.getRepository(WorkoutSet).save({
      workoutExerciseId: card.id,
      reps: 5,
      weight: 100,
      order: 1,
      made,
    });
    return { id: set.id, workoutId: workout.id };
  };

  const expectNothingSent = async (setId: string) => {
    expect(vision.requests).toEqual([]);
    expect(await media().countBy({ setId })).toBe(0);
  };

  beforeAll(async () => {
    process.env.VISION_API_URL = await vision.listen();
    process.env.VISION_API_KEY = vision.apiKey;
    app = await createE2eApp();
    dataSource = app.get(DataSource);
    squat = await dataSource
      .getRepository(Exercise)
      .findOneByOrFail({ name: 'Back Squat' });
    user = await pilotLifter();
  });

  beforeEach(() => vision.reset());

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    delete process.env.VISION_API_URL;
    delete process.env.VISION_API_KEY;
    await app.close();
    await vision.close();
  });

  describe('who can use it', () => {
    it('answers 401 without a token', async () => {
      const { id } = await addSet(user.id);
      await request(app.getHttpServer())
        .post(`/sets/${id}/media`)
        .send(CLIP)
        .expect(401);
      await expectNothingSent(id);
    });

    it('answers 403 with the flag off, whatever the request holds', async () => {
      const noRow = await registerAndLogin(app);
      const off = await registerAndLogin(app);
      await setFlag(off.id, false);
      for (const lifter of [noRow, off]) {
        const { id } = await addSet(lifter.id);
        await post(lifter, id).expect(403);
        await post(lifter, id, {}).expect(403);
        await expectNothingSent(id);
      }
    });

    it("answers 404 for another user's set, also to their coach", async () => {
      const lifter = await registerAndLogin(app);
      const coach = await registerAndLogin(app, 'COACH');
      await setFlag(coach.id, true);
      await dataSource
        .getRepository(User)
        .update(lifter.id, { coachId: coach.id });
      const { id } = await addSet(lifter.id);

      await post(user, id).expect(404);
      await post(coach, id).expect(404);
      await expectNothingSent(id);
    });

    it('answers 404 for a set that does not exist, 400 for no id', async () => {
      await post(user, '7d3f1c52-0d0c-4d52-9a35-0f6f5f1f0f11').expect(404);
      await post(user, 'not-an-id').expect(400);
      expect(vision.requests).toEqual([]);
    });
  });

  describe('a new video', () => {
    it('is created at Vision and answered with the upload only', async () => {
      const { id: setId } = await addSet(user.id);
      const response = await post(user, setId).expect(201);

      const [job] = vision.allJobs();
      const stored = await media().findOneByOrFail({ setId });
      expect(response.body).toEqual({
        id: stored.id,
        setId,
        status: 'awaiting_upload',
        upload: {
          mode: 'resumable',
          method: 'PUT',
          url: `https://storage.example/upload?upload_id=${job.id}`,
          chunkMultipleBytes: 262144,
          expiresAt: expect.any(String) as string,
        },
      });
      expect(stored).toMatchObject({
        durationMs: 9400,
        recordedAt: new Date(CLIP.recordedAt),
        sourceDevice: 'Pixel 10 Pro',
        visionJobId: job.id,
        visionJobStatus: 'awaiting_upload',
        resultSummary: null,
      });
    });

    it('never shows the API key or the subject id', async () => {
      const { id } = await addSet(user.id);
      const response = await post(user, id).expect(201);
      const { subjectId } = await dataSource
        .getRepository(VisionSubject)
        .findOneByOrFail({ userId: user.id });

      const shown = JSON.stringify([response.headers, response.body]);
      expect(shown).not.toContain(vision.apiKey);
      expect(shown).not.toContain(subjectId);
    });

    it('sends Vision the contract fields and nothing about the user', async () => {
      const { id, workoutId } = await addSet(user.id);
      await post(user, id).expect(201);

      const [sent] = vision.requests;
      expect(sent).toMatchObject({
        method: 'POST',
        path: '/v1/jobs',
        authorization: `Bearer ${vision.apiKey}`,
        key: expect.stringMatching(/^[A-Za-z0-9._:-]{8,128}$/) as string,
      });
      const { subjectId } = await dataSource
        .getRepository(VisionSubject)
        .findOneByOrFail({ userId: user.id });
      expect(JSON.parse(sent.body)).toEqual({
        lift: 'squat',
        features: ['bar_path', 'velocity', 'rep_count', 'verification_checks'],
        subjectId,
        trainingAllowed: false,
        video: {
          contentType: 'video/mp4',
          sizeBytes: 18874368,
          uploadMode: 'resumable',
        },
      });
      for (const own of [user.id, user.email, 'E2E User', id, workoutId]) {
        expect(JSON.stringify(sent)).not.toContain(own);
      }
    });

    it('uses one subject id per user', async () => {
      const other = await pilotLifter();
      await post(user, (await addSet(user.id)).id).expect(201);
      await post(user, (await addSet(user.id)).id).expect(201);
      await post(other, (await addSet(other.id)).id).expect(201);

      const [first, second, theirs] = vision.created.map((r) => r.subjectId);
      expect(second).toBe(first);
      expect(theirs).not.toBe(first);
    });
  });

  describe('training consent', () => {
    it('is false without a choice, then follows the latest one', async () => {
      const lifter = await pilotLifter();
      const announce = async () =>
        post(lifter, (await addSet(lifter.id)).id).expect(201);

      await announce();
      await setConsent(lifter, true);
      await announce();
      await setConsent(lifter, false);
      await announce();

      expect(vision.created.map((r) => r.trainingAllowed)).toEqual([
        false,
        true,
        false,
      ]);
    });

    it('starts a new job when it changed before the video arrived', async () => {
      const lifter = await pilotLifter();
      await setConsent(lifter, true);
      const { id: setId } = await addSet(lifter.id);
      const first = bodyOf(await post(lifter, setId).expect(201));
      await setConsent(lifter, false);
      const second = bodyOf(await post(lifter, setId).expect(201));

      expect(second.id).toBe(first.id);
      expect(second.upload!.url).not.toBe(first.upload!.url);
      const latest = vision.allJobs()[1];
      expect(latest.trainingAllowed).toBe(false);
      expect(await media().findOneByOrFail({ setId })).toMatchObject({
        visionJobId: latest.id,
      });
    });
  });

  describe('which sets', () => {
    it('refuses a set that is not logged and takes a missed one', async () => {
      const planned = await addSet(user.id, { made: null });
      const refused = await post(user, planned.id).expect(409);
      expect(bodyOf(refused).code).toBe('SET_NOT_LOGGED');
      await expectNothingSent(planned.id);

      const missed = await addSet(user.id, { made: false });
      await post(user, missed.id).expect(201);
    });

    it('so abandoning a program deletes no video', async () => {
      const lifter = await pilotLifter();
      const [program] = await dataSource
        .getRepository(ProgramTemplate)
        .find({ take: 1 });
      const enrollment = await dataSource
        .getRepository(ProgramEnrollment)
        .save({
          userId: lifter.id,
          programId: program.id,
          programVersion: program.version,
          startDate: '2026-12-28',
          status: ProgramEnrollmentStatus.ACTIVE,
          maxesSnapshot: {},
        });
      const workout = { programEnrollmentId: enrollment.id };
      const planned = await addSet(lifter.id, { made: null, workout });
      const logged = await addSet(lifter.id, { made: null, workout });
      await post(lifter, planned.id).expect(409);
      await request(app.getHttpServer())
        .patch(`/workouts/${logged.workoutId}/sets/${logged.id}`)
        .set('Authorization', `Bearer ${lifter.token}`)
        .send({ made: true })
        .expect(200);
      await post(lifter, logged.id).expect(201);

      await request(app.getHttpServer())
        .post(`/program-enrollments/${enrollment.id}/abandon`)
        .set('Authorization', `Bearer ${lifter.token}`)
        .expect((res) => {
          if (res.status >= 300) throw new Error(`abandon: ${res.status}`);
        });

      const sets = dataSource.getRepository(WorkoutSet);
      expect(await sets.countBy({ id: planned.id })).toBe(0);
      expect(await media().countBy({ setId: logged.id })).toBe(1);
    });

    it.each([
      ['Deadlift', 'deadlift'],
      ['Bench Press', 'bench_press'],
      ['Snatch', 'other'],
      ['Leg Press', 'other'],
      ['Goblet Squat', 'other'],
    ])('takes a video of %s as the lift %s', async (name, lift) => {
      const exercise = await dataSource
        .getRepository(Exercise)
        .findOneByOrFail({ name });
      const { id } = await addSet(user.id, { exercise });
      const { status, upload } = bodyOf(await post(user, id).expect(201));
      expect(status).toBe('awaiting_upload');
      expect(upload).not.toBeNull();
      expect(vision.created).toEqual([expect.objectContaining({ lift })]);
    });

    it("takes a video of a coach's own exercise", async () => {
      const exercise = await dataSource
        .getRepository(Exercise)
        .save({ name: 'My Squat', createdById: user.id });
      const { id } = await addSet(user.id, { exercise });
      await post(user, id).expect(201);
      expect(vision.created).toEqual([
        expect.objectContaining({ lift: 'other' }),
      ]);
    });
  });

  it.each([
    ['no length', { durationMs: 0 }],
    ['more than 60 seconds', { durationMs: 60001 }],
    ['a broken length', { durationMs: 9400.5 }],
    ['an empty file', { sizeBytes: 0 }],
    ['more than 200 MiB', { sizeBytes: 209715201 }],
    ['another file type', { contentType: 'video/webm' }],
    ['no recording time', { recordedAt: undefined }],
    ['a broken recording time', { recordedAt: 'yesterday' }],
    ['a week date', { recordedAt: '2026-W53-1' }],
    ['a time without a zone', { recordedAt: '2026-12-28T10:14:03' }],
    ['a leap second', { recordedAt: '2026-12-28T23:59:60Z' }],
    ['a very long device name', { sourceDevice: 'x'.repeat(101) }],
  ])('answers 400 to %s', async (_, wrong) => {
    const { id } = await addSet(user.id);
    await post(user, id, { ...CLIP, ...wrong }).expect(400);
    await expectNothingSent(id);
  });

  it('takes a clip of exactly 60 seconds and 200 MiB, device unknown', async () => {
    const { id } = await addSet(user.id);
    await post(user, id, {
      ...CLIP,
      durationMs: 60000,
      sizeBytes: 209715200,
      sourceDevice: undefined,
    }).expect(201);
  });

  describe('asking again for the same clip', () => {
    it('gives the same upload, without a second job', async () => {
      const { id } = await addSet(user.id);
      const first = await post(user, id).expect(201);
      const second = await post(user, id).expect(201);
      expect(second.body).toEqual(first.body);
      expect(vision.allJobs()).toHaveLength(1);
    });

    it('gives one job to two requests at once', async () => {
      const { id } = await addSet(user.id);
      const [first, second] = await Promise.all([
        post(user, id),
        post(user, id),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body).toEqual(first.body);
      expect(vision.allJobs()).toHaveLength(1);
      expect(await media().countBy({ setId: id })).toBe(1);
    });

    it('keeps the job stored first when consent changed in between', async () => {
      const lifter = await pilotLifter();
      const { id: setId } = await addSet(lifter.id);
      let during: MediaBody | undefined;
      vision.duringNext(async () => {
        await setConsent(lifter, true);
        during = bodyOf(await post(lifter, setId).expect(201));
      });
      await post(lifter, setId).expect(503);

      const { visionJobId } = await media().findOneByOrFail({ setId });
      expect(during!.upload!.url).toContain(visionJobId);
      const job = vision.allJobs().find(({ id }) => id === visionJobId);
      expect(job!.trainingAllowed).toBe(true);
      expect((await post(lifter, setId).expect(201)).body).toEqual(during);
    });

    it("finds the job when Vision's answer was lost", async () => {
      const { id: setId } = await addSet(user.id);
      vision.loseNextAnswer();
      await post(user, setId).expect(503);
      await post(user, setId).expect(201);
      const [job, ...more] = vision.allJobs();
      expect(more).toEqual([]);
      expect(await media().findOneByOrFail({ setId })).toMatchObject({
        visionJobId: job.id,
      });
    });

    it('answers 200 without an upload once the video arrived', async () => {
      const lifter = await pilotLifter();
      const { id: setId } = await addSet(lifter.id);
      const { id } = bodyOf(await post(lifter, setId).expect(201));
      const [job] = vision.allJobs();
      vision.setStatus(job.id, 'completed');
      // Neither a forgotten key nor another consent may start a second job
      vision.forgetKeys();
      await setConsent(lifter, true);

      const again = await post(lifter, setId).expect(200);
      expect(again.body).toEqual({
        id,
        setId,
        status: 'completed',
        upload: null,
      });
      expect(vision.allJobs()).toHaveLength(1);
    });

    it('leaves what is stored about a known job alone', async () => {
      const { id: setId } = await addSet(user.id);
      await post(user, setId).expect(201);
      const result = {
        visionJobStatus: 'completed' as const,
        resultSummary: { repCount: 5, unanalysable: {}, failure: null },
      };
      // The result is stored (L1b) while Vision's answer here is a step behind
      vision.setStatus(vision.allJobs()[0].id, 'processing');
      vision.duringNext(async () => {
        await media().update({ setId }, result);
      });
      await post(user, setId).expect(200);
      expect(await media().findOneByOrFail({ setId })).toMatchObject(result);
    });

    it.each([
      ['a day later', true],
      ['while Vision still knows the key', false],
    ])('starts a new job when the upload expired, %s', async (_, forget) => {
      const { id: setId } = await addSet(user.id);
      await post(user, setId).expect(201);
      const [expired] = vision.allJobs();
      vision.setStatus(expired.id, 'failed', {
        reason: 'upload_expired',
        retryable: true,
      });
      if (forget) vision.forgetKeys();

      const fresh = await post(user, setId).expect(201);
      const [, job] = vision.allJobs();
      expect(bodyOf(fresh).upload!.url).toContain(job.id);
      expect(await media().findOneByOrFail({ setId })).toMatchObject({
        visionJobId: job.id,
        visionJobStatus: 'awaiting_upload',
      });
      // And that one is found again too
      expect((await post(user, setId).expect(201)).body).toEqual(fresh.body);
      expect(vision.allJobs()).toHaveLength(2);
    });

    it('starts no new job after another failure', async () => {
      const { id } = await addSet(user.id);
      await post(user, id).expect(201);
      vision.setStatus(vision.allJobs()[0].id, 'failed', {
        reason: 'video_unreadable',
        retryable: false,
      });
      const again = await post(user, id).expect(200);
      expect(again.body).toMatchObject({ status: 'failed', upload: null });
      expect(vision.allJobs()).toHaveLength(1);
    });
  });

  describe('another clip on the same set', () => {
    it('is refused and the first is kept', async () => {
      const { id: setId } = await addSet(user.id);
      await post(user, setId).expect(201);
      const refused = await post(user, setId, OTHER_CLIP).expect(409);
      expect(bodyOf(refused).code).toBe('SET_HAS_VIDEO');
      expect(vision.allJobs()).toHaveLength(1);
      expect(await media().findOneByOrFail({ setId })).toMatchObject({
        recordedAt: new Date(CLIP.recordedAt),
        visionJobId: vision.allJobs()[0].id,
      });
    });

    it('is taken when the first never got an upload', async () => {
      const { id: setId } = await addSet(user.id);
      vision.refuseNext(503, 'service_unavailable');
      await post(user, setId).expect(503);
      await post(user, setId, OTHER_CLIP).expect(201);
      expect(await media().findBy({ setId })).toMatchObject([
        { recordedAt: new Date(OTHER_CLIP.recordedAt) },
      ]);
    });

    it('wins when it comes while the first is still being created', async () => {
      const { id: setId } = await addSet(user.id);
      let second: MediaBody | undefined;
      vision.duringNext(async () => {
        second = bodyOf(await post(user, setId, OTHER_CLIP).expect(201));
      });
      const first = await post(user, setId).expect(409);
      expect(bodyOf(first).code).toBe('SET_HAS_VIDEO');
      expect(await media().findBy({ setId })).toMatchObject([
        { id: second!.id, recordedAt: new Date(OTHER_CLIP.recordedAt) },
      ]);
    });
  });

  describe('when Vision fails', () => {
    it.each([
      [401, 'unauthorized', 503],
      [429, 'rate_limited', 503],
      [500, 'internal_error', 503],
      [413, 'video_too_large', 413],
    ])('turns its %i %s into %i', async (status, code, expected) => {
      const logged: unknown[] = [];
      jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation((...args: unknown[]) => void logged.push(args));
      const { id: setId } = await addSet(user.id);
      vision.refuseNext(status, code);

      const response = await post(user, setId).expect(expected);

      const { subjectId } = vision.created[0];
      const seen = JSON.stringify([logged, response.body]);
      expect(JSON.stringify(logged)).toContain(code);
      expect(seen).not.toContain(vision.apiKey);
      expect(seen).not.toContain(subjectId);
      // The same request works once Vision does
      await post(user, setId).expect(201);
    });

    it('hands out no upload for a set deleted meanwhile', async () => {
      const { id: setId, workoutId } = await addSet(user.id);
      vision.duringNext(async () => {
        await dataSource.getRepository(Workout).delete({ id: workoutId });
      });
      const response = await post(user, setId).expect(404);
      expect(response.body).not.toHaveProperty('upload');
      expect(await media().countBy({ setId })).toBe(0);
    });
  });
});

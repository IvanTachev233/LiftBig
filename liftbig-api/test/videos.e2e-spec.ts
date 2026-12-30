import { INestApplication, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { User } from '../src/auth/user.entity';
import { FeatureFlag } from '../src/feature-flags/feature-flag.entity';
import {
  ProgramEnrollment,
  ProgramEnrollmentStatus,
} from '../src/programs/entities/program-enrollment.entity';
import { ProgramTemplate } from '../src/programs/entities/program-template.entity';
import { VideoDeletion } from '../src/videos/video-deletion.entity';
import { VideoDeletionService } from '../src/videos/video-deletion.service';
import { Video } from '../src/videos/video.entity';
import { Exercise } from '../src/workouts/entities/exercise.entity';
import { WorkoutExercise } from '../src/workouts/entities/workout-exercise.entity';
import { WorkoutSet } from '../src/workouts/entities/workout-set.entity';
import { Workout } from '../src/workouts/entities/workout.entity';
import {
  createE2eApp,
  E2eUser,
  registerAndLogin,
  videoStorage,
} from './e2e-app';
import { FakeVideoStorage } from './fake-video-storage';

interface VideoBody {
  id: string;
  setId: string | null;
  exerciseName: string | null;
  weight: number | null;
  reps: number | null;
  recordedAt: string;
  durationMs: number;
  sizeBytes: number;
  status: string;
  uploadedAt: string | null;
  upload: { url: string; expiresAt: string } | null;
  code?: string;
  videoId?: string;
}

const SIZE = 18874368;
const CLIP = {
  exerciseName: 'Back Squat',
  weight: 102.5,
  reps: 5,
  recordedAt: '2026-12-29T10:14:03.250Z',
  durationMs: 9400,
  contentType: 'video/mp4',
  sizeBytes: SIZE,
};
const DAY = 24 * 3600_000;

// VB2: a user's set videos in LiftBig's own bucket (ADR 0040)
describe('Set videos (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let storage: FakeVideoStorage;
  let squat: Exercise;
  let user: E2eUser;

  const videos = () => dataSource.getRepository(Video);
  const deletions = () => dataSource.getRepository(VideoDeletion);
  const bodyOf = (response: { body: unknown }) => response.body as VideoBody;

  const send = (
    who: E2eUser,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${who.token}`)
      .send(body);

  const start = (who: E2eUser, clip: object) =>
    send(who, 'post', '/videos', { ...CLIP, ...clip });
  const confirm = (who: E2eUser, id: string) =>
    send(who, 'post', `/videos/${id}/confirm`);
  const playback = (who: E2eUser, id: string) =>
    send(who, 'get', `/videos/${id}/playback`);
  const remove = (who: E2eUser, id: string) =>
    send(who, 'delete', `/videos/${id}`);
  const list = async (who: E2eUser, query = '') =>
    (await send(who, 'get', `/videos${query}`).expect(200)).body as {
      videos: VideoBody[];
      nextCursor: string | null;
    };

  const setFlag = (userId: string, enabled: boolean) =>
    dataSource
      .getRepository(FeatureFlag)
      .insert({ userId, flag: 'vision', enabled, createdAt: new Date() });

  const lifter = async (role: 'CLIENT' | 'COACH' = 'CLIENT') => {
    const made = await registerAndLogin(app, role);
    await setFlag(made.id, true);
    return made;
  };

  // One card with two sets, not logged
  const addWorkout = async (userId: string, extra: Partial<Workout> = {}) => {
    const workout = await dataSource.getRepository(Workout).save({
      userId,
      name: 'Squat day',
      date: new Date('2026-12-29'),
      ...extra,
    });
    const card = await dataSource.getRepository(WorkoutExercise).save({
      workoutId: workout.id,
      exerciseId: squat.id,
      order: 1,
    });
    const [first, second] = await dataSource.getRepository(WorkoutSet).save([
      { workoutExerciseId: card.id, reps: 5, weight: 100, order: 1 },
      { workoutExerciseId: card.id, reps: 5, weight: 100, order: 2 },
    ]);
    return { id: workout.id, cardId: card.id, first, second };
  };

  // A video whose file is in the bucket and confirmed
  const uploaded = async (who: E2eUser, clip: object = {}) => {
    const id = randomUUID();
    const { upload } = bodyOf(await start(who, { id, ...clip }).expect(201));
    storage.arrive(upload!.url, SIZE);
    await confirm(who, id).expect(200);
    const { objectKey } = await videos().findOneByOrFail({ id });
    expect(storage.files.has(objectKey)).toBe(true);
    return { id, objectKey };
  };

  const expireSession = (id: string) =>
    videos().update({ id }, { sessionExpiresAt: new Date(Date.now() - 1000) });

  // What the timer does, as if this much time had passed
  const sweepIn = async (ms: number) => {
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'queueMicrotask',
        'performance',
        'hrtime',
      ],
      now: Date.now() + ms,
    });
    try {
      await app.get(VideoDeletionService).sweep();
    } finally {
      jest.useRealTimers();
    }
  };

  beforeAll(async () => {
    app = await createE2eApp();
    dataSource = app.get(DataSource);
    storage = videoStorage(app);
    squat = await dataSource
      .getRepository(Exercise)
      .findOneByOrFail({ name: 'Back Squat' });
    user = await lifter();
  });

  beforeEach(async () => {
    storage.reset();
    await deletions().clear();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => app.close());

  describe('who can use it', () => {
    const everyEndpoint = (who: E2eUser, id: string) => [
      start(who, { id }),
      confirm(who, id),
      playback(who, id),
      remove(who, id),
    ];

    it('answers 401 without a token', async () => {
      await request(app.getHttpServer()).get('/videos').expect(401);
      await request(app.getHttpServer()).post('/videos').expect(401);
    });

    it('answers 403 with the flag off, on every endpoint', async () => {
      const noRow = await registerAndLogin(app);
      const off = await registerAndLogin(app);
      await setFlag(off.id, false);
      for (const who of [noRow, off]) {
        for (const call of everyEndpoint(who, randomUUID())) {
          await call.expect(403);
        }
        await send(who, 'get', '/videos').expect(403);
      }
      expect(storage.started).toEqual([]);
    });

    it("answers 404 for another user's video on every endpoint, also to their coach", async () => {
      const owner = await lifter();
      const coach = await lifter('COACH');
      await dataSource
        .getRepository(User)
        .update(owner.id, { coachId: coach.id });
      const { id, objectKey } = await uploaded(owner);

      for (const other of [user, coach]) {
        for (const call of everyEndpoint(other, id)) await call.expect(404);
        expect((await list(other)).videos).not.toContainEqual(
          expect.objectContaining({ id }),
        );
      }
      expect(await videos().countBy({ id, userId: owner.id })).toBe(1);
      expect(storage.files.has(objectKey)).toBe(true);
    });

    it("answers 404 for another user's set, and for one that doesn't exist", async () => {
      const other = await lifter();
      const { first } = await addWorkout(other.id);
      for (const setId of [first.id, randomUUID()]) {
        const id = randomUUID();
        const refused = await start(user, { id, setId }).expect(404);
        expect(bodyOf(refused).code).toBe('SET_NOT_FOUND');
        expect(await videos().countBy({ id })).toBe(0);
      }
      expect(storage.started).toEqual([]);
    });
  });

  describe('starting an upload', () => {
    it('stores what was filmed and answers with a session', async () => {
      const { first } = await addWorkout(user.id);
      const id = randomUUID();
      const response = await start(user, { id, setId: first.id }).expect(201);

      const [url] = [...storage.sessions.keys()];
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        id,
        setId: first.id,
        exerciseName: 'Back Squat',
        weight: 102.5,
        reps: 5,
        recordedAt: CLIP.recordedAt,
        durationMs: 9400,
        sizeBytes: SIZE,
        status: 'awaiting_upload',
        uploadedAt: null,
        upload: {
          mode: 'resumable',
          method: 'PUT',
          url,
          chunkMultipleBytes: 262144,
          expiresAt: expect.any(String) as string,
        },
      });
      const left = Date.parse(bodyOf(response).upload!.expiresAt) - Date.now();
      expect(left).toBeGreaterThan(DAY - 60_000);
      expect(left).toBeLessThanOrEqual(DAY);

      const { objectKey } = await videos().findOneByOrFail({ id });
      expect(storage.started).toEqual([
        { key: objectKey, contentType: 'video/mp4', sizeBytes: SIZE },
      ]);
      // The key says nothing about whose video it is
      for (const own of [user.id, id, first.id]) {
        expect(objectKey).not.toContain(own);
      }
    });

    it('takes a video without a set, and one filmed before the app kept the exercise', async () => {
      const response = await start(user, {
        id: randomUUID(),
        exerciseName: undefined,
        weight: undefined,
        reps: undefined,
      }).expect(201);
      expect(response.body).toMatchObject({
        setId: null,
        exerciseName: null,
        weight: null,
        reps: null,
      });
    });

    it("takes a video of a set that isn't logged yet", async () => {
      const { first } = await addWorkout(user.id);
      expect(first.made).toBeNull();
      await start(user, { id: randomUUID(), setId: first.id }).expect(201);
    });

    it.each([
      ['no id', { id: undefined }],
      ['a broken id', { id: 'video-1' }],
      ['a broken set id', { setId: 'set-1' }],
      ['no length', { durationMs: 0 }],
      ['more than 60 seconds', { durationMs: 60001 }],
      ['a broken length', { durationMs: 9400.5 }],
      ['an empty file', { sizeBytes: 0 }],
      ['more than 200 MiB', { sizeBytes: 209715201 }],
      ['another file type', { contentType: 'video/webm' }],
      ['no recording time', { recordedAt: undefined }],
      ['a week date', { recordedAt: '2026-W53-1' }],
      ['a time without a zone', { recordedAt: '2026-12-28T10:14:03' }],
      ['a negative weight', { weight: -1 }],
      ['half a rep', { reps: 1.5 }],
      ['a very long exercise name', { exerciseName: 'x'.repeat(201) }],
    ])('answers 400 to %s', async (_, wrong) => {
      await start(user, { id: randomUUID(), ...wrong }).expect(400);
      expect(storage.started).toEqual([]);
    });

    it('takes exactly 60 seconds and 200 MiB', async () => {
      await start(user, {
        id: randomUUID(),
        durationMs: 60000,
        sizeBytes: 209715200,
      }).expect(201);
    });
  });

  describe('asking again for the same video', () => {
    it('gives the same session', async () => {
      const id = randomUUID();
      const first = await start(user, { id }).expect(201);
      const second = await start(user, { id }).expect(201);
      expect(second.body).toEqual(first.body);
      expect(storage.started).toHaveLength(1);
    });

    it('gives one session to two requests at once', async () => {
      const { first: set } = await addWorkout(user.id);
      const clip = { id: randomUUID(), setId: set.id };
      const [first, second] = await Promise.all([
        start(user, clip),
        start(user, clip),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body).toEqual(first.body);
    });

    it('answers 200 without a session once the file has arrived, confirmed or not', async () => {
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      storage.arrive(upload!.url, SIZE);
      for (let i = 0; i < 2; i++) {
        const again = bodyOf(await start(user, { id }).expect(200));
        expect(again).toMatchObject({ id, status: 'uploaded', upload: null });
      }
      expect(storage.started).toHaveLength(1);
    });

    it('gives a new session after the expiry, for the same file', async () => {
      const id = randomUUID();
      const first = bodyOf(await start(user, { id }).expect(201));
      await expireSession(id);
      const second = bodyOf(await start(user, { id }).expect(201));

      expect(second.upload!.url).not.toBe(first.upload!.url);
      expect(Date.parse(second.upload!.expiresAt)).toBeGreaterThan(Date.now());
      expect(storage.started[1]).toEqual(storage.started[0]);
      expect((await start(user, { id }).expect(201)).body).toEqual(second);
    });

    it('gives a new session when storage has dropped the current one', async () => {
      const id = randomUUID();
      const first = bodyOf(await start(user, { id }).expect(201));
      const second = bodyOf(
        await start(user, { id, sessionGone: true }).expect(201),
      );
      expect(second.upload!.url).not.toBe(first.upload!.url);
    });

    it('counts a file that arrives late through a replaced session', async () => {
      const id = randomUUID();
      const first = bodyOf(await start(user, { id }).expect(201));
      await expireSession(id);
      await start(user, { id }).expect(201);
      storage.arrive(first.upload!.url, SIZE);

      await confirm(user, id).expect(200);
      await start(user, { id }).expect(200);
      await playback(user, id).expect(200);
      await sweepIn(100 * DAY);
      await playback(user, id).expect(200);
    });

    it('goes on after its set is gone', async () => {
      const { id: workoutId, first } = await addWorkout(user.id);
      const clip = { id: randomUUID(), setId: first.id };
      const { upload } = bodyOf(await start(user, clip).expect(201));
      await dataSource.getRepository(Workout).delete({ id: workoutId });

      const again = bodyOf(await start(user, clip).expect(201));
      expect(again).toMatchObject({ setId: null, upload });
    });

    it('refuses the id for another file', async () => {
      const id = randomUUID();
      await start(user, { id }).expect(201);
      for (const other of [
        { sizeBytes: SIZE + 1 },
        { durationMs: 1000 },
        { contentType: 'video/quicktime' },
        { recordedAt: '2026-12-29T11:00:00Z' },
      ]) {
        const refused = await start(user, { id, ...other }).expect(409);
        expect(bodyOf(refused).code).toBe('VIDEO_DIFFERS');
      }
    });
  });

  it('refuses a second video on a set and names the first', async () => {
    const { first } = await addWorkout(user.id);
    const id = randomUUID();
    await start(user, { id, setId: first.id }).expect(201);
    const second = { id: randomUUID(), setId: first.id };
    const refused = await start(user, second).expect(409);
    expect(refused.body).toMatchObject({ code: 'SET_HAS_VIDEO', videoId: id });

    await remove(user, id).expect(204);
    await start(user, second).expect(201);
  });

  describe('confirming', () => {
    it('counts the video only once the whole file is there', async () => {
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      const early = await confirm(user, id).expect(409);
      expect(bodyOf(early).code).toBe('VIDEO_NOT_ARRIVED');

      storage.arrive(upload!.url, SIZE);
      const done = bodyOf(await confirm(user, id).expect(200));
      expect(done).toMatchObject({ id, status: 'uploaded' });
      expect(done).not.toHaveProperty('upload');
      expect(await confirm(user, id).expect(200)).toMatchObject({ body: done });
      expect(await videos().findOneByOrFail({ id })).toMatchObject({
        sessionUrl: null,
        sessionExpiresAt: null,
      });
    });

    it('refuses a file of another size', async () => {
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      storage.arrive(upload!.url, SIZE - 1);
      for (const call of [
        confirm(user, id),
        start(user, { id }),
        playback(user, id),
      ]) {
        expect(bodyOf(await call.expect(409)).code).toBe('VIDEO_WRONG_SIZE');
      }
      expect((await videos().findOneByOrFail({ id })).uploadedAt).toBeNull();
    });
  });

  describe('playing', () => {
    it('gives a new 15-minute link each time and stores none', async () => {
      const { id } = await uploaded(user);
      const first = await playback(user, id).expect(200);
      const second = await playback(user, id).expect(200);
      const { url, expiresAt } = first.body as Record<string, string>;
      expect(first.headers['cache-control']).toBe('no-store');
      expect((second.body as { url: string }).url).not.toBe(url);
      const left = Date.parse(expiresAt) - Date.now();
      expect(left).toBeGreaterThan(14 * 60_000);
      expect(left).toBeLessThanOrEqual(15 * 60_000);
      expect(JSON.stringify(await videos().findOneBy({ id }))).not.toContain(
        'signature',
      );
    });

    it("answers 409 for a video that hasn't arrived", async () => {
      const id = randomUUID();
      await start(user, { id }).expect(201);
      const refused = await playback(user, id).expect(409);
      expect(bodyOf(refused).code).toBe('VIDEO_NOT_ARRIVED');
    });
  });

  describe('listing', () => {
    it('gives own uploaded videos, newest first, page by page', async () => {
      const who = await lifter();
      await uploaded(user);
      const at = (hour: number) => ({
        recordedAt: `2026-12-2${hour}T10:00:00.000Z`,
      });
      const ids: string[] = [];
      // Two filmed at the same moment, and uploaded in another order
      for (const day of [3, 1, 5, 3, 2]) {
        ids.push((await uploaded(who, at(day))).id);
      }
      await start(who, { id: randomUUID(), ...at(6) }).expect(201);
      const [a3, d1, d5, b3, d2] = ids;
      const same = [a3, b3].sort().reverse();

      const seen: string[] = [];
      let query = '?limit=2';
      const sizes: number[] = [];
      for (;;) {
        const page = await list(who, query);
        seen.push(...page.videos.map((video) => video.id));
        sizes.push(page.videos.length);
        if (!page.nextCursor) break;
        query = `?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`;
      }
      expect(sizes).toEqual([2, 2, 1]);
      expect(seen).toEqual([d5, ...same, d2, d1]);
    });

    it('shows a video without its session', async () => {
      const who = await lifter();
      const { first } = await addWorkout(who.id);
      const { id } = await uploaded(who, { setId: first.id });
      const page = await list(who);
      expect(page).toEqual({
        videos: [
          {
            id,
            setId: first.id,
            exerciseName: 'Back Squat',
            weight: 102.5,
            reps: 5,
            recordedAt: CLIP.recordedAt,
            durationMs: 9400,
            sizeBytes: SIZE,
            status: 'uploaded',
            uploadedAt: expect.any(String) as string,
          },
        ],
        nextCursor: null,
      });
    });

    it('finds a file that arrived without being confirmed', async () => {
      const who = await lifter();
      const id = randomUUID();
      const { upload } = bodyOf(await start(who, { id }).expect(201));
      expect((await list(who)).videos).toEqual([]);
      storage.arrive(upload!.url, SIZE);

      storage.fail('sizeOf');
      expect((await list(who)).videos).toEqual([]);
      storage.work();
      expect((await list(who)).videos).toMatchObject([{ id }]);
    });

    it('answers 400 to a broken page size or cursor', async () => {
      for (const query of [
        'limit=0',
        'limit=101',
        'limit=x',
        'cursor=x',
        `cursor=${Buffer.from('2026-13-41T00:00:00Z_x').toString('base64url')}`,
      ]) {
        await send(user, 'get', `/videos?${query}`).expect(400);
      }
    });
  });

  describe('deleting a video', () => {
    it('removes it and its file', async () => {
      const { id, objectKey } = await uploaded(user);
      await remove(user, id).expect(204);
      expect(storage.files.has(objectKey)).toBe(false);
      expect(await videos().countBy({ id })).toBe(0);
      await playback(user, id).expect(404);
      await remove(user, id).expect(404);
    });

    it('is repeated until it succeeds', async () => {
      const { id, objectKey } = await uploaded(user);
      storage.fail('delete');
      await remove(user, id).expect(204);
      await playback(user, id).expect(404);
      await sweepIn(DAY);
      await sweepIn(60 * DAY);
      expect(storage.files.has(objectKey)).toBe(true);
      expect(await deletions().countBy({ objectKey })).toBe(1);

      storage.work();
      await sweepIn(61 * DAY);
      expect(storage.files.has(objectKey)).toBe(false);
      expect(await deletions().countBy({ objectKey })).toBe(0);
    });

    it('ends the upload, so the phone can send no more', async () => {
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      await remove(user, id).expect(204);
      expect(storage.sessions.has(upload!.url)).toBe(false);
    });

    it('removes a file that arrives after it, and says so to the phone', async () => {
      storage.fail('endSession');
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      const { objectKey } = await videos().findOneByOrFail({ id });
      await remove(user, id).expect(204);
      storage.arrive(upload!.url, SIZE);

      const refused = await start(user, { id }).expect(410);
      expect(bodyOf(refused).code).toBe('VIDEO_DELETED');
      await confirm(user, id).expect(404);
      await sweepIn(2 * DAY);
      expect(storage.files.has(objectKey)).toBe(false);
    });

    it('hands out no session for a video deleted meanwhile', async () => {
      const id = randomUUID();
      storage.duringNextStart(async () => {
        await remove(user, id).expect(204);
      });
      const refused = await start(user, { id }).expect(410);
      expect(refused.body).not.toHaveProperty('upload');
      expect(await videos().countBy({ id })).toBe(0);
    });

    it('works without a bucket, and the file goes once there is one', async () => {
      const { id, objectKey } = await uploaded(user);
      storage.configured = false;
      await remove(user, id).expect(204);
      await sweepIn(DAY);
      expect(storage.files.has(objectKey)).toBe(true);
      storage.configured = true;
      await sweepIn(DAY);
      expect(storage.files.has(objectKey)).toBe(false);
    });
  });

  describe('when the user deletes more than the video', () => {
    it("deletes a removed set's video, not a kept set's", async () => {
      const workout = await addWorkout(user.id);
      const kept = await uploaded(user, { setId: workout.first.id });
      const gone = await uploaded(user, { setId: workout.second.id });
      await send(user, 'patch', `/workouts/${workout.id}`, {
        exercises: [
          {
            id: workout.cardId,
            exerciseId: squat.id,
            order: 1,
            sets: [{ id: workout.first.id, reps: 3, weight: 110 }],
          },
        ],
      }).expect(200);

      expect(await videos().findOneByOrFail({ id: kept.id })).toMatchObject({
        setId: workout.first.id,
        // As filmed, whatever the set says now
        weight: 102.5,
        reps: 5,
      });
      expect(storage.files.has(kept.objectKey)).toBe(true);
      expect(await videos().countBy({ id: gone.id })).toBe(0);
      expect(storage.files.has(gone.objectKey)).toBe(false);
    });

    it("deletes the video of a set the user added to a coach's plan and removes", async () => {
      const coach = await lifter('COACH');
      const workout = await addWorkout(user.id, { assignedById: coach.id });
      const answer = await send(
        user,
        'post',
        `/workouts/${workout.id}/cards/${workout.cardId}/sets`,
        { reps: 5, weight: 100 },
      ).expect(201);
      const added = (answer.body as { id: string }).id;
      const kept = await uploaded(user, { setId: workout.first.id });
      const gone = await uploaded(user, { setId: added });

      const sets = `/workouts/${workout.id}/sets`;
      await send(user, 'delete', `${sets}/${workout.first.id}`).expect(403);
      await send(user, 'delete', `${sets}/${added}`).expect(200);

      expect(await videos().countBy({ id: kept.id })).toBe(1);
      expect(storage.files.has(kept.objectKey)).toBe(true);
      expect(await videos().countBy({ id: gone.id })).toBe(0);
      expect(storage.files.has(gone.objectKey)).toBe(false);
    });

    it("deletes a removed card's videos", async () => {
      const workout = await addWorkout(user.id);
      const { id, objectKey } = await uploaded(user, {
        setId: workout.first.id,
      });
      await send(user, 'patch', `/workouts/${workout.id}`, {
        exercises: [],
      }).expect(200);
      expect(await videos().countBy({ id })).toBe(0);
      expect(storage.files.has(objectKey)).toBe(false);
    });

    it('keeps the video when the change is refused', async () => {
      const workout = await addWorkout(user.id);
      const { id, objectKey } = await uploaded(user, {
        setId: workout.first.id,
      });
      await send(user, 'patch', `/workouts/${workout.id}`, {
        exercises: [{ exerciseId: randomUUID(), order: 1, sets: [] }],
      }).expect(400);
      expect(await videos().countBy({ id, setId: workout.first.id })).toBe(1);
      expect(storage.files.has(objectKey)).toBe(true);
    });

    it("deletes a workout's videos, also when storage is down at first", async () => {
      const workout = await addWorkout(user.id);
      const first = await uploaded(user, { setId: workout.first.id });
      const second = await uploaded(user, { setId: workout.second.id });
      storage.fail('delete');
      await send(user, 'delete', `/workouts/${workout.id}`).expect(200);
      expect(await videos().countBy({ id: first.id })).toBe(0);
      expect(await videos().countBy({ id: second.id })).toBe(0);
      expect(storage.files.size).toBe(2);
      storage.work();
      await sweepIn(DAY);
      expect(storage.files.size).toBe(0);
    });

    // A coach's user row stays, anonymised
    it.each(['CLIENT', 'COACH'] as const)(
      "deletes a %s's videos with the account, with and without a set, nobody else's",
      async (role) => {
        const who = await lifter(role);
        const { first } = await addWorkout(who.id);
        await uploaded(who, { setId: first.id });
        await uploaded(who);
        const pending = randomUUID();
        await start(who, { id: pending }).expect(201);
        const theirs = await uploaded(user);

        await send(who, 'delete', '/users/me', {
          password: who.password,
        }).expect(204);

        expect(await videos().countBy({ userId: who.id })).toBe(0);
        expect([...storage.files.keys()]).toEqual([theirs.objectKey]);
        expect(await deletions().count()).toBe(3);
        expect(JSON.stringify(await deletions().find())).not.toContain(who.id);
      },
    );

    it('ends the uploads of a deleted workout and a deleted account', async () => {
      const own = await lifter();
      const { id: workoutId, first } = await addWorkout(own.id);
      const urls: string[] = [];
      for (const setId of [first.id, null]) {
        const { upload } = bodyOf(
          await start(own, { id: randomUUID(), setId }).expect(201),
        );
        urls.push(upload!.url);
      }
      await send(own, 'delete', `/workouts/${workoutId}`).expect(200);
      expect(urls.map((url) => storage.sessions.has(url))).toEqual([
        false,
        true,
      ]);
      await send(own, 'delete', '/users/me', {
        password: own.password,
      }).expect(204);
      expect(storage.sessions.has(urls[1])).toBe(false);
    });

    it('deletes the account while storage is down, and the files later', async () => {
      const who = await lifter();
      await uploaded(who);
      storage.fail('delete');
      await send(who, 'delete', '/users/me', {
        password: who.password,
      }).expect(204);
      expect(storage.files.size).toBe(1);
      storage.work();
      await sweepIn(DAY);
      expect(storage.files.size).toBe(0);
    });
  });

  describe('when a set goes without the user deleting it', () => {
    const expectKeptWithoutSet = async (
      who: E2eUser,
      { id, objectKey }: { id: string; objectKey: string },
    ) => {
      await sweepIn(100 * DAY);
      expect(storage.files.has(objectKey)).toBe(true);
      await playback(who, id).expect(200);
      expect((await list(who)).videos).toContainEqual(
        expect.objectContaining({
          id,
          setId: null,
          exerciseName: 'Back Squat',
          weight: 102.5,
          reps: 5,
        }),
      );
    };

    const enroll = async (userId: string) => {
      const [program] = await dataSource
        .getRepository(ProgramTemplate)
        .find({ take: 1 });
      return dataSource.getRepository(ProgramEnrollment).save({
        userId,
        programId: program.id,
        programVersion: program.version,
        startDate: '2026-12-29',
        status: ProgramEnrollmentStatus.ACTIVE,
        maxesSnapshot: {},
      });
    };

    it('keeps the video of an abandoned program', async () => {
      const who = await lifter();
      const enrollment = await enroll(who.id);
      const { first } = await addWorkout(who.id, {
        programEnrollmentId: enrollment.id,
      });
      const video = await uploaded(who, { setId: first.id });
      await send(
        who,
        'post',
        `/program-enrollments/${enrollment.id}/abandon`,
      ).expect((res) => {
        if (res.status >= 300) throw new Error(`abandon: ${res.status}`);
      });
      const sets = dataSource.getRepository(WorkoutSet);
      expect(await sets.countBy({ id: first.id })).toBe(0);
      await expectKeptWithoutSet(who, video);
    });

    const assigned = async () => {
      const coach = await lifter('COACH');
      const who = await lifter();
      await dataSource
        .getRepository(User)
        .update(who.id, { coachId: coach.id });
      const workout = await addWorkout(who.id, { assignedById: coach.id });
      const video = await uploaded(who, { setId: workout.first.id });
      return { coach, who, workout, video };
    };

    it('keeps the video when the coach deletes the workout', async () => {
      const { coach, who, workout, video } = await assigned();
      await send(coach, 'delete', `/coach/workouts/${workout.id}`).expect(200);
      await expectKeptWithoutSet(who, video);
    });

    it('keeps the video when the coach takes the set out of the plan', async () => {
      const { coach, who, workout, video } = await assigned();
      await send(coach, 'put', `/coach/workouts/${workout.id}`, {
        exercises: [
          {
            id: workout.cardId,
            exerciseId: squat.id,
            order: 1,
            sets: [{ id: workout.second.id, reps: 5, weight: 100 }],
          },
        ],
      }).expect(200);
      await expectKeptWithoutSet(who, video);
    });
  });

  describe('when storage is not there', () => {
    it('refuses uploads clearly without a bucket and stores nothing', async () => {
      storage.configured = false;
      const id = randomUUID();
      const refused = await start(user, { id }).expect(503);
      expect(bodyOf(refused).code).toBe('VIDEO_STORAGE_OFF');
      expect(await videos().countBy({ id })).toBe(0);
      await send(user, 'get', '/videos').expect(200);
      await send(user, 'get', '/users/me').expect(200);
    });

    it('answers 503 while it fails, and the same request works later', async () => {
      const id = randomUUID();
      storage.fail('startSession');
      const refused = await start(user, { id }).expect(503);
      expect(bodyOf(refused).code).toBe('VIDEO_STORAGE_UNAVAILABLE');
      storage.work();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      storage.arrive(upload!.url, SIZE);

      storage.fail('sizeOf');
      await confirm(user, id).expect(503);
      storage.work();
      await confirm(user, id).expect(200);
      storage.fail('playbackUrl');
      await playback(user, id).expect(503);
    });

    it('never logs a link', async () => {
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error', 'debug'] as const) {
        jest
          .spyOn(Logger.prototype, level)
          .mockImplementation((...args: unknown[]) => void logged.push(args));
      }
      const id = randomUUID();
      const { upload } = bodyOf(await start(user, { id }).expect(201));
      storage.fail('sizeOf', 'startSession', 'delete', 'playbackUrl');
      await start(user, { id }).expect(503);
      await confirm(user, id).expect(503);
      storage.work();
      storage.arrive(upload!.url, SIZE);
      await confirm(user, id).expect(200);
      const { url } = (await playback(user, id).expect(200)).body as {
        url: string;
      };
      storage.fail('playbackUrl', 'delete');
      await playback(user, id).expect(503);
      await remove(user, id).expect(204);
      const unfinished = randomUUID();
      await start(user, { id: unfinished }).expect(201);
      storage.fail('endSession');
      await remove(user, unfinished).expect(204);

      const seen = JSON.stringify(logged);
      expect(seen).toContain('sizeOf');
      expect(seen).toContain('delete');
      expect(seen).toContain('endSession');
      for (const link of [upload!.url, url, 'upload_id', 'signature']) {
        expect(seen).not.toContain(link);
      }
    });
  });

  it('no longer uploads through POST /sets/:id/media', async () => {
    const { first } = await addWorkout(user.id);
    await send(user, 'post', `/sets/${first.id}/media`, CLIP).expect(404);
  });
});

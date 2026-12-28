import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { User } from '../src/auth/user.entity';
import { SetMedia } from '../src/set-media/set-media.entity';
import { VisionSubject } from '../src/set-media/vision-subject.entity';
import { Exercise } from '../src/workouts/entities/exercise.entity';
import { WorkoutExercise } from '../src/workouts/entities/workout-exercise.entity';
import { WorkoutSet } from '../src/workouts/entities/workout-set.entity';
import { Workout } from '../src/workouts/entities/workout.entity';
import { createE2eApp, E2eUser, registerAndLogin } from './e2e-app';

const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

// LB-R01: the video of a set and the id Vision knows a user by. See
// notes/spec.md § Tier 3 Vision pilot. The rows are written directly: the
// endpoint that creates them is L1a.
describe('Set media (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let squat: Exercise;

  const media = () => dataSource.getRepository(SetMedia);
  const subjects = () => dataSource.getRepository(VisionSubject);

  // A self-made workout with one card and two sets
  const addWorkout = async (user: E2eUser) => {
    const workout = await dataSource.getRepository(Workout).save({
      userId: user.id,
      name: 'Squat day',
      date: new Date('2026-12-28'),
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
    return { workout, card, first, second };
  };

  const addVideo = async (setId: string, extra: Partial<SetMedia> = {}) => {
    const { identifiers } = await media().insert({
      setId,
      durationMs: 9400,
      recordedAt: new Date('2026-12-28T10:14:03.250Z'),
      createdAt: new Date(),
      ...extra,
    });
    return identifiers[0].id as string;
  };

  const addSubject = async (userId: string) => {
    await subjects().insert({ userId, createdAt: new Date() });
    return (await subjects().findOneByOrFail({ userId })).subjectId;
  };

  const as = (user: E2eUser) => ({ Authorization: `Bearer ${user.token}` });

  const deleteAccount = (user: E2eUser) =>
    request(app.getHttpServer())
      .delete('/users/me')
      .set(as(user))
      .send({ password: user.password })
      .expect(204);

  beforeAll(async () => {
    app = await createE2eApp();
    dataSource = app.get(DataSource);
    squat = await dataSource
      .getRepository(Exercise)
      .save({ name: 'Set media squat', createdById: null });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('a video on a set', () => {
    it('starts without a job and keeps what the phone recorded', async () => {
      const { first } = await addWorkout(await registerAndLogin(app));
      const id = await addVideo(first.id, { sourceDevice: 'Pixel 9 Pro' });

      expect(await media().findOneByOrFail({ id })).toMatchObject({
        setId: first.id,
        durationMs: 9400,
        recordedAt: new Date('2026-12-28T10:14:03.250Z'),
        sourceDevice: 'Pixel 9 Pro',
        visionJobId: null,
        visionJobStatus: null,
        resultSummary: null,
      });
    });

    it('keeps the job, its status and a summary of the result', async () => {
      const { first } = await addWorkout(await registerAndLogin(app));
      const id = await addVideo(first.id);
      const result = {
        visionJobId: 'job_01JC8YX4D2F7H1K9M3P5Q8S0TV',
        visionJobStatus: 'completed' as const,
        resultSummary: {
          repCount: 5,
          unanalysable: { velocity: 'plates_not_found' },
          failure: null,
        },
      };
      await media().update({ id }, result);

      expect(await media().findOneByOrFail({ id })).toMatchObject(result);
    });

    it('refuses a second video on the same set and keeps the first', async () => {
      const { first, second } = await addWorkout(await registerAndLogin(app));
      const id = await addVideo(first.id);

      await expect(addVideo(first.id)).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
      await expect(
        media().save({
          setId: first.id,
          durationMs: 1000,
          recordedAt: new Date(),
          createdAt: new Date(),
        }),
      ).rejects.toMatchObject({ code: UNIQUE_VIOLATION });

      expect(await media().findBy({ setId: first.id })).toMatchObject([
        { id, durationMs: 9400 },
      ]);
      // The other set of the card can still have its own
      await addVideo(second.id);
    });

    it('refuses one Vision job on two sets', async () => {
      const { first, second } = await addWorkout(await registerAndLogin(app));
      const visionJobId = 'job_01JC8ZB3N4M5K6J7H8G9F0E1DC';
      await addVideo(first.id, { visionJobId });

      await expect(addVideo(second.id, { visionJobId })).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('refuses a video without a length', async () => {
      const { first } = await addWorkout(await registerAndLogin(app));
      await expect(addVideo(first.id, { durationMs: 0 })).rejects.toMatchObject(
        { code: CHECK_VIOLATION },
      );
    });
  });

  describe('deleting', () => {
    it("removes a deleted set's video and keeps the one of an edited set", async () => {
      const user = await registerAndLogin(app);
      const { workout, card, first, second } = await addWorkout(user);
      const kept = await addVideo(first.id);
      await addVideo(second.id);

      await request(app.getHttpServer())
        .patch(`/workouts/${workout.id}`)
        .set(as(user))
        .send({
          exercises: [
            {
              id: card.id,
              exerciseId: squat.id,
              order: 1,
              sets: [{ id: first.id, reps: 3, weight: 110 }],
            },
          ],
        })
        .expect(200);

      expect(await media().findBy({ setId: first.id })).toMatchObject([
        { id: kept },
      ]);
      expect(await media().countBy({ setId: second.id })).toBe(0);
    });

    it('removes the videos of a deleted workout', async () => {
      const user = await registerAndLogin(app);
      const { workout, first, second } = await addWorkout(user);
      await addVideo(first.id);
      await addVideo(second.id);

      await request(app.getHttpServer())
        .delete(`/workouts/${workout.id}`)
        .set(as(user))
        .expect(200);

      expect(await media().countBy({ setId: first.id })).toBe(0);
      expect(await media().countBy({ setId: second.id })).toBe(0);
    });

    // A coach's user row stays, anonymised, so no cascade removes the subject
    it.each(['CLIENT', 'COACH'] as const)(
      "removes a %s's videos and subject id with the account, nobody else's",
      async (role) => {
        const user = await registerAndLogin(app, role);
        const other = await registerAndLogin(app);
        const own = await addWorkout(user);
        const theirs = await addWorkout(other);
        await addVideo(own.first.id);
        await addVideo(theirs.first.id);
        const subjectId = await addSubject(user.id);
        await addSubject(other.id);

        await deleteAccount(user);

        expect(await media().countBy({ setId: own.first.id })).toBe(0);
        expect(await subjects().countBy({ subjectId })).toBe(0);
        expect(await media().countBy({ setId: theirs.first.id })).toBe(1);
        expect(await subjects().countBy({ userId: other.id })).toBe(1);
      },
    );
  });

  describe('the subject id', () => {
    it('is not derived from the user id or email', async () => {
      const user = await registerAndLogin(app);
      const before = await addSubject(user.id);

      // The same id and email get another value, so neither determines it
      await subjects().delete({ userId: user.id });
      const after = await addSubject(user.id);
      expect(after).not.toBe(before);

      expect(
        await dataSource
          .getRepository(User)
          .countBy({ id: user.id, email: user.email }),
      ).toBe(1);
      for (const subjectId of [before, after]) {
        expect(subjectId).not.toBe(user.id);
        // A random (version 4) UUID, which Vision's contract accepts
        expect(subjectId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
      }
    });

    it('is one per user', async () => {
      const user = await registerAndLogin(app);
      await addSubject(user.id);
      await expect(addSubject(user.id)).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });
  });
});

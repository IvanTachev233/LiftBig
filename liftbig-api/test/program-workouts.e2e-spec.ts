import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, todayUtc } from '../src/common/calendar-date';
import { ProgramEnrollment } from '../src/programs/entities/program-enrollment.entity';
import { SYSTEM_ACTOR } from '../src/programs/program-actor';
import { ProgramService } from '../src/programs/program.service';
import { Workout } from '../src/workouts/entities/workout.entity';
import { createE2eApp, E2eUser, registerAndLogin } from './e2e-app';
import { createSportWithExercises } from './e2e-fixtures';

interface WorkoutView {
  id: string;
  name: string;
  date: string;
  status: string;
  source: string;
  program: {
    enrollmentId: string;
    name: string;
    week: number | null;
    day: number | null;
  } | null;
  exercises: {
    id: string;
    exerciseId: string;
    sets: { id: string; order: number; addedByUser: boolean }[];
  }[];
}

interface EnrollmentView {
  id: string;
  workouts: WorkoutView[];
}

describe('Program workouts in the workout API (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let programId: string;
  let squatId: string;
  let client: E2eUser;
  let enrollment: EnrollmentView;

  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${client.token}`);

  beforeAll(async () => {
    app = await createE2eApp();
    dataSource = app.get(DataSource);
    const { sport, exercises } = await createSportWithExercises(
      dataSource,
      ['Squat'],
      1,
    );
    squatId = exercises.Squat.id;
    const programs = app.get(ProgramService);
    const draft = await programs.createDraft(SYSTEM_ACTOR, {
      sportId: sport.id,
      name: 'Two Sessions',
      durationWeeks: 1,
      sessionsPerWeek: 2,
      sessions: [0, 3].map((dayOffset, i) => ({
        week: 1,
        sessionIndex: i + 1,
        dayOffset,
        title: `Day ${i + 1}`,
        exercises: [
          {
            exerciseId: squatId,
            sets: 2,
            reps: 5,
            percentOf1RM: 70,
            referenceExerciseId: squatId,
          },
        ],
      })),
    });
    programId = (await programs.publish(SYSTEM_ACTOR, draft.id)).id;
  });

  beforeEach(async () => {
    client = await registerAndLogin(app);
    enrollment = (
      await call('post', '/program-enrollments')
        .send({
          programId,
          startDate: addDays(todayUtc(), 1),
          maxes: [{ exerciseId: squatId, weightKg: 100 }],
        })
        .expect(201)
    ).body as EnrollmentView;
  });

  afterAll(async () => {
    await app.close();
  });

  it('locks the plan of a program workout but lets the user log it', async () => {
    const workout = enrollment.workouts[0];
    const card = workout.exercises[0];
    const path = `/workouts/${workout.id}`;

    await call('patch', path).send({ name: 'Renamed' }).expect(403);
    await call('patch', path).send({ date: '2030-01-01' }).expect(403);
    await call('patch', path)
      .send({
        exercises: [
          { exerciseId: squatId, order: 1, sets: [{ reps: 1, weight: 1 }] },
        ],
      })
      .expect(403);
    await call('delete', path).expect(403);

    await call('patch', `${path}/sets/${card.sets[0].id}`)
      .send({ made: true, actualReps: 5 })
      .expect(200);
    await call('post', `${path}/cards/${card.id}/sets`)
      .send({ reps: 3, weight: 60 })
      .expect(201);
    await call('patch', path).send({ status: 'IN_PROGRESS' }).expect(200);

    const after = (await call('get', path).expect(200)).body as WorkoutView;
    expect(after.exercises[0].sets).toHaveLength(3);
    expect(after.status).toBe('IN_PROGRESS');
  });

  it('lets the user delete a set they added to it, not a planned one', async () => {
    const [card] = enrollment.workouts[0].exercises;
    const path = `/workouts/${enrollment.workouts[0].id}`;
    const setsNow = async () =>
      (
        (await call('get', path).expect(200)).body as WorkoutView
      ).exercises[0].sets.map((set) => [set.order, set.addedByUser]);
    const added: string[] = [];
    for (const reps of [3, 2]) {
      const answer = await call('post', `${path}/cards/${card.id}/sets`)
        .send({ reps, weight: 60 })
        .expect(201);
      added.push((answer.body as { id: string }).id);
    }
    expect(await setsNow()).toEqual([
      [1, false],
      [2, false],
      [3, true],
      [4, true],
    ]);

    await call('delete', `${path}/sets/${card.sets[0].id}`).expect(403);
    await call('delete', `${path}/sets/${added[0]}`).expect(200);
    const again = await call('delete', `${path}/sets/${added[0]}`).expect(404);
    expect(again.body).toMatchObject({
      statusCode: 404,
      code: 'SET_NOT_FOUND',
    });
    expect(await setsNow()).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);

    const other = await registerAndLogin(app);
    const theirs = await request(app.getHttpServer())
      .delete(`${path}/sets/${added[1]}`)
      .set('Authorization', `Bearer ${other.token}`)
      .expect(404);
    expect(theirs.body).toMatchObject({
      statusCode: 404,
      code: 'WORKOUT_NOT_FOUND',
    });
    expect(await setsNow()).toHaveLength(3);
  });

  it('shows the source of manual, coach and program workouts', async () => {
    const manual = (
      await call('post', '/workouts')
        .send({ name: 'Manual', date: '2030-01-01' })
        .expect(201)
    ).body as { id: string };
    const coach = await registerAndLogin(app, 'COACH');
    const assigned = await dataSource.getRepository(Workout).save({
      userId: client.id,
      assignedById: coach.id,
      name: 'Assigned',
      date: new Date('2030-01-02'),
    });

    const view = async (id: string) =>
      (await call('get', `/workouts/${id}`).expect(200)).body as WorkoutView;
    expect(await view(manual.id)).toMatchObject({
      source: 'manual',
      program: null,
    });
    expect(await view(assigned.id)).toMatchObject({
      source: 'coach',
      program: null,
    });
    expect(await view(enrollment.workouts[0].id)).toMatchObject({
      source: 'program',
      program: { enrollmentId: enrollment.id, name: 'Two Sessions' },
    });

    const list = (await call('get', '/workouts').expect(200))
      .body as WorkoutView[];
    expect(list.map((w) => w.source).sort()).toEqual([
      'coach',
      'manual',
      'program',
      'program',
    ]);
    const upcoming = (await call('get', '/workouts/upcoming').expect(200))
      .body as WorkoutView[];
    expect(upcoming.filter((w) => w.source === 'program')).toHaveLength(2);
    expect(enrollment.workouts[0].source).toBe('program');
  });

  it('gives program workouts the week and day of their template session', async () => {
    const [first, second] = enrollment.workouts;
    const slots = (workouts: WorkoutView[]) =>
      Object.fromEntries(
        workouts
          .filter((w) => w.program)
          .map((w) => [w.id, [w.program!.week, w.program!.day]]),
      );
    const expected = { [first.id]: [1, 1], [second.id]: [1, 2] };

    expect(slots(enrollment.workouts)).toEqual(expected);
    expect(
      slots((await call('get', '/workouts').expect(200)).body as WorkoutView[]),
    ).toEqual(expected);
    expect(
      (await call('get', `/workouts/${second.id}`).expect(200)).body,
    ).toMatchObject({ program: { week: 1, day: 2 } });
    const { active } = (
      await call('get', '/program-enrollments/active').expect(200)
    ).body as { active: EnrollmentView };
    expect(slots(active.workouts)).toEqual(expected);

    // The session row is gone (the link is set null when it is deleted)
    await dataSource
      .getRepository(Workout)
      .update({ id: second.id }, { programSessionId: null });
    expect(
      (await call('get', `/workouts/${second.id}`).expect(200)).body,
    ).toMatchObject({
      program: { enrollmentId: enrollment.id, week: null, day: null },
    });
  });

  it('moves a planned program workout to today, keeping its plan and slot', async () => {
    const today = todayUtc();
    const [first, second] = enrollment.workouts;

    const moved = (
      await call('patch', `/workouts/${second.id}`)
        .send({ date: today })
        .expect(200)
    ).body as WorkoutView;
    expect(moved.date.slice(0, 10)).toBe(today);
    expect(moved).toMatchObject({
      status: 'PLANNED',
      name: second.name,
      source: 'program',
      program: { enrollmentId: enrollment.id, week: 1, day: 2 },
    });
    expect(moved.exercises.map((c) => c.id)).toEqual(
      second.exercises.map((c) => c.id),
    );

    // A missed one moves too; not with other fields, nor to another day
    await dataSource
      .getRepository(Workout)
      .update({ id: first.id }, { date: new Date(addDays(today, -5)) });
    const path = `/workouts/${first.id}`;
    await call('patch', path)
      .send({ date: addDays(today, 3) })
      .expect(403);
    await call('patch', path).send({ date: today, name: 'x' }).expect(403);
    await call('patch', path)
      .send({ date: today, status: 'IN_PROGRESS' })
      .expect(403);
    await call('patch', path).send({ date: today }).expect(200);
    await call('patch', path).send({ date: today }).expect(403);

    // Once started it stays on its day
    await call('patch', path).send({ status: 'IN_PROGRESS' }).expect(200);
    await dataSource
      .getRepository(Workout)
      .update({ id: first.id }, { date: new Date(addDays(today, -5)) });
    await call('patch', path).send({ date: today }).expect(403);
  });

  it('completes the enrollment only after its last workout', async () => {
    const status = async () =>
      (
        await dataSource
          .getRepository(ProgramEnrollment)
          .findOneByOrFail({ id: enrollment.id })
      ).status;
    const [first, second] = enrollment.workouts;

    await call('patch', `/workouts/${first.id}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(await status()).toBe('ACTIVE');

    await call('patch', `/workouts/${second.id}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(await status()).toBe('COMPLETED');
    expect(
      (await call('get', '/program-enrollments/active').expect(200)).body,
    ).toEqual({ active: null });
  });
});

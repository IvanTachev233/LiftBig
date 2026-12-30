import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager, FindOptionsWhere, In, Repository } from 'typeorm';
import { Workout, WorkoutStatus } from './entities/workout.entity';
import { WorkoutExercise } from './entities/workout-exercise.entity';
import { WorkoutSet } from './entities/workout-set.entity';
import { Exercise } from './entities/exercise.entity';
import { User } from '../auth/user.entity';
import { ProgramEnrollment } from '../programs/entities/program-enrollment.entity';
import { ProgramTemplateSession } from '../programs/entities/program-template-session.entity';
import { isExerciseVisible } from './exercise-visibility.util';

export const CARD_RELATIONS = [
  'exercises',
  'exercises.exercise',
  'exercises.sets',
  'assignedBy',
];

export interface SetInput {
  id?: string;
  reps: number;
  weight?: number | null;
  order?: number;
  notes?: string | null;
  made?: boolean | null;
  actualReps?: number | null;
  actualWeight?: number | null;
}

export interface CardInput {
  id?: string;
  exerciseId: string;
  order: number;
  supersetGroup?: string | null;
  notes?: string | null;
  sets: SetInput[];
}

// 'self' writes planned values and any results the body sends; a set keeps
// its card. 'planned' writes planned values and notes only, never results;
// a set may move to another card of the same workout. A card's note is kept
// when the body leaves it out.
export type CardWriteMode = 'self' | 'planned';

export type WorkoutSource = 'manual' | 'coach' | 'program';

// A program workout's week and its place among that week's sessions, both
// from 1; null when its template session row is gone.
export interface ProgramSlot {
  week: number;
  day: number;
}

export type WorkoutView = Workout & {
  source: WorkoutSource;
  program: {
    enrollmentId: string;
    name: string;
    week: number | null;
    day: number | null;
  } | null;
  hasPb: boolean;
};

// A set has pb when a non-removed rep max entry is linked to it.
export type SetView = WorkoutSet & { pb: boolean };

export function setIdsOf(workouts: Workout[]): string[] {
  return workouts.flatMap((workout) =>
    (workout.exercises ?? []).flatMap((card) =>
      (card.sets ?? []).map((set) => set.id),
    ),
  );
}

// Coach-assigned and program workouts: the user logs results, adds sets,
// deletes the added ones and sets the status, but can't change the plan or
// delete the workout.
export function isPlanLocked(
  workout: Pick<Workout, 'assignedById' | 'programEnrollmentId'>,
): boolean {
  return Boolean(workout.assignedById) || Boolean(workout.programEnrollmentId);
}

export function workoutSource(
  workout: Pick<Workout, 'assignedById' | 'programEnrollmentId'>,
): WorkoutSource {
  if (workout.programEnrollmentId) return 'program';
  if (workout.assignedById) return 'coach';
  return 'manual';
}

// Program name by enrollment id for the program workouts among workouts.
export async function programNamesOf(
  manager: EntityManager,
  workouts: Workout[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      workouts.flatMap((w) =>
        w.programEnrollmentId ? [w.programEnrollmentId] : [],
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  const enrollments = await manager.find(ProgramEnrollment, {
    where: { id: In(ids) },
    relations: { program: true },
  });
  return new Map(enrollments.map((e) => [e.id, e.program.name]));
}

// Slot by template session id for the program workouts among workouts,
// from the template rather than the dates, so a moved workout keeps it.
export async function programSlotsOf(
  manager: EntityManager,
  workouts: Workout[],
): Promise<Map<string, ProgramSlot>> {
  const ids = [
    ...new Set(
      workouts.flatMap((w) =>
        w.programEnrollmentId && w.programSessionId ? [w.programSessionId] : [],
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  const linked = await manager.find(ProgramTemplateSession, {
    select: { id: true, programId: true, week: true },
    where: { id: In(ids) },
  });
  const weeks = [
    ...new Map(
      linked.map((s) => [
        `${s.programId}:${s.week}`,
        { programId: s.programId, week: s.week },
      ]),
    ).values(),
  ];
  if (weeks.length === 0) return new Map();
  const siblings = await manager.find(ProgramTemplateSession, {
    select: { id: true, programId: true, week: true, sessionIndex: true },
    where: weeks,
  });
  const slots = new Map<string, ProgramSlot>();
  for (const { programId, week } of weeks) {
    siblings
      .filter((s) => s.programId === programId && s.week === week)
      .sort((a, b) => a.sessionIndex - b.sessionIndex)
      .forEach((s, i) => slots.set(s.id, { week, day: i + 1 }));
  }
  return slots;
}

// Cards by order, then each card's sets by order; the assigning coach is
// trimmed to id and name; source, program name and slot and pb flags are
// added.
export function toWorkoutView(
  workout: Workout,
  programNames: Map<string, string> = new Map(),
  pbSetIds: Set<string> = new Set(),
  programSlots: Map<string, ProgramSlot> = new Map(),
): WorkoutView {
  workout.exercises?.sort((a, b) => a.order - b.order);
  let hasPb = false;
  for (const card of workout.exercises ?? []) {
    card.sets?.sort((a, b) => a.order - b.order);
    for (const set of card.sets ?? []) {
      const pb = pbSetIds.has(set.id);
      (set as SetView).pb = pb;
      hasPb ||= pb;
    }
  }
  const coach = workout.assignedBy;
  workout.assignedBy = coach
    ? ({ id: coach.id, name: coach.name } as User)
    : null;
  const enrollmentId = workout.programEnrollmentId;
  const slot = workout.programSessionId
    ? programSlots.get(workout.programSessionId)
    : undefined;
  return Object.assign(workout, {
    source: workoutSource(workout),
    program: enrollmentId
      ? {
          enrollmentId,
          name: programNames.get(enrollmentId) ?? '',
          week: slot?.week ?? null,
          day: slot?.day ?? null,
        }
      : null,
    hasPb,
  });
}

// Locks the bare workout row until the transaction ends. Relations are not
// joined, since Postgres can't lock the nullable side of an outer join.
export function lockWorkout(
  manager: EntityManager,
  where: FindOptionsWhere<Workout>,
): Promise<Workout | null> {
  return manager.findOne(Workout, {
    where,
    lock: { mode: 'pessimistic_write' },
  });
}

export function loadCards(
  manager: EntityManager,
  workoutId: string,
): Promise<WorkoutExercise[]> {
  return manager.find(WorkoutExercise, {
    where: { workoutId },
    relations: { sets: true },
  });
}

export async function assertExercisesVisible(
  exerciseRepo: Repository<Exercise>,
  exerciseIds: string[],
  ownerId: string | null,
): Promise<void> {
  for (const exerciseId of new Set(exerciseIds)) {
    const visible = await isExerciseVisible(exerciseRepo, exerciseId, ownerId);
    if (!visible) {
      throw new BadRequestException(
        `Exercise "${exerciseId}" is not visible to you`,
      );
    }
  }
}

// Each id is used once. In 'planned' mode every card id must be a card of
// this workout and every set id a set of it. In 'self' mode an id not on
// this workout is a new row with that id (see assertNewIdsUnused), and a
// set id of this workout must stay on its card.
export function assertOwnIds(
  existing: WorkoutExercise[],
  cards: CardInput[],
  mode: CardWriteMode,
): void {
  const ownCardIds = new Set(existing.map((card) => card.id));
  const cardOfSet = new Map(
    existing.flatMap((card) => card.sets.map((set) => [set.id, card.id])),
  );
  const seenCardIds = new Set<string>();
  const seenSetIds = new Set<string>();

  const newIdsAllowed = mode === 'self';
  for (const card of cards) {
    const unknown = card.id && !ownCardIds.has(card.id) && !newIdsAllowed;
    if (card.id && (unknown || seenCardIds.has(card.id))) {
      throw new BadRequestException(
        `Card "${card.id}" is not a card of this workout`,
      );
    }
    if (card.id) seenCardIds.add(card.id);

    for (const set of card.sets) {
      if (!set.id) continue;
      const ownCard = cardOfSet.get(set.id);
      const unknown = !ownCard && !newIdsAllowed;
      const misplaced = mode === 'self' && ownCard && ownCard !== card.id;
      if (unknown || misplaced || seenSetIds.has(set.id)) {
        throw new BadRequestException(
          `Set "${set.id}" is not a set of this ${mode === 'self' ? 'card' : 'workout'}`,
        );
      }
      seenSetIds.add(set.id);
    }
  }
}

// The cards without the sets that no longer exist, and the sets after them
// numbered down: the client can delete a set they added while the coach's
// editor still has it. A set of another workout stays in, for assertOwnIds to
// refuse.
export async function withoutDeletedSets(
  manager: EntityManager,
  existing: WorkoutExercise[],
  cards: CardInput[],
): Promise<CardInput[]> {
  const ownSetIds = new Set(
    existing.flatMap((card) => card.sets.map((set) => set.id)),
  );
  const unknown = cards.flatMap((card) =>
    card.sets.flatMap((set) =>
      set.id && !ownSetIds.has(set.id) ? [set.id] : [],
    ),
  );
  if (unknown.length === 0) return cards;

  const elsewhere = await manager.find(WorkoutSet, {
    where: { id: In(unknown) },
  });
  const deleted = new Set(unknown);
  for (const set of elsewhere) deleted.delete(set.id);

  return cards.map((card) => {
    const sets = card.sets.map((set, i) => ({
      ...set,
      order: orderOf(set, i),
    }));
    const gaps = sets.filter((set) => set.id && deleted.has(set.id));
    if (gaps.length === 0) return card;
    return {
      ...card,
      sets: sets
        .filter((set) => !gaps.includes(set))
        .map((set) => ({
          ...set,
          order: set.order - gaps.filter((gap) => gap.order < set.order).length,
        })),
    };
  });
}

// New card and set ids sent by the client must not be in use on any other
// workout, anyone's.
export async function assertNewIdsUnused(
  manager: EntityManager,
  existing: WorkoutExercise[],
  cards: CardInput[],
): Promise<void> {
  const ownCardIds = new Set(existing.map((card) => card.id));
  const ownSetIds = new Set(
    existing.flatMap((card) => card.sets.map((set) => set.id)),
  );
  const newCardIds = cards.flatMap((card) =>
    card.id && !ownCardIds.has(card.id) ? [card.id] : [],
  );
  const newSetIds = cards.flatMap((card) =>
    card.sets.flatMap((set) =>
      set.id && !ownSetIds.has(set.id) ? [set.id] : [],
    ),
  );
  const cardsInUse =
    newCardIds.length > 0
      ? await manager.count(WorkoutExercise, { where: { id: In(newCardIds) } })
      : 0;
  const setsInUse =
    newSetIds.length > 0
      ? await manager.count(WorkoutSet, { where: { id: In(newSetIds) } })
      : 0;
  if (cardsInUse > 0 || setsInUse > 0) {
    throw new ConflictException('A card or set id is already in use');
  }
}

// A set without an order takes its place in the list.
function orderOf(set: SetInput, index: number): number {
  return set.order ?? index + 1;
}

function definedResults(set: SetInput): Partial<WorkoutSet> {
  const results: Partial<WorkoutSet> = {};
  if (set.made !== undefined) results.made = set.made;
  if (set.actualReps !== undefined) results.actualReps = set.actualReps;
  if (set.actualWeight !== undefined) results.actualWeight = set.actualWeight;
  return results;
}

// The stored sets a body leaves out, which saveCardsInPlace deletes.
export function removedSetIdsOf(
  existing: WorkoutExercise[],
  cards: CardInput[],
): string[] {
  const kept = new Set(cards.flatMap((card) => card.sets.map((set) => set.id)));
  return existing
    .flatMap((card) => card.sets.map((set) => set.id))
    .filter((id) => !kept.has(id));
}

// Updates kept cards and sets by id, creates the others (under the client
// id when one is sent) and deletes rows left out. Ids must have passed
// assertOwnIds and, for new ones, assertNewIdsUnused.
export async function saveCardsInPlace(
  manager: EntityManager,
  workoutId: string,
  existing: WorkoutExercise[],
  cards: CardInput[],
  mode: CardWriteMode,
): Promise<void> {
  const ownCardIds = new Set(existing.map((card) => card.id));
  const ownSetIds = new Set(
    existing.flatMap((card) => card.sets.map((set) => set.id)),
  );
  const cardIds: string[] = [];
  for (const card of cards) {
    const values: Partial<WorkoutExercise> = {
      exerciseId: card.exerciseId,
      order: card.order,
      supersetGroup: card.supersetGroup ?? null,
    };
    if (mode === 'planned' && card.notes !== undefined) {
      values.notes = card.notes?.trim() || null;
    }
    if (card.id && ownCardIds.has(card.id)) {
      await manager.update(WorkoutExercise, { id: card.id }, values);
      cardIds.push(card.id);
    } else {
      const { identifiers } = await manager.insert(WorkoutExercise, {
        id: card.id,
        workoutId,
        ...values,
      });
      cardIds.push(identifiers[0].id as string);
    }
  }

  for (const [i, card] of cards.entries()) {
    for (const [j, set] of card.sets.entries()) {
      const planned: Partial<WorkoutSet> = {
        workoutExerciseId: cardIds[i],
        reps: set.reps,
        weight: set.weight ?? null,
        order: orderOf(set, j),
      };
      if (mode === 'planned') planned.notes = set.notes ?? null;
      const results = mode === 'self' ? definedResults(set) : {};

      if (set.id && ownSetIds.has(set.id)) {
        await manager.update(
          WorkoutSet,
          { id: set.id },
          { ...planned, ...results },
        );
      } else {
        await manager.insert(WorkoutSet, {
          id: set.id,
          notes: null,
          made: null,
          actualReps: null,
          actualWeight: null,
          ...planned,
          ...results,
        });
      }
    }
  }

  // Kept sets already sit on their new card, so deleting a card only
  // cascades to sets that were left out.
  const removedSetIds = removedSetIdsOf(existing, cards);
  if (removedSetIds.length > 0) {
    await manager.delete(WorkoutSet, removedSetIds);
  }
  const keptCardIds = new Set(cardIds);
  const removedCardIds = existing
    .map((card) => card.id)
    .filter((id) => !keptCardIds.has(id));
  if (removedCardIds.length > 0) {
    await manager.delete(WorkoutExercise, removedCardIds);
  }
}

// Numbers the sets after a deleted one down, so set numbers stay without a
// gap, as a save of the whole card leaves them.
export async function closeOrderGap(
  manager: EntityManager,
  deleted: Pick<WorkoutSet, 'workoutExerciseId' | 'order'>,
): Promise<void> {
  const left = await manager.find(WorkoutSet, {
    where: { workoutExerciseId: deleted.workoutExerciseId },
  });
  for (const set of left.filter((s) => s.order > deleted.order)) {
    await manager.update(WorkoutSet, { id: set.id }, { order: set.order - 1 });
  }
}

// Volume over made sets: (actual ?? planned weight) × (actual ?? planned reps).
export async function refreshTotal(
  manager: EntityManager,
  workoutId: string,
): Promise<void> {
  const cards = await loadCards(manager, workoutId);
  const total = cards
    .flatMap((card) => card.sets)
    .filter((set) => set.made === true)
    .reduce(
      (sum, set) =>
        sum +
        Number(set.actualWeight ?? set.weight ?? 0) *
          Number(set.actualReps ?? set.reps),
      0,
    );
  await manager.update(
    Workout,
    { id: workoutId },
    { totalWeightLifted: total },
  );
}

// A status change; the first one away from PLANNED also sets startedAt.
export function statusChange(
  workout: Pick<Workout, 'status' | 'startedAt'>,
  status: WorkoutStatus,
): Pick<Workout, 'status'> & Partial<Pick<Workout, 'startedAt'>> {
  const leavesPlanned =
    workout.status === WorkoutStatus.PLANNED &&
    status !== WorkoutStatus.PLANNED &&
    workout.startedAt === null;
  return leavesPlanned ? { status, startedAt: new Date() } : { status };
}

// The first logged result moves a planned workout to in progress. Returns
// the workout's startedAt afterwards.
export async function markStarted(
  manager: EntityManager,
  workout: Workout,
): Promise<Date | null> {
  if (workout.status !== WorkoutStatus.PLANNED) return workout.startedAt;
  const change = statusChange(workout, WorkoutStatus.IN_PROGRESS);
  await manager.update(Workout, { id: workout.id }, change);
  return change.startedAt ?? workout.startedAt;
}

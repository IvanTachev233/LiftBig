import {
  HttpStatus,
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  MoreThanOrEqual,
  Not,
  DeepPartial,
  EntityManager,
} from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Workout, WorkoutStatus } from './entities/workout.entity';
import { Exercise } from './entities/exercise.entity';
import { WorkoutExercise } from './entities/workout-exercise.entity';
import { WorkoutSet } from './entities/workout-set.entity';
import {
  CreateWorkoutDto,
  UpdateWorkoutDto,
  CreateExerciseDto,
  AddSetDto,
  SetResultDto,
} from './dto/workout.dto';
import { AuthUser } from '../auth/auth-user.interface';
import {
  nameEqualsIgnoringCase,
  ownerIdForVisibility,
  visibleExerciseWhere,
} from './exercise-visibility.util';
import {
  CARD_RELATIONS,
  assertExercisesVisible,
  assertNewIdsUnused,
  assertOwnIds,
  closeOrderGap,
  isPlanLocked,
  loadCards,
  lockWorkout,
  markStarted,
  programNamesOf,
  programSlotsOf,
  refreshTotal,
  removedSetIdsOf,
  saveCardsInPlace,
  setIdsOf,
  SetView,
  statusChange,
  toWorkoutView,
} from './workout-cards';
import { completeEnrollmentIfDone } from '../programs/enrollment-completion';
import {
  LiftRecordsService,
  RecordedExercise,
} from '../lifts/lift-records.service';
import {
  RemovedVideo,
  VideoDeletionService,
} from '../videos/video-deletion.service';
import { addDays, todayUtc, wallClockDateOf } from '../common/calendar-date';

// A plan-locked workout may still be moved to today when it is PLANNED and
// on another day. Today is the UTC date or one day either side, so a client
// in any time zone can send its own local today. The day checked is the one
// stored, so a date-time's offset can't move it further.
function canMoveToToday(
  workout: Pick<Workout, 'status' | 'date'>,
  date: string,
): boolean {
  const day = wallClockDateOf(new Date(date));
  const today = todayUtc();
  return (
    workout.status === WorkoutStatus.PLANNED &&
    wallClockDateOf(workout.date) !== day &&
    day >= addDays(today, -1) &&
    day <= addDays(today, 1)
  );
}

// The code tells the app, which may send a deletion twice, that nothing is
// left to delete, unlike a 404 of a gateway or of an API without the route.
function alreadyGone(
  code: 'WORKOUT_NOT_FOUND' | 'SET_NOT_FOUND',
  message: string,
): NotFoundException {
  return new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code,
    message,
  });
}

// The sets of a workout with a pb, in display order.
export interface WorkoutPb {
  hasPb: boolean;
  pbSetIds: string[];
}

// A set returned by a set write, with the pb flags and start time of its
// whole workout so the caller needs no reload.
export type SetResultView = SetView & {
  workoutPb: WorkoutPb;
  workoutStartedAt: Date | null;
};

@Injectable()
export class WorkoutsService {
  constructor(
    @InjectRepository(Workout)
    private workoutRepo: Repository<Workout>,
    @InjectRepository(Exercise)
    private exerciseRepo: Repository<Exercise>,
    private readonly lifts: LiftRecordsService,
    private readonly videoDeletion: VideoDeletionService,
  ) {}

  async findAllExercises(user: AuthUser): Promise<Exercise[]> {
    const ownerId = ownerIdForVisibility(user);
    return this.exerciseRepo.find({
      where: visibleExerciseWhere(ownerId),
      order: { name: 'ASC' },
    });
  }

  async createExercise(
    dto: CreateExerciseDto,
    user: AuthUser,
  ): Promise<Exercise> {
    const ownerId = ownerIdForVisibility(user);
    const clash = await this.exerciseRepo.findOne({
      where: visibleExerciseWhere(ownerId, {
        name: nameEqualsIgnoringCase(dto.name),
      }),
    });
    if (clash) {
      throw new ConflictException(
        `An exercise named "${dto.name}" already exists`,
      );
    }

    const exercise = this.exerciseRepo.create({
      name: dto.name,
      description: dto.description,
      bodyPart: dto.bodyPart,
      category: dto.category ?? null,
      videoUrl: dto.videoUrl ?? null,
      createdById: user.id,
    });
    return this.exerciseRepo.save(exercise);
  }

  // With a client id the workout is stored once and the full workout view is
  // returned, so a replay of the same id gets the stored workout back.
  async create(
    createWorkoutDto: CreateWorkoutDto,
    user: AuthUser,
  ): Promise<Workout> {
    const values = {
      date: createWorkoutDto.date,
      name: createWorkoutDto.name,
      notes: createWorkoutDto.notes,
      isTemplate: createWorkoutDto.isTemplate,
      userId: user.id,
      assignedById: null,
      status: WorkoutStatus.PLANNED,
    } as DeepPartial<Workout>;
    const { id } = createWorkoutDto;
    if (id !== undefined) {
      await this.workoutRepo
        .createQueryBuilder()
        .insert()
        .values({ ...values, id } as QueryDeepPartialEntity<Workout>)
        .orIgnore()
        .execute();
      const stored = await this.workoutRepo.findOne({ where: { id } });
      if (stored?.userId !== user.id) {
        throw new ConflictException(`Workout id "${id}" is already in use`);
      }
      return this.findOne(id, user);
    }

    const saved = await this.workoutRepo.save(this.workoutRepo.create(values));
    saved.exercises ??= [];
    saved.assignedBy ??= null;
    return saved;
  }

  // Own workouts: self-made, assigned and from programs.
  async findAll(user: AuthUser): Promise<Workout[]> {
    const workouts = await this.workoutRepo.find({
      where: { userId: user.id },
      order: { date: 'DESC' },
      relations: CARD_RELATIONS,
    });
    return this.toViews(workouts);
  }

  async findUpcoming(user: AuthUser): Promise<Workout[]> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const workouts = await this.workoutRepo.find({
      where: {
        userId: user.id,
        date: MoreThanOrEqual(today),
        status: Not(WorkoutStatus.COMPLETED),
      },
      relations: CARD_RELATIONS,
      order: { date: 'ASC' },
    });
    return this.toViews(workouts);
  }

  // The single workout view also gives each card its pbBars.
  async findOne(id: string, user: AuthUser): Promise<Workout> {
    const workout = await this.workoutRepo.findOne({
      where: { id, userId: user.id },
      relations: CARD_RELATIONS,
    });
    if (!workout)
      throw new NotFoundException(`Workout with ID "${id}" not found`);

    const [view] = await this.toViews([workout]);
    const bars = await this.lifts.pbBars(
      this.workoutRepo.manager,
      workout.userId,
      [...new Set(view.exercises.map((card) => card.exerciseId))],
      wallClockDateOf(workout.date),
      setIdsOf([workout]),
    );
    for (const card of view.exercises) {
      Object.assign(card, { pbBars: bars.get(card.exerciseId) });
    }
    return view;
  }

  // Self-made: every field, cards saved in place by id. Assigned or from a
  // program: status only, or a body of only `date` that moves a PLANNED one
  // to today. Completing the last workout of a program completes its
  // enrollment. A set left out is deleted with its video.
  async update(
    id: string,
    updateWorkoutDto: UpdateWorkoutDto,
    user: AuthUser,
  ): Promise<Workout> {
    const { exercises: cards, date, ...fields } = updateWorkoutDto;
    // DTO instances carry unset fields as own `undefined` properties
    const patch: DeepPartial<Workout> = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );
    if (date !== undefined) patch.date = new Date(date);

    let removedVideos: RemovedVideo[] = [];
    await this.workoutRepo.manager.transaction(async (manager) => {
      const workout = await lockWorkout(manager, { id, userId: user.id });
      if (!workout) {
        throw new NotFoundException(`Workout with ID "${id}" not found`);
      }
      const changesPlan =
        cards !== undefined || Object.keys(patch).some((k) => k !== 'status');
      const onlyDate =
        cards === undefined &&
        date !== undefined &&
        Object.keys(patch).length === 1;
      if (
        isPlanLocked(workout) &&
        changesPlan &&
        !(onlyDate && canMoveToToday(workout, date))
      ) {
        throw new ForbiddenException(
          workout.programEnrollmentId
            ? 'Only the status of a program workout can be changed'
            : 'Only the status of an assigned workout can be changed',
        );
      }

      let recorded: RecordedExercise[] = [];
      if (cards !== undefined) {
        const existing = await loadCards(manager, id);
        assertOwnIds(existing, cards, 'self');
        await assertNewIdsUnused(manager, existing, cards);
        await assertExercisesVisible(
          manager.getRepository(Exercise),
          cards.map((card) => card.exerciseId),
          ownerIdForVisibility(user),
        );
        recorded = await this.lifts.recordedExercises(manager, { id });
        removedVideos = await this.videoDeletion.removeOfSets(
          manager,
          removedSetIdsOf(existing, cards),
        );
        await saveCardsInPlace(manager, id, existing, cards, 'self');
      }
      if (patch.status !== undefined) {
        Object.assign(patch, statusChange(workout, patch.status));
      }
      if (Object.keys(patch).length > 0) {
        await manager.update(Workout, { id }, patch);
      }
      if (cards !== undefined) await refreshTotal(manager, id);
      if (cards !== undefined || patch.date !== undefined) {
        await this.lifts.reconcileWorkout(manager, id, recorded);
      }
      if (
        workout.programEnrollmentId &&
        patch.status === WorkoutStatus.COMPLETED
      ) {
        await completeEnrollmentIfDone(manager, workout.programEnrollmentId);
      }
    });
    await this.videoDeletion.deleteFiles(removedVideos);

    return this.findOne(id, user);
  }

  // The user's own deletion, so the videos of its sets go too. A set that goes
  // in another way (an abandoned program, the coach) leaves its video.
  async remove(id: string, user: AuthUser): Promise<void> {
    let removedVideos: RemovedVideo[] = [];
    await this.workoutRepo.manager.transaction(async (manager) => {
      const workout = await lockWorkout(manager, { id, userId: user.id });
      if (!workout) {
        throw new NotFoundException(`Workout with ID "${id}" not found`);
      }
      if (isPlanLocked(workout)) {
        throw new ForbiddenException(
          workout.programEnrollmentId
            ? 'A program workout is removed by abandoning its program'
            : 'An assigned workout can only be deleted by the coach',
        );
      }
      const recorded = await this.lifts.recordedExercises(manager, { id });
      const cards = await loadCards(manager, id);
      removedVideos = await this.videoDeletion.removeOfSets(
        manager,
        cards.flatMap((card) => card.sets.map((set) => set.id)),
      );
      await manager.delete(Workout, { id });
      await this.lifts.recomputeAfterDelete(manager, recorded);
    });
    await this.videoDeletion.deleteFiles(removedVideos);
  }

  // Appends a set to a card of any own workout. A client id already on this
  // card returns that set unchanged; one used anywhere else is a conflict.
  async addSet(
    id: string,
    cardId: string,
    dto: AddSetDto,
    user: AuthUser,
  ): Promise<SetResultView> {
    return this.workoutRepo.manager.transaction(async (manager) => {
      const workout = await lockWorkout(manager, { id, userId: user.id });
      if (!workout) {
        throw new NotFoundException(`Workout with ID "${id}" not found`);
      }
      const card = await manager.findOne(WorkoutExercise, {
        where: { id: cardId, workoutId: id },
        relations: { sets: true },
      });
      if (!card) {
        throw new NotFoundException(`Card "${cardId}" not found on workout`);
      }
      if (dto.id !== undefined) {
        const stored = await manager.findOne(WorkoutSet, {
          where: { id: dto.id },
        });
        if (stored && stored.workoutExerciseId !== card.id) {
          throw new ConflictException(`Set id "${dto.id}" is already in use`);
        }
        if (stored) {
          return this.setResultView(manager, id, stored.id, workout.startedAt);
        }
      }

      const lastOrder = card.sets.reduce(
        (max, set) => Math.max(max, set.order),
        0,
      );
      const { identifiers } = await manager.insert(WorkoutSet, {
        id: dto.id,
        workoutExerciseId: card.id,
        reps: dto.reps,
        weight: dto.weight ?? null,
        notes: null,
        made: dto.made ?? null,
        actualReps: dto.actualReps ?? null,
        actualWeight: dto.actualWeight ?? null,
        order: lastOrder + 1,
        addedByUser: true,
      });
      const startedAt =
        dto.made !== undefined && dto.made !== null
          ? await markStarted(manager, workout)
          : workout.startedAt;
      await refreshTotal(manager, id);
      await this.lifts.reconcileWorkout(manager, id);
      return this.setResultView(
        manager,
        id,
        identifiers[0].id as string,
        startedAt,
      );
    });
  }

  // Logs the result of one set; planned values are never written here.
  async updateSetResult(
    id: string,
    setId: string,
    dto: SetResultDto,
    user: AuthUser,
  ): Promise<SetResultView> {
    return this.workoutRepo.manager.transaction(async (manager) => {
      const workout = await lockWorkout(manager, { id, userId: user.id });
      if (!workout) {
        throw new NotFoundException(`Workout with ID "${id}" not found`);
      }
      const set = await manager.findOne(WorkoutSet, {
        where: { id: setId, workoutExercise: { workoutId: id } },
      });
      if (!set) {
        throw new NotFoundException(`Set "${setId}" not found on workout`);
      }

      const results: Partial<WorkoutSet> = {};
      if (dto.made !== undefined) results.made = dto.made;
      if (dto.actualReps !== undefined) results.actualReps = dto.actualReps;
      if (dto.actualWeight !== undefined) {
        results.actualWeight = dto.actualWeight;
      }
      let startedAt = workout.startedAt;
      if (Object.keys(results).length > 0) {
        await manager.update(WorkoutSet, { id: setId }, results);
        startedAt = await markStarted(manager, workout);
      }
      await refreshTotal(manager, id);
      await this.lifts.reconcileWorkout(manager, id);
      return this.setResultView(manager, id, setId, startedAt);
    });
  }

  // Deletes one set with its video, in any status, which stays as it is. In a
  // plan-locked workout only a set the user added; the plan is not theirs.
  async removeSet(
    id: string,
    setId: string,
    user: AuthUser,
  ): Promise<{ workoutPb: WorkoutPb }> {
    let removedVideos: RemovedVideo[] = [];
    const workoutPb = await this.workoutRepo.manager.transaction(
      async (manager) => {
        const workout = await lockWorkout(manager, { id, userId: user.id });
        if (!workout) {
          throw alreadyGone(
            'WORKOUT_NOT_FOUND',
            `Workout with ID "${id}" not found`,
          );
        }
        const set = await manager.findOne(WorkoutSet, {
          where: { id: setId, workoutExercise: { workoutId: id } },
        });
        if (!set) {
          throw alreadyGone(
            'SET_NOT_FOUND',
            `Set "${setId}" not found on workout`,
          );
        }
        if (isPlanLocked(workout) && !set.addedByUser) {
          throw new ForbiddenException(
            'Only a set you added can be deleted from this workout',
          );
        }

        const recorded = await this.lifts.recordedExercises(manager, { id });
        removedVideos = await this.videoDeletion.removeOfSets(manager, [setId]);
        await manager.delete(WorkoutSet, { id: setId });
        await closeOrderGap(manager, set);
        await refreshTotal(manager, id);
        await this.lifts.reconcileWorkout(manager, id, recorded);
        return this.workoutPb(manager, id);
      },
    );
    await this.videoDeletion.deleteFiles(removedVideos);
    return { workoutPb };
  }

  private async toViews(workouts: Workout[]): Promise<Workout[]> {
    const manager = this.workoutRepo.manager;
    const [names, slots, pbs] = await Promise.all([
      programNamesOf(manager, workouts),
      programSlotsOf(manager, workouts),
      this.lifts.pbSetIds(manager, setIdsOf(workouts)),
    ]);
    return workouts.map((workout) => toWorkoutView(workout, names, pbs, slots));
  }

  private async workoutPb(
    manager: EntityManager,
    workoutId: string,
  ): Promise<WorkoutPb> {
    const cards = (await loadCards(manager, workoutId)).sort(
      (a, b) => a.order - b.order,
    );
    const setIds = cards.flatMap((card) =>
      [...card.sets].sort((a, b) => a.order - b.order).map((set) => set.id),
    );
    const pbs = await this.lifts.pbSetIds(manager, setIds);
    return {
      hasPb: pbs.size > 0,
      pbSetIds: setIds.filter((sid) => pbs.has(sid)),
    };
  }

  private async setResultView(
    manager: EntityManager,
    workoutId: string,
    setId: string,
    workoutStartedAt: Date | null,
  ): Promise<SetResultView> {
    const workoutPb = await this.workoutPb(manager, workoutId);
    const set = await manager.findOneOrFail(WorkoutSet, {
      where: { id: setId },
    });
    return Object.assign(set, {
      pb: workoutPb.pbSetIds.includes(setId),
      workoutPb,
      workoutStartedAt,
    });
  }
}

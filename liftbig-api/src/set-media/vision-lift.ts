import { CreateJobRequest } from '../vision/vision-client';
import { Exercise } from '../workouts/entities/exercise.entity';

type Lift = CreateJobRequest['lift'];

// The seed's Squat category also holds lunges and the leg press, so the name
// has to fit too
const BARBELL_LIFTS: [category: string, name: RegExp, lift: Lift][] = [
  ['Squat', /squat/i, 'squat'],
  ['Pull', /deadlift/i, 'deadlift'],
  ['Press', /bench press/i, 'bench_press'],
  ['Press', /overhead press/i, 'overhead_press'],
];

/**
 * Vision's name for an exercise. Any exercise can have a video; Vision decides
 * which lifts it analyses, and answers `lift_not_supported` for the rest. Its
 * contract has no name for the Olympic lifts yet, so they are `other`, as is a
 * coach's own exercise, which has no equipment.
 */
export function visionLift(
  exercise: Pick<Exercise, 'name' | 'category' | 'equipment'>,
): Lift {
  if (exercise.equipment !== 'Barbell') return 'other';
  const match = BARBELL_LIFTS.find(
    ([category, name]) =>
      exercise.category === category && name.test(exercise.name),
  );
  return match ? match[2] : 'other';
}

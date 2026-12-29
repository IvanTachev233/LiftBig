import { Exercise } from '../core/workout.service';

/**
 * The lifts isAnalysedLift takes, as the filming sheet names them. When Vision
 * analyses more, change both and raise RULES_VERSION (set-clips.service.ts).
 */
export const ANALYSED_LIFTS = 'barbell squats';

/**
 * Whether Vision analyses the lift: so far only barbell squats. The Squat
 * category also holds lunges, leg press and thrusters, so the name has to say
 * squat. Any other exercise can be filmed too, without results.
 */
export function isAnalysedLift(exercise: Exercise): boolean {
  return exercise.category === 'Squat' && exercise.equipment === 'Barbell' && /squat/i.test(exercise.name);
}

import { visionLift } from './vision-lift';

const exercise = (
  name: string,
  category: string | null,
  equipment: string | null = 'Barbell',
) => ({ name, category, equipment });

describe('visionLift', () => {
  it.each([
    ['Back Squat', 'Squat', 'squat'],
    ['LOW-BAR SQUAT', 'Squat', 'squat'],
    ['Split Squat', 'Squat', 'squat'],
    ['Romanian Deadlift', 'Pull', 'deadlift'],
    ['Pause Bench Press', 'Press', 'bench_press'],
    ['Seated Overhead Press', 'Press', 'overhead_press'],
  ])('names %s', (name, category, lift) =>
    expect(visionLift(exercise(name, category))).toBe(lift),
  );

  it.each([
    ['an Olympic lift', exercise('Snatch', 'Olympic')],
    ['a complex', exercise('Clean and Front Squat', 'Olympic')],
    ['a lunge', exercise('Front Rack Reverse Lunge', 'Squat')],
    ['a dumbbell squat', exercise('Goblet Squat', 'Squat', 'Dumbbell')],
    ["a coach's own exercise", exercise('My Squat', null, null)],
  ])('calls %s other', (_, other) => expect(visionLift(other)).toBe('other'));
});

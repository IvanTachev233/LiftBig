import { isAnalysedLift } from './analysed-lift';

describe('isAnalysedLift', () => {
  const exercise = (name: string, category: string | null, equipment: string | null) => ({
    id: 'e',
    name,
    category,
    equipment,
  });

  it('takes barbell squats', () => {
    for (const name of ['Back Squat', 'Front Squat', 'Low-Bar Squat', 'Pause Front Squat', 'tempo back squat']) {
      expect(isAnalysedLift(exercise(name, 'Squat', 'Barbell'))).withContext(name).toBeTrue();
    }
  });

  it('leaves out other lifts of the Squat category, other equipment and other categories', () => {
    expect(isAnalysedLift(exercise('Leg Press', 'Squat', 'Machine'))).toBeFalse();
    expect(isAnalysedLift(exercise('Thruster', 'Squat', 'Barbell'))).toBeFalse();
    expect(isAnalysedLift(exercise('Front Rack Reverse Lunge', 'Squat', 'Barbell'))).toBeFalse();
    expect(isAnalysedLift(exercise('Goblet Squat', 'Squat', 'Kettlebell'))).toBeFalse();
    expect(isAnalysedLift(exercise('Clean and Front Squat', 'Olympic', 'Barbell'))).toBeFalse();
    expect(isAnalysedLift(exercise('Bench Press', 'Press', 'Barbell'))).toBeFalse();
  });

  it('leaves out an exercise with no category or equipment', () => {
    expect(isAnalysedLift(exercise('My Squat', null, null))).toBeFalse();
  });
});

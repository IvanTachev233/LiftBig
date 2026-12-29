import { TestBed } from '@angular/core/testing';
import { UploadedVideo } from '../core/videos.service';
import { WeightUnitService } from '../core/weight-unit.service';
import { uploadedVideoText } from './uploaded-video-text';

const NOW = new Date(2026, 11, 29, 20, 0);

describe('uploadedVideoText', () => {
  let units: WeightUnitService;
  const text = (video: Partial<UploadedVideo>) =>
    uploadedVideoText(
      {
        id: 'v1',
        exerciseName: 'Snatch',
        weight: 75,
        reps: 2,
        recordedAt: new Date(2026, 11, 27, 18, 42).toISOString(),
        ...video,
      },
      units,
      NOW,
    );

  beforeEach(() => (units = TestBed.inject(WeightUnitService)));

  it('gives the exercise, weight, reps and day', () => {
    expect(text({})).toEqual({
      title: 'Snatch',
      figures: '75 kg × 2',
      date: 'Sun 27 Dec',
      full: 'Snatch, 75 kg × 2, Sun 27 Dec',
    });
  });

  it("follows the user's weight unit", () => {
    units.setUnit('lb');
    expect(text({ weight: 100 }).figures).toBe('220.5 lb × 2');
  });

  it('shows the figures it has', () => {
    expect(text({ weight: null, reps: 8 }).figures).toBe('8 reps');
    expect(text({ weight: null, reps: 1 }).figures).toBe('1 rep');
    expect(text({ reps: null }).figures).toBe('75 kg');
    expect(text({ weight: null, reps: null })).toEqual({
      title: 'Snatch',
      figures: null,
      date: 'Sun 27 Dec',
      full: 'Snatch, Sun 27 Dec',
    });
  });

  it('shows when it was filmed in place of a missing exercise', () => {
    expect(text({ exerciseName: null, weight: null, reps: null })).toEqual({
      title: 'Filmed Sun 27 Dec, 18:42',
      figures: null,
      date: null,
      full: 'Filmed Sun 27 Dec, 18:42',
    });
  });

  it('adds the year for another year', () => {
    const recordedAt = new Date(2025, 11, 27, 18, 42).toISOString();
    expect(text({ recordedAt }).date).toBe('Sat 27 Dec 2025');
    expect(text({ recordedAt, exerciseName: null }).title).toBe('Filmed Sat 27 Dec 2025, 18:42');
  });
});

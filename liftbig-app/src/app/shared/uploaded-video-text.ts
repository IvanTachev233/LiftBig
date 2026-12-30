import { formatDate } from '@angular/common';
import { UploadedVideo } from '../core/videos.service';
import { WeightUnitService } from '../core/weight-unit.service';

export interface UploadedVideoText {
  /** The exercise, else when the video was filmed */
  title: string;
  /** e.g. "140 kg × 3", "8 reps"; null without weight and reps */
  figures: string | null;
  /** The day, unless the title already says it */
  date: string | null;
  /** All of it in one line, as an accessible name */
  full: string;
}

/** What the app says about an uploaded video, which may lack its exercise, weight and reps */
export function uploadedVideoText(video: UploadedVideo, units: WeightUnitService, now: Date): UploadedVideoText {
  const figures = figuresOf(video, units);
  if (video.recordedAt === null) {
    const title = video.exerciseName ?? 'Video';
    return { title, figures, date: null, full: figures ? `${title}, ${figures}` : title };
  }
  const recordedAt = new Date(video.recordedAt);
  const sameYear = recordedAt.getFullYear() === now.getFullYear();
  const day = formatDate(recordedAt, sameYear ? 'EEE d MMM' : 'EEE d MMM y', 'en-US');
  const title = video.exerciseName ?? `Filmed ${day}, ${formatDate(recordedAt, 'HH:mm', 'en-US')}`;
  const date = video.exerciseName === null ? null : day;
  return { title, figures, date, full: [title, figures, date].filter((part) => part !== null).join(', ') };
}

function figuresOf({ weight, reps }: UploadedVideo, units: WeightUnitService): string | null {
  if (weight !== null) return reps === null ? units.format(weight) : `${units.format(weight)} × ${reps}`;
  if (reps === null) return null;
  return `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
}

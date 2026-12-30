import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

/** An uploaded video as `GET /videos` lists it; only what the app shows */
export interface UploadedVideo {
  id: string;
  // As they were when the set was filmed; null for a video from an older app
  exerciseName: string | null;
  /** kg */
  weight: number | null;
  reps: number | null;
  /** Null only for one uploaded by an older version of this app, opened from its set */
  recordedAt: string | null;
}

export interface VideoPage {
  videos: UploadedVideo[];
  /** For the page after this one; null on the last */
  nextCursor: string | null;
}

/** Plays a video for 15 minutes. Never store or log it: it works for anyone who has it */
export interface PlaybackLink {
  url: string;
  expiresAt: string;
}

/** More rows than a phone or tablet shows at once, so there is always something to scroll to the next page */
const PAGE_SIZE = 30;

/** The signed-in user's uploaded set videos (ADR 0040); the API answers 403 without the `vision` flag */
@Injectable({ providedIn: 'root' })
export class VideosService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/videos`;

  /** Newest first; the first page without a cursor */
  list(cursor?: string): Observable<VideoPage> {
    return this.http.get<VideoPage>(this.apiUrl, { params: { limit: PAGE_SIZE, ...(cursor && { cursor }) } });
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }

  /** A new link each time */
  playback(id: string): Observable<PlaybackLink> {
    return this.http.get<PlaybackLink>(`${this.apiUrl}/${id}/playback`);
  }
}

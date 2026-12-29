import { Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { InfiniteScrollCustomEvent, IonicModule, ViewWillEnter } from '@ionic/angular';
import { Subscription, finalize } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { UploadedVideo, VideosService } from '../../core/videos.service';
import { WeightUnitService } from '../../core/weight-unit.service';
import { UploadedVideoPlayerService } from '../../shared/components/uploaded-video-modal/uploaded-video-player.service';
import { LargeTitleComponent } from '../../shared/ui/large-title.component';
import { TabHeaderComponent } from '../../shared/ui/tab-header.component';
import { uploadedVideoText } from '../../shared/uploaded-video-text';

const statusOf = (error: unknown) => (error instanceof HttpErrorResponse ? error.status : null);

// Gallery: the user's uploaded set videos, newest first (LB-R04f, first version)
@Component({
  selector: 'app-gallery',
  templateUrl: './gallery.page.html',
  styleUrls: ['./gallery.page.scss'],
  standalone: true,
  imports: [IonicModule, TabHeaderComponent, LargeTitleComponent],
})
export class GalleryPage implements ViewWillEnter {
  private videosService = inject(VideosService);
  private player = inject(UploadedVideoPlayerService);
  private auth = inject(AuthService);
  private units = inject(WeightUnitService);

  /** The device clock; specs replace it */
  now: () => Date = () => new Date();

  /** null until the first page has come */
  private readonly videos = signal<UploadedVideo[] | null>(null);
  private readonly nextCursor = signal<string | null>(null);
  private userId?: string;
  private request?: Subscription;

  protected readonly rows = computed(
    () => this.videos()?.map((video) => ({ video, text: uploadedVideoText(video, this.units, this.now()) })) ?? null,
  );
  protected readonly hasMore = computed(() => this.nextCursor() !== null);
  /** Why the first page didn't come */
  protected readonly problem = signal<string | null>(null);
  /** Why the page after the list didn't come */
  protected readonly moreProblem = signal<string | null>(null);
  /** The API refuses the list to a user without the `vision` flag, who can't upload videos */
  protected readonly unavailable = signal(false);

  // Runs on every visit: a video may have been uploaded meanwhile
  ionViewWillEnter() {
    const userId = this.auth.currentUser()?.id;
    if (userId !== this.userId) {
      this.userId = userId;
      this.clear();
      this.unavailable.set(false);
    }
    this.refresh();
  }

  /** The first page, in place of the whole list; the list stays until it is there */
  protected refresh() {
    this.request?.unsubscribe();
    this.problem.set(null);
    this.moreProblem.set(null);
    this.request = this.videosService.list().subscribe({
      next: ({ videos, nextCursor }) => {
        this.unavailable.set(false);
        this.videos.set(videos);
        this.nextCursor.set(nextCursor);
      },
      error: (error: unknown) => {
        if (this.refused(error)) return;
        this.problem.set(
          statusOf(error) === 0
            ? "You're offline. Your videos play once you're back online."
            : "Couldn't load your videos.",
        );
      },
    });
  }

  /** The next page, once the end of the list comes near or after it failed */
  protected loadMore(event?: Event) {
    const done = () => void (event as InfiniteScrollCustomEvent | undefined)?.target.complete();
    const cursor = this.nextCursor();
    // The first page is on its way and brings its own cursor
    if (!cursor || (this.request && !this.request.closed)) return done();
    this.moreProblem.set(null);
    this.request = this.videosService
      .list(cursor)
      .pipe(finalize(done))
      .subscribe({
        next: ({ videos, nextCursor }) => {
          this.videos.update((list) => [...(list ?? []), ...videos]);
          this.nextCursor.set(nextCursor);
        },
        error: (error: unknown) => {
          if (this.refused(error)) return;
          this.moreProblem.set(
            statusOf(error) === 0
              ? "You're offline. Older videos show up once you're back online."
              : "Couldn't load more videos.",
          );
        },
      });
  }

  protected async play(video: UploadedVideo) {
    const { gone } = await this.player.open(video);
    if (gone) this.videos.update((list) => list?.filter((v) => v.id !== video.id) ?? null);
  }

  /** Notes whether the API refused the list, and then takes the list away */
  private refused(error: unknown): boolean {
    const refused = statusOf(error) === 403;
    this.unavailable.set(refused);
    if (refused) this.clear();
    return refused;
  }

  private clear() {
    this.videos.set(null);
    this.nextCursor.set(null);
  }
}

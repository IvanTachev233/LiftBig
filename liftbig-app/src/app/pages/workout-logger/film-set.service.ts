import { Injectable, Injector, inject } from '@angular/core';
import { LoadingController, ModalController, ToastController } from '@ionic/angular';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { FilmOutcome, FilmedSet, SetClip, SetClipsService, videoIdOf } from '../../core/set-clips.service';
import { SetUploadsService } from '../../core/set-uploads.service';
import { VideoStillsService } from '../../core/video-stills.service';
import type { UploadedVideo } from '../../core/videos.service';
import { UploadedVideoPlayerService } from '../../shared/components/uploaded-video-modal/uploaded-video-player.service';
import { BottomSheetService } from '../../shared/ui/bottom-sheet.service';
import { OverflowAction, OverflowMenuService } from '../../shared/ui/overflow-menu.service';
import { VideoDeletionService } from '../../shared/video-deletion.service';
import { FilmingRulesSheetComponent } from './filming-rules-sheet.component';
import { CANNOT_PLAY, SetVideoModalComponent } from './set-video-modal.component';

export interface FilmTarget extends FilmedSet {
  /** Set number on its card, for messages */
  setNumber: number;
  exerciseName: string;
  /** Whether the user could have the clip analysed, which needs 1080p; asked just before filming */
  analysed: () => boolean;
}

/** Where a set's next video comes from; null when the user wants none now */
type Source = 'film' | 'pick' | null;

/**
 * What a set's video button does. Without a video: a choice of how to add one,
 * then the filming rules until they are accepted, then the camera or the
 * phone's videos. With one, on this phone or uploaded: a menu to watch it,
 * upload it, replace it or delete it.
 */
@Injectable({ providedIn: 'root' })
export class FilmSetService {
  private clips = inject(SetClipsService);
  private uploads = inject(SetUploadsService);
  private flags = inject(FeatureFlagsService);
  // Resolved on use, so the logger doesn't need Ionic's overlay setup to render
  private injector = inject(Injector);
  private running = false;

  /** Whether a set is being filmed, or its menu is open */
  get busy(): boolean {
    return this.running;
  }

  /** Runs the flow; a second tap while it runs does nothing */
  async open(target: FilmTarget): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const source = await this.source(target);
      if (!source || !(await this.rulesAccepted())) return;
      const outcome = await this.add(target, source);
      if (outcome.status === 'refused') {
        await this.toast(outcome.reason, true);
      } else if (outcome.status === 'linked') {
        await this.toast([this.saved(target), outcome.note].filter(Boolean).join('. '));
      }
    } finally {
      this.running = false;
    }
  }

  private source(target: FilmTarget): Promise<Source> {
    const clip = this.clips.forSet(target.setId);
    if (clip) return this.clipMenu(target, clip);
    const uploaded = this.uploads.uploadedOf(target.setId);
    return uploaded ? this.uploadedMenu(target, uploaded) : this.firstVideo(target);
  }

  private async firstVideo({ setNumber }: FilmTarget): Promise<Source> {
    // The privacy policy has to name videos chosen from the phone before every user can choose one (LB-R05d)
    if (!this.canUpload) return 'film';
    const actions: OverflowAction[] = [
      { id: 'pick', text: 'Upload from phone' },
      { id: 'film', text: 'Record video' },
    ];
    return sourceOf(await this.menu(actions, `Add a video to set ${setNumber}`));
  }

  /** The menu of a set whose video is on this phone */
  private async clipMenu(target: FilmTarget, clip: SetClip): Promise<Source> {
    const { setId, setNumber } = target;
    const title = `Video of set ${setNumber}`;
    // Made while the menu is open, for the player
    void this.injector.get(VideoStillsService).show([{ id: videoIdOf(clip), file: clip.file }]);
    const upload = this.uploads.forSet(setId)?.state;
    const uploading = upload === 'uploading';
    const replaces = !upload && !!this.uploads.uploadedOf(setId);
    const actions: OverflowAction[] = [{ id: 'watch', text: 'Watch video' }];
    // A failed upload has its Retry, or its reason, on the set's row
    if (this.canUpload && !upload) {
      const text = replaces ? 'Replace the uploaded video' : 'Upload video';
      actions.push({ id: 'upload', text: `${text} (${megabytes(clip)} MB)` });
    }
    if (!uploading) actions.push(...this.replaceActions());
    actions.push({ id: 'delete', text: 'Delete video', destructive: true });

    const action = await this.menu(actions, title);
    if (action === 'watch') await this.watch(title, clip);
    if (action === 'upload') {
      const refused = await this.uploads.add(setId, `${title}, ${target.exerciseName}`);
      if (refused) await this.toast(refused, true);
    }
    if (action === 'delete') {
      await this.injector.get(VideoDeletionService).delete(videoIdOf(clip), `The video of set ${setNumber}`);
    }
    return sourceOf(action);
  }

  /** The menu of a set whose video is only in the cloud */
  private async uploadedMenu(
    target: FilmTarget,
    { videoId, video }: { videoId: string; video?: UploadedVideo },
  ): Promise<Source> {
    const { setNumber, exerciseName, weight, reps } = target;
    const actions: OverflowAction[] = [
      { id: 'watch', text: 'Watch video' },
      ...this.replaceActions(),
      { id: 'delete', text: 'Delete video', destructive: true },
    ];
    const action = await this.menu(actions, `Video of set ${setNumber}`);
    const deletion = this.injector.get(VideoDeletionService);
    if (action === 'watch') {
      const shown = video ?? { id: videoId, exerciseName, weight: weight ?? null, reps: reps ?? null, recordedAt: null };
      const { gone } = await this.injector.get(UploadedVideoPlayerService).open(shown);
      if (gone) await deletion.forget(videoId);
    }
    if (action === 'delete') await deletion.delete(videoId, `The uploaded video of set ${setNumber}`);
    return sourceOf(action);
  }

  private get canUpload(): boolean {
    return this.uploads.available && this.flags.vision();
  }

  private replaceActions(): OverflowAction[] {
    return [
      { id: 'film', text: 'Record again' },
      ...(this.canUpload ? [{ id: 'pick', text: 'Upload another from phone' }] : []),
    ];
  }

  private menu(actions: OverflowAction[], title: string): Promise<string | null> {
    return this.injector.get(OverflowMenuService).open(actions, title);
  }

  private async add(target: FilmTarget, source: 'film' | 'pick'): Promise<FilmOutcome> {
    const set = { ...target, analysed: target.analysed() };
    if (source === 'film') return this.clips.film(set);
    const done = this.showCopying();
    return this.clips.pick(set).finally(done);
  }

  /** Behind the phone's picker, so it shows while the chosen video is copied; the picker doesn't wait for it */
  private showCopying(): () => void {
    const shown = this.injector
      .get(LoadingController)
      .create({ message: 'Getting the video…' })
      .then(async (loading) => {
        await loading.present();
        return loading;
      });
    return () => void shown.then((loading) => loading.dismiss()).catch(() => undefined);
  }

  private saved({ setId, setNumber }: FilmTarget): string {
    const saved = `Video saved for set ${setNumber}`;
    if (!this.canUpload) return saved;
    return this.uploads.uploadedOf(setId)
      ? `${saved}. It replaces the uploaded one once you upload it`
      : `${saved}. To upload it, tap the video button again`;
  }

  private async watch(title: string, clip: SetClip) {
    const { setId, file } = clip;
    const videoId = videoIdOf(clip);
    const url = await this.clips.url(setId);
    if (!url) return this.toast(CANNOT_PLAY, true);
    const still = this.injector.get(VideoStillsService).urlOf(videoId);
    const modal = await this.injector.get(ModalController).create({
      component: SetVideoModalComponent,
      componentProps: { title, url, videoId, file, ...(still ? { still } : {}) },
      // The dialog role sits in the modal's shadow DOM, which only inherits aria-label
      htmlAttributes: { 'aria-label': title },
    });
    await modal.present();
    await modal.onDidDismiss();
  }

  private async rulesAccepted(): Promise<boolean> {
    if (await this.clips.rulesAccepted()) return true;
    const { role } = await this.injector
      .get(BottomSheetService)
      .open(FilmingRulesSheetComponent, { label: 'Before you add a video' });
    if (role !== 'confirm') return false;
    await this.clips.acceptRules();
    return true;
  }

  private async toast(message: string, failed = false) {
    try {
      const toast = await this.injector.get(ToastController).create({
        message,
        duration: message.length > 40 ? 5000 : 2500,
        ...(failed ? { color: 'danger' } : {}),
      });
      await toast.present();
    } catch {
      // Nothing more to do if the toast can't be shown
    }
  }
}

const sourceOf = (action: string | null): Source => (action === 'film' || action === 'pick' ? action : null);

const megabytes = ({ sizeBytes }: SetClip) => Math.max(1, Math.round(sizeBytes / (1024 * 1024)));

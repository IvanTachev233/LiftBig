import { Injectable, Injector, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ToastController } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { ReadCacheService } from '../core/read-cache.service';
import { SetClipsService, videoIdOf } from '../core/set-clips.service';
import { SetUploadsService } from '../core/set-uploads.service';
import { VideoStillsService } from '../core/video-stills.service';
import { VideosService } from '../core/videos.service';
import { ConfirmSheetService } from './ui/confirm-sheet.component';

const OFFLINE = "You're offline. An uploaded video can be deleted once you're back online.";
const FAILED = "Couldn't delete the video. Try again.";

/** Deletes a video of a set, from its set or from the gallery, wherever the video is */
@Injectable({ providedIn: 'root' })
export class VideoDeletionService {
  private videos = inject(VideosService);
  private clips = inject(SetClipsService);
  private uploads = inject(SetUploadsService);
  private stills = inject(VideoStillsService);
  private cache = inject(ReadCacheService);
  // Resolved on use, so the logger doesn't need Ionic's overlay setup to render
  private injector = inject(Injector);

  /** Asks first. True once the video is gone; otherwise it stays, and a message says why if it couldn't be deleted */
  async delete(id: string, name = 'This video'): Promise<boolean> {
    const confirmed = await this.injector
      .get(ConfirmSheetService)
      .confirm({ title: 'Delete this video?', message: this.question(id, name), confirmLabel: 'Delete video' });
    if (!confirmed) return false;
    // Its upload may have ended while the question was open
    const clip = this.clipOf(id);
    if (clip && this.uploads.uploadedOf(clip.setId)?.videoId !== id) {
      if (!(await this.clips.remove(clip.setId))) {
        await this.toast(FAILED, 'danger');
        return false;
      }
    } else if (!(await this.deleteUploaded(id))) {
      return false;
    }
    await this.toast('Video deleted');
    return true;
  }

  /** What this phone knows of a video that the API no longer has */
  async forget(id: string): Promise<void> {
    this.cache.forgetVideo(id);
    await this.uploads.forgetVideo(id);
    await this.stills.remove([id]);
  }

  private clipOf(id: string) {
    return this.clips.mine().find((clip) => videoIdOf(clip) === id);
  }

  private question(id: string, name: string): string {
    const clip = this.clipOf(id);
    const uploaded = clip && this.uploads.uploadedOf(clip.setId);
    if (!clip || uploaded?.videoId === id) return `${name} is deleted for good.`;
    const removed = `${name} is removed from this phone`;
    if (this.uploads.forSet(clip.setId)?.state === 'uploading') return `${removed} and its upload stops.`;
    return uploaded ? `${removed}. The uploaded video stays.` : `${removed}.`;
  }

  private async deleteUploaded(id: string): Promise<boolean> {
    try {
      await firstValueFrom(this.videos.remove(id), { defaultValue: undefined });
    } catch (error) {
      const { status, code } =
        error instanceof HttpErrorResponse ? { status: error.status, code: error.error?.code } : { status: -1, code: '' };
      // Only the API's own word counts, not a gateway's 404
      if (code !== 'VIDEO_NOT_FOUND') {
        await this.toast(status === 0 ? OFFLINE : FAILED, 'danger');
        return false;
      }
    }
    await this.forget(id);
    return true;
  }

  private async toast(message: string, color?: 'danger') {
    try {
      const toast = await this.injector.get(ToastController).create({ message, duration: color ? 5000 : 2000, color });
      await toast.present();
    } catch {
      // Nothing more to do if the toast can't be shown
    }
  }
}

import { Injectable, inject } from '@angular/core';
import { OutboxService } from '../../../core/outbox.service';
import { SetClipsService, videoIdOf } from '../../../core/set-clips.service';
import { SetUploadsService } from '../../../core/set-uploads.service';

export interface VideoPlace {
  text: string;
  icon: 'cloud-upload-outline' | 'phone-portrait-outline' | 'cloud-done-outline' | 'cloud-offline-outline';
  /** On its way to the cloud right now */
  busy: boolean;
}

/** Where a video is: on this phone, on its way, or uploaded */
@Injectable({ providedIn: 'root' })
export class VideoPlaceService {
  private clips = inject(SetClipsService);
  private uploads = inject(SetUploadsService);
  private online = inject(OutboxService).online;

  of(videoId: string): VideoPlace {
    const online = this.online();
    const clip = this.clips.mine().find((c) => videoIdOf(c) === videoId);
    const state = clip ? this.uploads.forSet(clip.setId)?.state : 'uploaded';
    const phone = (text: string): VideoPlace => ({ text, icon: 'phone-portrait-outline', busy: false });
    switch (state) {
      case 'uploaded':
        // While its file is still here it plays without a connection
        return online || clip
          ? { text: 'Uploaded', icon: 'cloud-done-outline', busy: false }
          : { text: 'Uploaded · needs internet', icon: 'cloud-offline-outline', busy: false };
      case 'uploading':
        return online
          ? { text: 'Uploading', icon: 'cloud-upload-outline', busy: true }
          : phone('On this phone · uploads when online');
      case 'failed':
        return phone('On this phone · upload failed');
      default:
        return phone('On this phone');
    }
  }
}

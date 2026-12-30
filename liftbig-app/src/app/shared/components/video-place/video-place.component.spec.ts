import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OutboxService } from '../../../core/outbox.service';
import { SetClip, SetClipsService } from '../../../core/set-clips.service';
import { SetUploadsService } from '../../../core/set-uploads.service';
import { VideoPlaceComponent } from './video-place.component';

describe('VideoPlaceComponent', () => {
  let fixture: ComponentFixture<VideoPlaceComponent>;
  const clips = signal<Partial<SetClip>[]>([]);
  const state = signal<string | undefined>(undefined);
  const online = signal(true);
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    clips.set([{ videoId: 'v1', setId: 's1', file: 'a.mp4' }]);
    state.set(undefined);
    online.set(true);
    TestBed.configureTestingModule({
      imports: [VideoPlaceComponent],
      providers: [
        { provide: SetClipsService, useValue: { mine: clips } },
        { provide: SetUploadsService, useValue: { forSet: () => (state() ? { state: state() } : undefined) } },
        { provide: OutboxService, useValue: { online } },
      ],
    });
    fixture = TestBed.createComponent(VideoPlaceComponent);
    fixture.componentRef.setInput('videoId', 'v1');
  });

  for (const { upload, connected = true, onPhone = true, text, icon } of [
    { text: 'On this phone', icon: 'phone-portrait-outline' },
    { connected: false, text: 'On this phone', icon: 'phone-portrait-outline' },
    { upload: 'uploading', text: 'Uploading', icon: 'cloud-upload-outline' },
    { upload: 'uploading', connected: false, text: 'On this phone · uploads when online', icon: 'phone-portrait-outline' },
    { upload: 'failed', text: 'On this phone · upload failed', icon: 'phone-portrait-outline' },
    { upload: 'uploaded', connected: false, text: 'Uploaded', icon: 'cloud-done-outline' },
    { onPhone: false, text: 'Uploaded', icon: 'cloud-done-outline' },
    { onPhone: false, connected: false, text: 'Uploaded · needs internet', icon: 'cloud-offline-outline' },
  ] as { upload?: string; connected?: boolean; onPhone?: boolean; text: string; icon: string }[]) {
    it(`says "${text}" (${onPhone ? 'file here' : 'no file here'}, ${upload ?? 'no upload'}, ${connected ? 'online' : 'offline'})`, () => {
      if (!onPhone) clips.set([]);
      state.set(upload);
      online.set(connected);
      fixture.detectChanges();
      expect(el().textContent!.trim()).toBe(text);
      expect((el().querySelector('ion-icon') as HTMLIonIconElement).name).toBe(icon);
      expect(el().classList.contains('busy')).toBe(text === 'Uploading');
    });
  }
});

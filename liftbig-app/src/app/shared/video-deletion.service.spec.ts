import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ToastController } from '@ionic/angular';
import { of, throwError } from 'rxjs';
import { ReadCacheService } from '../core/read-cache.service';
import { SetClip, SetClipsService } from '../core/set-clips.service';
import { SetUploadsService } from '../core/set-uploads.service';
import { VideoStillsService } from '../core/video-stills.service';
import { VideosService } from '../core/videos.service';
import { ConfirmSheetService } from './ui/confirm-sheet.component';
import { VideoDeletionService } from './video-deletion.service';

describe('VideoDeletionService', () => {
  let clip: Partial<SetClip> | null;
  let upload: { state: string } | undefined;
  let uploaded: { videoId: string } | undefined;
  let clips: jasmine.SpyObj<SetClipsService>;
  let uploads: jasmine.SpyObj<SetUploadsService>;
  let videos: jasmine.SpyObj<VideosService>;
  let stills: jasmine.SpyObj<VideoStillsService>;
  let cache: jasmine.SpyObj<ReadCacheService>;
  let confirm: jasmine.Spy;
  let toast: jasmine.Spy;
  let service: VideoDeletionService;

  beforeEach(() => {
    clip = { videoId: 'v1', setId: 's1', file: 'a.mp4' };
    upload = uploaded = undefined;
    clips = jasmine.createSpyObj('SetClipsService', ['remove'], { mine: () => (clip ? [clip] : []) });
    clips.remove.and.resolveTo(true);
    uploads = jasmine.createSpyObj('SetUploadsService', ['forSet', 'uploadedOf', 'forgetVideo']);
    uploads.forSet.and.callFake(() => upload as ReturnType<SetUploadsService['forSet']>);
    uploads.uploadedOf.and.callFake(() => uploaded);
    videos = jasmine.createSpyObj('VideosService', ['remove']);
    videos.remove.and.returnValue(of(undefined));
    stills = jasmine.createSpyObj('VideoStillsService', ['remove']);
    cache = jasmine.createSpyObj('ReadCacheService', ['forgetVideo']);
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);
    toast = jasmine.createSpy('create').and.resolveTo({ present: async () => undefined });
    TestBed.configureTestingModule({
      providers: [
        { provide: SetClipsService, useValue: clips },
        { provide: SetUploadsService, useValue: uploads },
        { provide: VideosService, useValue: videos },
        { provide: VideoStillsService, useValue: stills },
        { provide: ReadCacheService, useValue: cache },
        { provide: ConfirmSheetService, useValue: { confirm } },
        { provide: ToastController, useValue: { create: toast } },
      ],
    });
    service = TestBed.inject(VideoDeletionService);
  });

  const question = () => confirm.calls.mostRecent().args[0].message as string;
  const forgotten = () => {
    expect(uploads.forgetVideo).toHaveBeenCalledOnceWith('v1');
    expect(stills.remove).toHaveBeenCalledOnceWith(['v1']);
    expect(cache.forgetVideo).toHaveBeenCalledOnceWith('v1');
  };

  it('deletes nothing unless confirmed', async () => {
    confirm.and.resolveTo(false);
    expect(await service.delete('v1')).toBeFalse();
    clip = null;
    expect(await service.delete('v1')).toBeFalse();
    expect(clips.remove).not.toHaveBeenCalled();
    expect(videos.remove).not.toHaveBeenCalled();
  });

  it('removes a video on this phone from the phone only, and says what else happens', async () => {
    expect(await service.delete('v1', 'The video of set 2')).toBeTrue();
    expect(question()).toBe('The video of set 2 is removed from this phone.');
    upload = { state: 'uploading' };
    await service.delete('v1');
    expect(question()).toBe('This video is removed from this phone and its upload stops.');
    upload = undefined;
    uploaded = { videoId: 'older' };
    await service.delete('v1');
    expect(question()).toBe('This video is removed from this phone. The uploaded video stays.');
    expect(clips.remove.calls.allArgs()).toEqual([['s1'], ['s1'], ['s1']]);
    expect(videos.remove).not.toHaveBeenCalled();
  });

  it('says that it goes for good when its upload has ended and only its file is still here', async () => {
    uploaded = { videoId: 'v1' };
    expect(await service.delete('v1')).toBeTrue();
    expect(question()).toBe('This video is deleted for good.');
    expect(videos.remove).toHaveBeenCalledOnceWith('v1');
  });

  it('says so when a video on this phone could not be deleted', async () => {
    clips.remove.and.resolveTo(false);
    expect(await service.delete('v1')).toBeFalse();
    expect(toast.calls.allArgs().map(([options]) => options.message)).toEqual(["Couldn't delete the video. Try again."]);
  });

  it('says once it is deleted', async () => {
    await service.delete('v1');
    expect(toast.calls.mostRecent().args[0].message).toBe('Video deleted');
  });

  it('deletes an uploaded video at the API, and forgets it here', async () => {
    clip = null;
    expect(await service.delete('v1')).toBeTrue();
    expect(question()).toBe('This video is deleted for good.');
    expect(videos.remove).toHaveBeenCalledOnceWith('v1');
    forgotten();
  });

  it('deletes it at the API too when its upload ended while the question was open', async () => {
    confirm.and.callFake(async () => {
      uploaded = { videoId: 'v1' };
      return true;
    });
    expect(await service.delete('v1')).toBeTrue();
    expect(videos.remove).toHaveBeenCalledOnceWith('v1');
    expect(clips.remove).not.toHaveBeenCalled();
  });

  it('counts a video that the API no longer has as deleted', async () => {
    clip = null;
    videos.remove.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 404, error: { code: 'VIDEO_NOT_FOUND' } })),
    );
    expect(await service.delete('v1')).toBeTrue();
    forgotten();
    expect(toast.calls.allArgs().map(([options]) => options.message)).toEqual(['Video deleted']);
  });

  for (const [status, text] of [
    [0, "You're offline"],
    [404, "Couldn't delete"],
    [500, "Couldn't delete"],
  ] as const) {
    it(`keeps the video after a ${status} that isn't the API's word, and says so`, async () => {
      clip = null;
      videos.remove.and.returnValue(throwError(() => new HttpErrorResponse({ status })));
      expect(await service.delete('v1')).toBeFalse();
      expect(toast.calls.mostRecent().args[0].message).toContain(text);
      expect(uploads.forgetVideo).not.toHaveBeenCalled();
    });
  }
});

import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from './auth.service';
import { fakeToken } from './auth.testing';
import { OUTBOX_PLATFORM } from './outbox.service';
import { FakeOutboxPlatform } from './outbox.testing';
import { SetClipsService } from './set-clips.service';
import { SET_RECORDER } from './set-recorder';
import { FakeSetRecorder } from './set-recorder.testing';
import { VIDEO_STILLS } from './video-stills';
import { VideoStillsService } from './video-stills.service';
import { FakeVideoStills } from './video-stills.testing';

describe('VideoStillsService', () => {
  let platform: FakeOutboxPlatform;
  let phone: FakeVideoStills;
  let recorder: FakeSetRecorder;
  let stills: VideoStillsService;

  function launch(userId = 'u1') {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        { provide: OUTBOX_PLATFORM, useValue: platform },
        { provide: SET_RECORDER, useValue: recorder },
        { provide: VIDEO_STILLS, useValue: phone },
      ],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: userId }));
    stills = TestBed.inject(VideoStillsService);
  }

  beforeEach(() => {
    platform = new FakeOutboxPlatform();
    phone = new FakeVideoStills();
    recorder = new FakeSetRecorder();
    launch();
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const film = async () => {
    const clips = TestBed.inject(SetClipsService);
    await clips.film({ setId: 's1', workoutId: 'w1', exerciseName: 'Back Squat' });
    return clips.forSet('s1')!;
  };

  it('makes a picture once, and has it after a restart', async () => {
    await stills.show([{ id: 'v1', file: 'a.mp4' }]);
    await stills.show([{ id: 'v1', file: 'a.mp4' }]);
    expect(phone.make).toHaveBeenCalledTimes(1);
    expect(stills.urlOf('v1')).toContain('v1');
    launch();
    expect(stills.urlOf('v1')).toBeUndefined();
    await stills.show([{ id: 'v1' }]);
    expect(stills.urlOf('v1')).toContain('v1');
    expect(phone.make).toHaveBeenCalledTimes(1);
  });

  it('makes none of a video without its file here until it is played', async () => {
    await stills.show([{ id: 'v1' }]);
    expect(stills.urlOf('v1')).toBeUndefined();
    await stills.keep('v1', { url: 'https://storage.example/v1' });
    expect(stills.urlOf('v1')).toContain('v1');
    await stills.keep('v1', { url: 'https://storage.example/v1' });
    expect(phone.make).toHaveBeenCalledTimes(1);
  });

  it('never stores the playback link', async () => {
    await stills.keep('v1', { url: 'https://storage.example/secret' });
    expect([...platform.data.values()].join()).not.toContain('secret');
  });

  it('goes with a video that is deleted from the phone, and stays with one that is uploaded', async () => {
    const clips = TestBed.inject(SetClipsService);
    let clip = await film();
    await stills.keep(clip.videoId!, { file: clip.file });
    await clips.removeUploaded('s1', clip.file);
    await settle();
    expect(phone.ids()).toEqual([clip.videoId!]);

    await stills.remove([clip.videoId!]);
    clip = await film();
    await stills.keep(clip.videoId!, { file: clip.file });
    await clips.remove('s1');
    await settle();
    expect(phone.ids()).toEqual([]);
    expect(stills.urlOf(clip.videoId)).toBeUndefined();
  });

  it("goes with its user's account, and leaves another user's alone", async () => {
    await stills.keep('v1', { file: 'a.mp4' });
    launch('u2');
    await film();
    await stills.keep('v2', { file: 'b.mp4' });
    await TestBed.inject(SetClipsService).forget('u2');
    await settle();
    expect(phone.ids()).toEqual(['v1']);
    await stills.keepOnly([]);
    expect(phone.ids()).toEqual(['v1']);
  });

  it('leaves no picture behind when the video is deleted while its picture is being made', async () => {
    let done!: () => void;
    phone.make.and.callFake(async (id) => {
      await new Promise<void>((resolve) => (done = resolve));
      return phone.add(id);
    });
    const kept = stills.keep('v1', { url: 'https://storage.example/v1' });
    await settle();
    await stills.remove(['v1']);
    done();
    await kept;
    expect(phone.ids()).toEqual([]);
    expect(stills.urlOf('v1')).toBeUndefined();
  });

  it('makes no picture that could not be found again to delete it', async () => {
    spyOn(platform.storage, 'set').and.rejectWith(new Error('full'));
    await stills.keep('v1', { file: 'a.mp4' });
    expect(phone.make).not.toHaveBeenCalled();
  });

  it('does nothing where the phone has none', async () => {
    phone.available = false;
    launch();
    await stills.show([{ id: 'v1', file: 'a.mp4' }]);
    await stills.keepBeforeDeletion('v1', 'a.mp4');
    expect(phone.make).not.toHaveBeenCalled();
    expect(phone.url).not.toHaveBeenCalled();
  });
});

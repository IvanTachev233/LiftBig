import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from './auth.service';
import { fakeToken } from './auth.testing';
import { OUTBOX_PLATFORM } from './outbox.service';
import { FakeOutboxPlatform } from './outbox.testing';
import { FeatureFlagsService } from './feature-flags.service';
import { CLIP_LIMITS, SetClipsService } from './set-clips.service';
import { SET_RECORDER } from './set-recorder';
import { FakeSetRecorder, recording } from './set-recorder.testing';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('SetClipsService', () => {
  let platform: FakeOutboxPlatform;
  let recorder: FakeSetRecorder;
  const set1 = { setId: 's1', workoutId: 'w1' };
  const set2 = { setId: 's2', workoutId: 'w1' };

  /** The service as a fresh app launch creates it, with `userId` signed in */
  const launch = async (userId = 'u1') => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        { provide: OUTBOX_PLATFORM, useValue: platform },
        { provide: SET_RECORDER, useValue: recorder },
      ],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: userId }));
    const clips = TestBed.inject(SetClipsService);
    await clips.start();
    return clips;
  };

  const film = (clips: SetClipsService, target: typeof set1, file: string) => {
    recorder.next = recording({ file });
    return clips.film(target);
  };

  beforeEach(() => {
    platform = new FakeOutboxPlatform();
    recorder = new FakeSetRecorder();
  });

  it('links a recorded clip to its set, and still has it after a restart', async () => {
    const clips = await launch();
    expect(await clips.film(set1)).toEqual({ status: 'linked' });
    const clip = {
      ...set1,
      videoId: jasmine.stringMatching(UUID) as never,
      file: 'clip-1.mp4',
      durationMs: 20_000,
      sizeBytes: 40 * 1024 * 1024,
      width: 1920,
      height: 1080,
      recordedAt: '2026-12-28T10:00:00.000Z',
    };
    expect(clips.forSet('s1')).toEqual(clip);
    expect(clips.forSet('s2')).toBeUndefined();

    expect((await launch()).forSet('s1')).toEqual(clip);
    expect(recorder.files).toEqual(new Set(['clip-1.mp4']));
  });

  it('keeps what the set was when it was filmed: exercise, weight in kg and reps', async () => {
    const clips = await launch();
    await clips.film({ ...set1, exerciseName: 'Back Squat', weight: 0, reps: 5 });
    const filmed = { exerciseName: 'Back Squat', weight: 0, reps: 5 };
    expect(clips.forSet('s1')).toEqual(jasmine.objectContaining(filmed));
    expect((await launch()).forSet('s1')).toEqual(jasmine.objectContaining(filmed));
  });

  it('gives every clip a video id of its own, also a second one of the same set', async () => {
    const clips = await launch();
    const ids = new Set<string | undefined>();
    for (const [target, file] of [[set1, 'a.mp4'], [set1, 'b.mp4'], [set2, 'c.mp4']] as const) {
      await film(clips, target, file);
      ids.add(clips.forSet(target.setId)?.videoId);
    }
    expect(ids.size).toBe(3);
    ids.forEach((id) => expect(id).toMatch(UUID));
  });

  describe('a new video id', () => {
    it('is stored with the clip, also with one from an older version that has none', async () => {
      const { file, durationMs, sizeBytes, recordedAt } = recording();
      platform.data.set('set-clips.u1', JSON.stringify([{ ...set1, file, durationMs, sizeBytes, recordedAt }]));
      recorder.files.add(file);
      const clips = await launch();
      expect(clips.forSet('s1')?.videoId).toBeUndefined();

      const first = await clips.newVideoId('s1', file);
      expect(first).toMatch(UUID);
      expect(clips.forSet('s1')?.videoId).toBe(first!);
      expect((await launch()).forSet('s1')?.videoId).toBe(first!);

      const second = await TestBed.inject(SetClipsService).newVideoId('s1', file);
      expect(second).toMatch(UUID);
      expect(second).not.toBe(first);
      expect(recorder.files).toEqual(new Set([file]));
    });

    it("is not given when it can't be stored, or to another clip", async () => {
      const clips = await launch();
      await clips.film(set1);
      const { videoId } = clips.forSet('s1')!;
      expect(videoId).toMatch(UUID);
      expect(await clips.newVideoId('s1', 'earlier.mp4')).toBeNull();
      platform.storage.set = () => Promise.reject(new Error('disk full'));
      expect(await clips.newVideoId('s1', 'clip-1.mp4')).toBeNull();
      expect(clips.forSet('s1')?.videoId).toBe(videoId);
    });
  });

  it("doesn't open the camera when permission is denied, and says why", async () => {
    recorder.cameraAllowed = false;
    const clips = await launch();
    const outcome = await clips.film(set1);
    expect(outcome).toEqual({ status: 'refused', reason: jasmine.stringContaining('needs the camera') as never });
    expect(recorder.record).not.toHaveBeenCalled();
    expect(clips.forSet('s1')).toBeUndefined();
  });

  describe('a clip below 1080p', () => {
    const noteOf = async (changes: Parameters<typeof recording>[0], analysed = true) => {
      const clips = await launch();
      recorder.next = recording(changes);
      const outcome = await clips.film({ ...set1, analysed });
      expect(clips.forSet('s1')).toBeDefined();
      return outcome.status === 'linked' ? outcome.note : outcome.status;
    };

    it("is kept with its size, and says that it can't be analysed", async () => {
      expect(await noteOf({ width: 1280, height: 720 })).toContain("can't be analysed");
      const clip = TestBed.inject(SetClipsService).forSet('s1');
      expect(clip).toEqual(jasmine.objectContaining({ width: 1280, height: 720 }));
    });

    it('says so beside why the recording stopped', async () => {
      const note = await noteOf({ width: 1280, height: 720, stoppedBy: 'duration' });
      expect(note).toContain('60 seconds');
      expect(note).toContain("can't be analysed");
    });

    it('says nothing when the set would not be analysed anyway', async () => {
      expect(await noteOf({ width: 1280, height: 720 }, false)).toBeUndefined();
    });

    it("is not one whose size couldn't be read: it's kept without a claim", async () => {
      expect(await noteOf({ width: undefined, height: undefined })).toBeUndefined();
      expect(await noteOf({ width: 0, height: 0 })).toBeUndefined();
    });

    it('is not one filmed at 1080p, either way up', async () => {
      expect(await noteOf({ width: 1920, height: 1080 })).toBeUndefined();
      expect(await noteOf({ width: 1080, height: 1920 })).toBeUndefined();
    });
  });

  it('asks the recorder to stop short of the limits', async () => {
    await (await launch()).film(set1);
    const { maxDurationMs, maxSizeBytes } = recorder.record.calls.mostRecent().args[0];
    expect(maxDurationMs).toBeLessThan(CLIP_LIMITS.durationMs);
    expect(maxDurationMs).toBeGreaterThanOrEqual(59_000);
    expect(maxSizeBytes).toBeLessThan(CLIP_LIMITS.sizeBytes);
    expect(maxSizeBytes).toBeGreaterThan(190 * 1024 * 1024);
  });

  it('refuses a clip longer than 60 seconds with the reason and deletes it', async () => {
    const clips = await launch();
    recorder.next = recording({ durationMs: CLIP_LIMITS.durationMs + 1 });
    expect(await clips.film(set1)).toEqual({
      status: 'refused',
      reason: jasmine.stringContaining('60 seconds') as never,
    });
    expect(clips.forSet('s1')).toBeUndefined();
    expect(recorder.files.size).toBe(0);
  });

  it('refuses a clip larger than 200 MB with the reason and deletes it', async () => {
    const clips = await launch();
    recorder.next = recording({ sizeBytes: CLIP_LIMITS.sizeBytes + 1 });
    expect(await clips.film(set1)).toEqual({
      status: 'refused',
      reason: jasmine.stringContaining('200 MB') as never,
    });
    expect(clips.forSet('s1')).toBeUndefined();
    expect(recorder.files.size).toBe(0);
  });

  it('keeps a clip exactly at the limits', async () => {
    const clips = await launch();
    recorder.next = recording(CLIP_LIMITS);
    expect((await clips.film(set1)).status).toBe('linked');
  });

  it('keeps a clip the recorder stopped by itself, and says why it stopped', async () => {
    const clips = await launch();
    const noteOf = async (stoppedBy: 'duration' | 'size' | 'interrupted') => {
      recorder.next = recording({ stoppedBy });
      const outcome = await clips.film(set1);
      return outcome.status === 'linked' ? outcome.note : outcome.status;
    };
    expect(await noteOf('duration')).toContain('60 seconds');
    expect(await noteOf('size')).toContain('200 MB');
    expect(await noteOf('interrupted')).toContain('left the screen');
  });

  it('changes nothing when the camera is closed without filming', async () => {
    const clips = await launch();
    recorder.next = null;
    expect(await clips.film(set1)).toEqual({ status: 'cancelled' });
    expect(clips.forSet('s1')).toBeUndefined();
  });

  it("says what went wrong when the phone can't film", async () => {
    const clips = await launch();
    const reasonFor = async (code: string) => {
      recorder.next = { code };
      const outcome = await clips.film(set1);
      return outcome.status === 'refused' ? outcome.reason : outcome.status;
    };
    expect(await reasonFor('NO_SPACE')).toContain('space');
    expect(await reasonFor('FAILED')).toContain("Couldn't film");
  });

  it('keeps one clip per set: a new one replaces the old file, a failed one leaves it', async () => {
    const clips = await launch();
    await film(clips, set1, 'old.mp4');
    recorder.next = recording({ file: 'long.mp4', durationMs: 61_000 });
    await clips.film(set1);
    expect(clips.forSet('s1')?.file).toBe('old.mp4');
    expect(recorder.files).toEqual(new Set(['old.mp4']));

    await film(clips, set1, 'new.mp4');
    expect(clips.forSet('s1')?.file).toBe('new.mp4');
    expect(recorder.files).toEqual(new Set(['new.mp4']));
  });

  it('refuses and deletes a clip whose link could not be stored', async () => {
    const clips = await launch();
    await film(clips, set1, 'old.mp4');
    platform.storage.set = () => Promise.reject(new Error('disk full'));
    expect((await film(clips, set1, 'new.mp4')).status).toBe('refused');
    expect(clips.forSet('s1')?.file).toBe('old.mp4');
    expect(recorder.files).toEqual(new Set(['old.mp4']));
  });

  it('removes the clip of a removed set and keeps those of other sets and workouts', async () => {
    const clips = await launch();
    await film(clips, set1, 'a.mp4');
    await film(clips, set2, 'b.mp4');
    await film(clips, { setId: 's9', workoutId: 'w9' }, 'c.mp4');
    await clips.keepSets('w1', ['s2']);
    expect(recorder.files).toEqual(new Set(['b.mp4', 'c.mp4']));
    await clips.remove('s2');
    expect(recorder.files).toEqual(new Set(['c.mp4']));
    expect((await launch()).forSet('s2')).toBeUndefined();
  });

  it('removes the clips of the sets the user removed, and of no other set that is missing', async () => {
    const clips = await launch();
    await film(clips, set1, 'a.mp4');
    await film(clips, set2, 'b.mp4');
    await clips.removeSets(['s1', 's7']);
    expect(recorder.files).toEqual(new Set(['b.mp4']));
    expect((await launch()).forSet('s1')).toBeUndefined();
    expect(TestBed.inject(SetClipsService).forSet('s2')).toBeDefined();
  });

  it("counts the signed-in user's videos of a workout", async () => {
    const clips = await launch();
    expect(clips.countForWorkout('w1')).toBe(0);
    await film(clips, set1, 'a.mp4');
    await film(clips, set2, 'b.mp4');
    await film(clips, { setId: 's9', workoutId: 'w9' }, 'c.mp4');
    expect(clips.countForWorkout('w1')).toBe(2);
    expect((await launch('u2')).countForWorkout('w1')).toBe(0);
  });

  it("deletes files with no link on start, but never another user's clips", async () => {
    await film(await launch('u1'), set1, 'mine.mp4');
    recorder.files.add('left-by-a-crash.mp4');
    const other = await launch('u2');
    expect(recorder.files).toEqual(new Set(['mine.mp4']));
    expect(other.forSet('s1')).toBeUndefined();
  });

  it("deletes no files and films nothing while the stored links can't be read", async () => {
    await film(await launch(), set1, 'mine.mp4');
    const keys = platform.storage.keys;
    platform.storage.keys = () => Promise.reject(new Error('blocked'));
    const clips = await launch();
    expect((await clips.film(set2)).status).toBe('refused');
    expect(recorder.record).toHaveBeenCalledTimes(1);
    expect(recorder.files).toEqual(new Set(['mine.mp4']));

    platform.storage.keys = keys;
    await film(clips, set2, 'second.mp4');
    expect(clips.forSet('s1')?.file).toBe('mine.mp4');
    expect(clips.forSet('s2')?.file).toBe('second.mp4');
  });

  it("forgets a deleted account's clips, files and rules", async () => {
    await film(await launch('u2'), set2, 'other.mp4');
    const clips = await launch('u1');
    await clips.acceptRules();
    await film(clips, set1, 'mine.mp4');
    await clips.forget('u1');
    expect(clips.forSet('s1')).toBeUndefined();
    expect(recorder.files).toEqual(new Set(['other.mp4']));
    expect([...platform.data.keys()].filter((k) => k.includes('u1'))).toEqual([]);
  });

  it('remembers per user that the filming rules were accepted', async () => {
    const clips = await launch('u1');
    expect(await clips.rulesAccepted()).toBeFalse();
    await clips.acceptRules();
    expect(await clips.rulesAccepted()).toBeTrue();
    expect(await (await launch('u1')).rulesAccepted()).toBeTrue();
    expect(await (await launch('u2')).rulesAccepted()).toBeFalse();
  });

  it('shows the filming rules again to a user who accepted an earlier wording', async () => {
    for (const accepted of ['2026-12-29.2', '2026-12-29.2+analysis', '2026-12-29.3', '2026-12-29.3+analysis']) {
      platform.data.set('filming-rules.u1', accepted);
      expect(await (await launch()).rulesAccepted()).toBeFalse();
    }
  });

  it('shows the filming rules again once analysis is switched on for the user', async () => {
    const clips = await launch();
    await clips.acceptRules();
    TestBed.inject(FeatureFlagsService).apply('u1', { vision: true });
    expect(await clips.rulesAccepted()).toBeFalse();
    await clips.acceptRules();
    expect(await clips.rulesAccepted()).toBeTrue();
    TestBed.inject(FeatureFlagsService).apply('u1', { vision: false });
    expect(await clips.rulesAccepted()).toBeTrue();
  });
});

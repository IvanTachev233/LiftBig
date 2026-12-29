import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from './auth.service';
import { fakeToken } from './auth.testing';
import { FeatureFlagsService } from './feature-flags.service';
import { OUTBOX_PLATFORM } from './outbox.service';
import { FakeOutboxPlatform } from './outbox.testing';

describe('FeatureFlagsService', () => {
  let platform: FakeOutboxPlatform;

  /** The service as a fresh app launch creates it, with `userId` signed in */
  const launch = async (userId = 'u1') => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), { provide: OUTBOX_PLATFORM, useValue: platform }],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: userId }));
    const flags = TestBed.inject(FeatureFlagsService);
    await flags.start();
    return flags;
  };

  /** The app stays open long enough for the answer to be stored */
  const applyAndStore = async (flags: FeatureFlagsService) => {
    flags.apply('u1', { vision: true });
    await new Promise((resolve) => setTimeout(resolve));
  };

  beforeEach(() => (platform = new FakeOutboxPlatform()));

  it('is off until a payload turns it on', async () => {
    const flags = await launch();
    expect(flags.vision()).toBeFalse();
    flags.apply('u1', { vision: true });
    expect(flags.vision()).toBeTrue();
  });

  it('goes off again with a payload that says so, or one with no flags', async () => {
    const flags = await launch();
    flags.apply('u1', { vision: true });
    flags.apply('u1', { vision: false });
    expect(flags.vision()).toBeFalse();
    flags.apply('u1', { vision: true });
    flags.apply('u1', undefined);
    expect(flags.vision()).toBeFalse();
  });

  it('remembers the last answer for a start without a connection, for that user only', async () => {
    await applyAndStore(await launch());
    expect((await launch()).vision()).toBeTrue();
    expect((await launch('u2')).vision()).toBeFalse();
  });

  it('keeps an answer that came before the stored one was read', async () => {
    await applyAndStore(await launch());
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), { provide: OUTBOX_PLATFORM, useValue: platform }],
    });
    TestBed.inject(AuthService).setSession(fakeToken('CLIENT', { id: 'u1' }));
    const flags = TestBed.inject(FeatureFlagsService);
    flags.apply('u1', { vision: false });
    await flags.start();
    expect(flags.vision()).toBeFalse();
  });

  it('is off and forgotten once the account is deleted', async () => {
    const flags = await launch();
    flags.apply('u1', { vision: true });
    await flags.forget('u1');
    expect(flags.vision()).toBeFalse();
    expect([...platform.data.keys()].filter((k) => k.includes('u1'))).toEqual([]);
  });
});

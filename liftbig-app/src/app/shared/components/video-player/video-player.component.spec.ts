import { ComponentFixture, TestBed } from '@angular/core/testing';
import { UNEVEN } from './video-frames.fixture';
import { VideoPictures } from './video-pictures';
import { pictureFile } from './video-pictures.testing';
import { VideoPlayerComponent } from './video-player.component';

describe('VideoPlayerComponent', () => {
  let fixture: ComponentFixture<VideoPlayerComponent>;
  let failures: { progressed: boolean }[];
  const video = () => fixture.nativeElement.querySelector('video') as HTMLVideoElement;
  const fire = (...types: string[]) => types.forEach((type) => video().dispatchEvent(new Event(type)));
  /** The element's place and whether it is paused, which only a real file would move */
  const at = (currentTime: number, paused: boolean) => {
    Object.defineProperty(video(), 'currentTime', { value: currentTime, writable: true, configurable: true });
    Object.defineProperty(video(), 'paused', { value: paused, configurable: true });
  };
  const show = (url: string) => {
    fixture.componentRef.setInput('url', url);
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [VideoPlayerComponent] });
    fixture = TestBed.createComponent(VideoPlayerComponent);
    fixture.componentRef.setInput('label', 'Snatch, 75 kg × 2');
    failures = [];
    fixture.componentInstance.failed.subscribe((failure) => failures.push(failure));
    show('data:video/mp4;base64,AAAA');
  });

  it('plays in the page without sound, with its own controls and a name', () => {
    expect(video().getAttribute('src')).toBe('data:video/mp4;base64,AAAA');
    expect(video().controls).toBeFalse();
    expect(video().muted).toBeTrue();
    expect(video().hasAttribute('playsinline')).toBeTrue();
    expect(video().getAttribute('aria-label')).toBe('Snatch, 75 kg × 2');
  });

  it('tells a video that never played from one that broke off', () => {
    fire('error');
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, false);
    fire('timeupdate', 'error');
    expect(failures).toEqual([{ progressed: false }, { progressed: true }]);
  });

  it('goes on where it broke off once it gets a new link', () => {
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, false);
    fire('timeupdate', 'error');

    show('data:video/mp4;base64,BBBB');
    at(0, true);
    const pause = spyOn(video(), 'pause');
    fire('loadstart', 'loadedmetadata');
    expect(video().currentTime).toBe(7);
    expect(pause).not.toHaveBeenCalled();

    // The same place again is no progress, so a broken file can't go round for ever
    fire('timeupdate', 'error');
    expect(failures.pop()).toEqual({ progressed: false });
  });

  it('stays paused on a new link if it was paused', () => {
    fire('loadstart', 'loadedmetadata', 'playing');
    at(7, true);
    fire('error');

    show('data:video/mp4;base64,BBBB');
    at(0, true);
    const pause = spyOn(video(), 'pause');
    fire('loadstart', 'loadedmetadata');
    expect(video().currentTime).toBe(7);
    expect(pause).toHaveBeenCalled();
  });

  it('shows the still until the video has loaded, and nothing without one', () => {
    // Android would show a play sign of its own
    expect(video().poster).toMatch(/^data:image/);
    fixture.componentRef.setInput('still', 'http://localhost/stills/v1.jpg');
    fixture.detectChanges();
    expect(video().poster).toBe('http://localhost/stills/v1.jpg');
  });

  it('says that it loads until it can play', () => {
    const loading = () => fixture.nativeElement.querySelector('[aria-label="Loading video"]');
    fire('loadstart');
    fixture.detectChanges();
    expect(loading()).not.toBeNull();
    fire('canplay');
    fixture.detectChanges();
    expect(loading()).toBeNull();
  });

  it('waits for an address with the still', () => {
    fixture = TestBed.createComponent(VideoPlayerComponent);
    fixture.componentRef.setInput('label', 'Snatch');
    fixture.componentRef.setInput('still', 'http://localhost/stills/v1.jpg');
    fixture.componentRef.setInput('url', null);
    fixture.detectChanges();
    expect(video().hasAttribute('src')).toBeFalse();
    expect(video().poster).toBe('http://localhost/stills/v1.jpg');
    expect(fixture.nativeElement.querySelector('[aria-label="Loading video"]')).not.toBeNull();
  });

  it('keeps the sound as the user left it on a new link', () => {
    video().muted = false;
    show('data:video/mp4;base64,BBBB');
    expect(video().muted).toBeFalse();
  });

  it('pauses when the app leaves the screen, and only then', () => {
    const pause = spyOn(video(), 'pause');
    const hidden = spyOnProperty(document, 'hidden').and.returnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).not.toHaveBeenCalled();
    hidden.and.returnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops and lets go of the video when it closes', () => {
    const player = video();
    const pause = spyOn(player, 'pause');
    fixture.destroy();
    expect(pause).toHaveBeenCalled();
    expect(player.hasAttribute('src')).toBeFalse();
  });

  describe('controls', () => {
    const button = (name: string) =>
      fixture.nativeElement.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
    const speed = () => fixture.nativeElement.querySelector('input[type="range"]') as HTMLInputElement;
    const timeline = () => fixture.nativeElement.querySelector('[role="slider"]') as HTMLElement;
    const time = () => (fixture.nativeElement.querySelector('.time') as HTMLElement).textContent!.trim();
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (true_: () => boolean, what: string) => {
      for (let tries = 0; !true_(); tries++) {
        if (tries > 150) throw new Error(`Never happened: ${what}`);
        await wait(20);
        fixture.detectChanges();
      }
    };
    const setSpeed = (value: string) => {
      speed().value = value;
      speed().dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const givePictures = async () => {
      fixture.componentRef.setInput('pictures', await VideoPictures.open(await pictureFile(UNEVEN.frames)));
      fixture.detectChanges();
    };
    /** A real video, stopped at its start */
    const open = async () => {
      fixture.nativeElement.style.width = '320px';
      document.body.append(fixture.nativeElement);
      show(UNEVEN.url);
      // Until the player has heard that it loaded, it would still start it after the pause
      await until(() => video().readyState >= 2 && !button('Forward 1 frame').disabled, 'the video loads');
      video().pause();
      video().currentTime = 0;
      await until(() => !video().seeking && !!button('Play') && time().startsWith('0:00.00'), 'it is at its start');
    };
    const drag = (to: number) => {
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      timeline().scrollLeft = to;
      timeline().dispatchEvent(new Event('scroll'));
    };

    it('has a name on every control, and waits for the video before they work', () => {
      const names = ['Back 5 frames', 'Back 1 frame', 'Play', 'Forward 1 frame', 'Forward 5 frames', 'Turn sound on'];
      names.forEach((name) => expect(button(name)).withContext(name).not.toBeNull());
      expect(button('Forward 1 frame').disabled).toBeTrue();
      expect(speed().getAttribute('aria-label')).toBe('Speed');
      expect(timeline().getAttribute('aria-label')).toBe('Position in the video');
    });

    it('goes 1 and 5 frames forward and back', async () => {
      await open();
      button('Forward 5 frames').click();
      await until(() => time().startsWith('0:00.17'), '5 frames forward');
      button('Forward 1 frame').click();
      await until(() => time().startsWith('0:00.20'), '1 frame forward');
      button('Back 5 frames').click();
      await until(() => time().startsWith('0:00.03'), '5 frames back');
      button('Back 1 frame').click();
      await until(() => time().startsWith('0:00.00'), '1 frame back');
      expect(video().paused).toBeTrue();
    });

    it('pauses a playing video for a step', async () => {
      await open();
      button('Play').click();
      await until(() => !!button('Pause') && video().currentTime > 0.1, 'it plays');
      button('Forward 1 frame').click();
      await until(() => !!button('Play'), 'it is paused');
      expect(video().paused).toBeTrue();
      expect(video().currentTime).toBeLessThan(1.9);
    });

    it('plays and pauses with its button and with a tap on the picture', async () => {
      await open();
      button('Play').click();
      await until(() => !video().paused && !!button('Pause'), 'it plays');
      video().click();
      await until(() => video().paused && !!button('Play'), 'it is paused');
    });

    it('moves the video with the timeline, and the timeline with the video', async () => {
      await open();
      // Into the frame that begins at 1.2
      drag(122);
      await until(() => time().startsWith('0:01.22'), 'the clock is where the timeline is');
      expect(video().currentTime).toBeCloseTo(1.22, 2);
      expect(timeline().getAttribute('aria-valuetext')).toBe('1.2 of 2 seconds');
      expect(timeline().scrollLeft).toBeCloseTo(122, 0);

      button('Forward 5 frames').click();
      // Over the missing frame at 1.33
      await until(() => time().startsWith('0:01.40'), '5 frames forward');
      expect(timeline().scrollLeft).toBeCloseTo(140, 0);
    });

    it('stays as wide as the screen, however long the video is', async () => {
      const screen = document.createElement('div');
      // As the uploaded video's screen lays it out
      screen.style.cssText = 'display: grid; place-items: center; width: 150px; height: 500px';
      document.body.append(screen);
      await open();
      fixture.nativeElement.style.width = '100%';
      screen.append(fixture.nativeElement);
      expect(fixture.nativeElement.getBoundingClientRect().width).toBe(150);
      screen.remove();
    });

    it('shows the time of the frame it was paused on', async () => {
      await open();
      button('Play').click();
      let last = 0;
      const watch = () =>
        video().requestVideoFrameCallback((_now, { mediaTime }) => {
          last = mediaTime;
          watch();
        });
      watch();
      // Between two updates of the clock
      await until(() => last > 0.45, 'it plays');
      video().pause();
      await wait(100);
      fixture.detectChanges();
      expect(time()).toContain(`0:0${last.toFixed(2)} `);
    });

    it('follows the finger from a step that is still under way', async () => {
      await open();
      button('Forward 5 frames').click();
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      // The finger is down; the picture still changes before it moves
      await wait(150);
      timeline().scrollLeft = 122;
      timeline().dispatchEvent(new Event('scroll'));
      await until(() => time().startsWith('0:01.22'), 'the clock is where the timeline is');
      expect(video().currentTime).toBeCloseTo(1.22, 2);
      expect(timeline().scrollLeft).toBeCloseTo(122, 0);
    });

    it('follows the finger from a playing video', async () => {
      await open();
      button('Play').click();
      await until(() => video().currentTime > 0.2, 'it plays');
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await wait(150);
      timeline().scrollLeft = 122;
      timeline().dispatchEvent(new Event('scroll'));
      await until(() => time().startsWith('0:01.22'), 'the clock is where the timeline is');
      expect(video().currentTime).toBeCloseTo(1.22, 2);
    });

    it("doesn't move the video when the timeline is only touched", async () => {
      await open();
      button('Forward 5 frames').click();
      await until(() => time().startsWith('0:00.17'), '5 frames forward');
      await wait(100);
      const before = video().currentTime;
      // The last movement the player made itself is only reported now
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      timeline().dispatchEvent(new Event('scroll'));
      await wait(100);
      expect(video().currentTime).toBe(before);
    });

    it('stops a step when the app leaves the screen', async () => {
      await open();
      button('Forward 5 frames').click();
      spyOnProperty(document, 'hidden').and.returnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      const at = video().currentTime;
      await wait(150);
      expect(video().currentTime).toBe(at);
    });

    it('stays paused on a new link if it was paused before it ever played', () => {
      Object.defineProperty(video(), 'duration', { value: 2, configurable: true });
      fire('loadstart', 'loadedmetadata');
      fixture.detectChanges();
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      at(0.4, true);
      fire('error');
      show('data:video/mp4;base64,BBBB');
      at(0, true);
      const pause = spyOn(video(), 'pause');
      fire('loadstart', 'loadedmetadata');
      expect(pause).toHaveBeenCalled();
    });

    it('counts a step as progress, however short', async () => {
      await open();
      button('Forward 1 frame').click();
      await until(() => time().startsWith('0:00.03'), '1 frame forward');
      fire('error');
      expect(failures.pop()).toEqual({ progressed: true });
    });

    it('still plays a video that gives no length', () => {
      Object.defineProperty(video(), 'duration', { value: Infinity, configurable: true });
      fire('loadstart', 'loadedmetadata');
      expect(() => fixture.detectChanges()).not.toThrow();
      expect(button('Play').disabled).toBeFalse();
      expect(button('Forward 1 frame').disabled).toBeTrue();
      const pause = spyOn(video(), 'pause');
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      timeline().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      expect(pause).not.toHaveBeenCalled();
    });

    it('stops saying that it loads once it could play', () => {
      const loading = () => fixture.nativeElement.querySelector('[aria-label="Loading video"]');
      fire('waiting');
      fixture.detectChanges();
      expect(loading()).not.toBeNull();
      fire('pause', 'canplay');
      fixture.detectChanges();
      expect(loading()).toBeNull();
    });

    it('pauses a playing video when the timeline is touched', async () => {
      await open();
      button('Play').click();
      await until(() => !video().paused, 'it plays');
      timeline().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      expect(video().paused).toBeTrue();
    });

    it("doesn't take the timeline's own movement for a drag", async () => {
      await open();
      timeline().scrollLeft = 150;
      timeline().dispatchEvent(new Event('scroll'));
      await wait(100);
      expect(video().currentTime).toBe(0);
    });

    it('moves a second at a time with the arrow keys, and to either end', async () => {
      await open();
      const press = (key: string) => timeline().dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
      press('ArrowRight');
      await until(() => time().startsWith('0:01.00'), 'a second on');
      press('ArrowLeft');
      await until(() => time().startsWith('0:00.00'), 'a second back');
      // Quick presses add up
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) {
        press(key);
        fixture.detectChanges();
      }
      await until(() => time().startsWith('0:01.00'), 'two on and one back');
      press('End');
      await until(() => time().startsWith('0:01.97'), 'the last frame');
      press('End');
      await until(() => time().startsWith('0:01.97'), 'still the last frame');
      press('Home');
      await until(() => time().startsWith('0:00.00'), 'the start');
      expect(press('Tab')).toBeTrue();
      expect(press('Home')).toBeFalse();
    });

    it('plays at every speed from 1x to 0.1x', async () => {
      await open();
      expect([speed().min, speed().max, speed().step, speed().value]).toEqual(['0.1', '1', '0.1', '1']);
      for (let tenths = 10; tenths >= 1; tenths--) {
        setSpeed(String(tenths / 10));
        expect(video().playbackRate).toBeCloseTo(tenths / 10, 5);
      }
      expect(speed().getAttribute('aria-valuetext')).toBe('0.1x');
      button('Play').click();
      await until(() => video().currentTime > 0, 'it plays');
      const from = video().currentTime;
      await wait(1000);
      expect(video().currentTime - from).toBeGreaterThan(0.05);
      // Far from a second, also when the machine stalls
      expect(video().currentTime - from).toBeLessThan(0.5);
    });

    it('keeps the place, the speed and the pause on a new link', async () => {
      await open();
      setSpeed('0.3');
      drag(100);
      await until(() => Math.abs(video().currentTime - 1) < 0.02, 'the drag has ended');
      fire('error');
      show(UNEVEN.url + '#2');
      await until(() => video().readyState >= 2 && !video().seeking && time().startsWith('0:01.00'), 'it is back');
      expect(video().paused).toBeTrue();
      expect(video().playbackRate).toBeCloseTo(0.3, 5);
      expect(timeline().scrollLeft).toBeCloseTo(100, 0);
    });

    describe('dragging with small pictures', () => {
      const pictures = () => fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
      it('shows them at once, and the video itself where the drag ends', async () => {
        await open();
        await givePictures();
        const before = video().currentTime;
        for (const to of [60, 90, 122]) {
          drag(to);
          await wait(40);
          fixture.detectChanges();
          expect(pictures().hidden).withContext(`at ${to}`).toBeFalse();
          expect(video().currentTime).withContext(`at ${to}`).toBe(before);
        }
        await until(() => pictures().hidden, 'the video took over');
        expect(video().currentTime).toBeCloseTo(1.22, 2);
        expect(time()).toContain('0:01.22');
      }, 20_000);

      it('has one from the first drag on, also where the video never was', async () => {
        await open();
        await givePictures();
        drag(190);
        await until(() => !pictures().hidden, 'a picture shows');
        expect(video().currentTime).toBe(0);
      });

      it("doesn't say that it loads while one shows", async () => {
        const loading = () => fixture.nativeElement.querySelector('[aria-label="Loading video"]');
        await open();
        await givePictures();
        drag(60);
        await until(() => !pictures().hidden, 'a picture shows');
        fire('seeking', 'waiting');
        fixture.detectChanges();
        expect(loading()).toBeNull();
        await until(() => pictures().hidden, 'the video took over');
        fire('waiting');
        fixture.detectChanges();
        expect(loading()).not.toBeNull();
      });

      it('moves the video itself without them', async () => {
        await open();
        drag(122);
        await until(() => Math.abs(video().currentTime - 1.22) < 0.01, 'the video is there');
        expect(pictures().hidden).toBeTrue();
      });

      it('goes 5 frames in one jump where the video was never played', async () => {
        await open();
        await givePictures();
        drag(122);
        await until(() => !pictures().hidden, 'a picture shows');
        await until(() => pictures().hidden && !video().seeking, 'the video took over');
        let jumps = 0;
        video().addEventListener('seeking', () => jumps++);
        button('Forward 5 frames').click();
        await until(() => time().startsWith('0:01.40'), '5 frames forward');
        expect(jumps).toBe(1);
        button('Back 5 frames').click();
        await until(() => time().startsWith('0:01.20'), '5 frames back');
        expect(jumps).toBe(2);
      }, 20_000);

      it('steps and plays from where the drag was, however soon', async () => {
        await open();
        await givePictures();
        drag(122);
        button('Forward 5 frames').click();
        await until(() => time().startsWith('0:01.40'), '5 frames forward');
        expect(pictures().hidden).toBeTrue();

        drag(50);
        button('Play').click();
        await until(() => !video().paused && video().currentTime > 0.5, 'it plays');
        expect(video().currentTime).toBeLessThan(1.2);
        await until(() => pictures().hidden, 'the video shows');
      }, 20_000);
    });

    it('goes on in the same place when the file takes over from the link', async () => {
      await open();
      drag(100);
      await until(() => Math.abs(video().currentTime - 1) < 0.02, 'the drag has ended');
      show(UNEVEN.url + '#2');
      // The finger is still down, and the timeline stays with it
      timeline().scrollLeft = 122;
      timeline().dispatchEvent(new Event('scroll'));
      await until(() => video().readyState >= 2 && Math.abs(video().currentTime - 1.22) < 0.02, 'it is there');
      expect(video().paused).toBeTrue();
      await wait(200);
      expect(timeline().scrollLeft).toBeCloseTo(122, 0);
      timeline().scrollLeft = 40;
      timeline().dispatchEvent(new Event('scroll'));
      await until(() => time().startsWith('0:00.40'), 'it still follows the finger');
      expect(failures).toEqual([]);
    });

    describe('while the file takes over from the link', () => {
      const there = () =>
        until(() => video().readyState >= 2 && !video().seeking && !!fixture.nativeElement.querySelector('canvas[hidden]'), 'the file is there');

      it('pauses when asked to', async () => {
        await open();
        button('Play').click();
        await until(() => video().currentTime > 0.3, 'it plays');
        show(UNEVEN.url + '#2');
        button('Pause').click();
        fixture.detectChanges();
        expect(button('Play')).not.toBeNull();
        await there();
        await wait(300);
        expect(video().paused).toBeTrue();
      });

      it('stays paused when the app leaves the screen', async () => {
        await open();
        button('Play').click();
        await until(() => video().currentTime > 0.3, 'it plays');
        show(UNEVEN.url + '#2');
        const hidden = spyOnProperty(document, 'hidden').and.returnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        hidden.and.returnValue(false);
        await there();
        await wait(300);
        expect(video().paused).toBeTrue();
      });

      it('plays from where the user dragged to', async () => {
        await open();
        drag(100);
        await until(() => Math.abs(video().currentTime - 1) < 0.02, 'the drag has ended');
        show(UNEVEN.url + '#2');
        drag(40);
        button('Play').click();
        await until(() => !video().paused && video().readyState >= 2 && video().currentTime > 0.4, 'it plays');
        expect(video().currentTime).toBeLessThan(0.95);
      });

      it('makes the steps asked for once it is there', async () => {
        await open();
        drag(100);
        await until(() => Math.abs(video().currentTime - 1) < 0.02, 'the drag has ended');
        show(UNEVEN.url + '#2');
        button('Forward 1 frame').click();
        button('Forward 1 frame').click();
        await until(() => time().startsWith('0:01.07'), '2 frames forward');
      });
    });

    it('shows the video again when nothing is left to step to after a drag', async () => {
      await open();
      await givePictures();
      const cover = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
      await until(() => (drag(199), !cover.hidden), 'a picture shows');
      await until(() => cover.hidden && !video().seeking, 'the video took over');
      timeline().dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
      await wait(300);
      drag(195);
      drag(200);
      button('Forward 1 frame').click();
      await wait(1200);
      fixture.detectChanges();
      expect(cover.hidden).toBeTrue();
    }, 20_000);

    it('plays on when the file takes over from the link', async () => {
      await open();
      button('Play').click();
      await until(() => video().currentTime > 0.5, 'it plays');
      show(UNEVEN.url + '#2');
      await until(() => video().readyState >= 2 && !video().paused && !video().seeking, 'it plays again');
      expect(video().currentTime).toBeGreaterThan(0.45);
    });

    // The browser's autoplay waits until the video can be seen
    it('plays on from the file when it is scrolled out of view', async () => {
      await open();
      fixture.nativeElement.style.marginTop = '5000px';
      button('Play').click();
      await until(() => video().currentTime > 0.5, 'it plays');
      show(UNEVEN.url + '#2');
      await until(() => video().readyState >= 2 && !video().paused && !video().seeking, 'it plays again');
    });

    it('turns the sound on and off', () => {
      button('Turn sound on').click();
      fixture.detectChanges();
      expect(video().muted).toBeFalse();
      button('Turn sound off').click();
      fixture.detectChanges();
      expect(video().muted).toBeTrue();
    });
  });
});

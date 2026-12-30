import { Component, ElementRef, NgZone, OnInit, computed, inject, input, output, viewChild } from '@angular/core';

const PX_PER_S = 100;
const KEY_S = 1;
const PAGE_S = 5;

/**
 * A strip with time marks that is dragged sideways under a fixed line, which
 * is the place in the video. It scrolls like any list, so a flick runs on.
 */
@Component({
  selector: 'app-video-timeline',
  template: `
    <div
      #strip
      class="strip"
      role="slider"
      tabindex="0"
      aria-label="Position in the video"
      aria-valuemin="0"
      [attr.aria-disabled]="!duration()"
      [attr.aria-valuemax]="duration()"
      [attr.aria-valuenow]="time()"
      [attr.aria-valuetext]="words()"
      (pointerdown)="grab()"
      (wheel)="grab()"
      (keydown)="onKey($event)"
    >
      <div class="marks" [style.width.px]="duration() * pxPerSecond">
        @for (second of seconds(); track second) {
          <span class="num" [style.left.px]="second * pxPerSecond">{{ second }}s</span>
        }
      </div>
    </div>
  `,
  styles: `
    :host {
      position: relative;
      display: block;

      // The place in the video
      &::after {
        position: absolute;
        inset: 0 auto 0 calc(50% - 1px);
        width: 2px;
        border-radius: 1px;
        background: var(--accent-text);
        content: '';
        pointer-events: none;
      }
    }

    .strip {
      display: flex;
      height: 48px;
      overflow: auto hidden;
      overscroll-behavior-x: contain;
      scrollbar-width: none;
      background: var(--surface);

      &:focus-visible {
        outline: 2px solid var(--accent-text);
        outline-offset: -2px;
      }

      // Room for both ends to reach the line
      &::before,
      &::after {
        flex: 0 0 50%;
        content: '';
      }
    }

    // A mark every tenth of a second, a taller one every second
    .marks {
      position: relative;
      flex: none;
      background:
        repeating-linear-gradient(90deg, var(--text-3) 0 1px, transparent 1px 100px) 0 0 / 100% 16px no-repeat,
        repeating-linear-gradient(90deg, var(--line-control) 0 1px, transparent 1px 10px) 0 0 / 100% 8px no-repeat;
      user-select: none;
    }

    span {
      position: absolute;
      bottom: 4px;
      padding-inline-start: 4px;
      font-size: 13px;
      color: var(--text-3);
    }
  `,
  standalone: true,
})
export class VideoTimelineComponent implements OnInit {
  private zone = inject(NgZone);

  /** In seconds */
  readonly duration = input.required<number>();
  /** Where the video is, for screen readers; `show` moves the strip */
  readonly time = input.required<number>();
  /** The user took hold of the strip */
  readonly grabbed = output<void>();
  /** The user moved to this time, by hand or with the keyboard */
  readonly dragged = output<number>();
  readonly keyed = output<number>();

  protected readonly pxPerSecond = PX_PER_S;
  protected readonly seconds = computed(() =>
    Array.from({ length: Math.floor(this.duration()) + 1 }, (_, second) => second),
  );
  protected readonly words = computed(() => `${tenths(this.time())} of ${tenths(this.duration())} seconds`);

  private strip = viewChild.required<ElementRef<HTMLElement>>('strip');
  /** The strip is the user's until `show`; its own movement is no drag */
  private held = false;
  /** Where the strip was when it was grabbed; its own last movement may only be reported after that */
  private from: number | null = null;

  ngOnInit() {
    // Outside Angular's zone: it also scrolls with every frame that plays
    this.zone.runOutsideAngular(() => this.strip().nativeElement.addEventListener('scroll', this.onScroll));
  }

  /** Moves the strip to a time and takes it out of the user's hand; not to be used while they drag */
  show(time: number) {
    this.held = false;
    this.strip().nativeElement.scrollLeft = time * PX_PER_S;
  }

  protected grab() {
    if (!this.duration()) return;
    if (!this.held) this.from = this.strip().nativeElement.scrollLeft;
    this.held = true;
    this.grabbed.emit();
  }

  protected onKey(event: KeyboardEvent) {
    const to = {
      ArrowRight: this.time() + KEY_S,
      ArrowUp: this.time() + KEY_S,
      ArrowLeft: this.time() - KEY_S,
      ArrowDown: this.time() - KEY_S,
      PageUp: this.time() + PAGE_S,
      PageDown: this.time() - PAGE_S,
      Home: 0,
      End: this.duration(),
    }[event.key];
    if (to === undefined || !this.duration()) return;
    event.preventDefault();
    this.keyed.emit(this.within(to));
  }

  private onScroll = () => {
    const at = this.strip().nativeElement.scrollLeft;
    if (!this.held || at === this.from) return;
    this.from = null;
    this.dragged.emit(this.within(at / PX_PER_S));
  };

  private within(time: number): number {
    return Math.max(0, Math.min(time, this.duration()));
  }
}

const tenths = (seconds: number) => String(Math.round(seconds * 10) / 10);

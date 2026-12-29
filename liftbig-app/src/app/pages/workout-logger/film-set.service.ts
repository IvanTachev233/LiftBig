import { Injectable, Injector, inject } from '@angular/core';
import { ModalController, ToastController } from '@ionic/angular';
import { SetClipsService } from '../../core/set-clips.service';
import { BottomSheetService } from '../../shared/ui/bottom-sheet.service';
import { ConfirmSheetService } from '../../shared/ui/confirm-sheet.component';
import { OverflowMenuService } from '../../shared/ui/overflow-menu.service';
import { FilmingRulesSheetComponent } from './filming-rules-sheet.component';
import { CANNOT_PLAY, SetVideoModalComponent } from './set-video-modal.component';

export interface FilmTarget {
  setId: string;
  workoutId: string;
  /** Set number on its card, for messages */
  setNumber: number;
  /** Whether the user could have the clip analysed, which needs 1080p; asked just before filming */
  analysed: () => boolean;
}

/**
 * What a set's record button does: the filming rules until they are accepted,
 * then the camera; for a set that already has a video, a menu to watch it,
 * film again or delete it.
 */
@Injectable({ providedIn: 'root' })
export class FilmSetService {
  private clips = inject(SetClipsService);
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
      if (this.clips.forSet(target.setId) && !(await this.filmAgain(target))) return;
      if (!(await this.rulesAccepted())) return;
      const outcome = await this.clips.film({ ...target, analysed: target.analysed() });
      if (outcome.status === 'refused') {
        await this.toast(outcome.reason, true);
      } else if (outcome.status === 'linked') {
        const saved = `Video saved for set ${target.setNumber}`;
        await this.toast(outcome.note ? `${saved}. ${outcome.note}` : saved);
      }
    } finally {
      this.running = false;
    }
  }

  /** The menu of a set that has a video; true when it should be filmed again */
  private async filmAgain({ setId, setNumber }: FilmTarget): Promise<boolean> {
    const title = `Video of set ${setNumber}`;
    const action = await this.injector.get(OverflowMenuService).open(
      [
        { id: 'watch', text: 'Watch video' },
        { id: 'film', text: 'Film again' },
        { id: 'delete', text: 'Delete video', destructive: true },
      ],
      title,
    );
    if (action === 'watch') await this.watch(setId, title);
    if (action === 'delete' && (await this.confirmDelete(setNumber))) await this.clips.remove(setId);
    return action === 'film';
  }

  private async watch(setId: string, title: string) {
    const url = await this.clips.url(setId);
    if (!url) return this.toast(CANNOT_PLAY, true);
    const modal = await this.injector.get(ModalController).create({
      component: SetVideoModalComponent,
      componentProps: { title, url },
      // The dialog role sits in the modal's shadow DOM, which only inherits aria-label
      htmlAttributes: { 'aria-label': title },
    });
    await modal.present();
    await modal.onDidDismiss();
  }

  private confirmDelete(setNumber: number): Promise<boolean> {
    return this.injector.get(ConfirmSheetService).confirm({
      title: 'Delete this video?',
      message: `The video of set ${setNumber} is removed from this phone. The set stays.`,
      confirmLabel: 'Delete video',
    });
  }

  private async rulesAccepted(): Promise<boolean> {
    if (await this.clips.rulesAccepted()) return true;
    const { role } = await this.injector
      .get(BottomSheetService)
      .open(FilmingRulesSheetComponent, { label: 'Before you film' });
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

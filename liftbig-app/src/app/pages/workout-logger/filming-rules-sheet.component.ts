import { Component, inject } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { ANALYSED_LIFTS } from '../../shared/analysed-lift';
import { BottomSheetComponent } from '../../shared/ui/bottom-sheet.component';

/**
 * The filming rules, shown before the first video, recorded or chosen from the
 * phone, and again when the user can upload videos; they follow § 6 of the Terms of Use. A change of wording needs a new RULES_VERSION
 * (set-clips.service.ts). Confirms when accepted.
 */
@Component({
  selector: 'app-filming-rules-sheet',
  template: `
    <app-bottom-sheet
      title="Before you add a video"
      helper="A video is at most 60 seconds. Your phone asks for the camera and the microphone the first time you record."
      primaryLabel="I understand"
      (primary)="accept()"
    >
      <ul class="filming-rules">
        <li>Film only yourself, or people who have agreed to be filmed and to the video being uploaded.</li>
        <li>Don't film anyone under 18.</li>
        <li>Follow your gym's rules on filming, and never film in changing rooms or other private areas.</li>
      </ul>
      @if (analysis()) {
        <p class="filming-note">The same rules go for a video you choose from your phone.</p>
      }
      @if (analysis()) {
        <p class="filming-note">
          A video stays on this phone unless you upload it. Once it is uploaded, it is removed from this phone.
          Uninstalling LiftBig deletes the videos on the phone.
        </p>
        <p class="filming-note">
          You can film and upload any exercise. Videos aren't analysed yet. Later you'll be able to have
          {{ lifts }} analysed, if the video is in 1080p.
        </p>
      } @else {
        <p class="filming-note">Videos stay on this phone. Uninstalling LiftBig deletes them.</p>
      }
    </app-bottom-sheet>
  `,
  styles: `
    .filming-rules {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0;
      padding-inline-start: 20px;
      font-size: 15px;
      line-height: 1.45;
    }

    .filming-note {
      margin: 14px 0 0;
      color: var(--text-2);
      font-size: 14px;
      line-height: 1.45;
    }
  `,
  standalone: true,
  imports: [BottomSheetComponent],
})
export class FilmingRulesSheetComponent {
  private modalController = inject(ModalController);
  readonly lifts = ANALYSED_LIFTS;
  readonly analysis = inject(FeatureFlagsService).vision;

  accept() {
    this.modalController.dismiss(true, 'confirm');
  }
}

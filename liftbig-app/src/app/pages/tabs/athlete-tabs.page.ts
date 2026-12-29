import { Component, inject } from '@angular/core';
import { IonicModule, ViewWillEnter } from '@ionic/angular';
import { ActiveWorkoutService } from '../../core/active-workout.service';
import { cappedFontSize } from '../../core/text-scale';
import { ResumeBarComponent } from '../../shared/components/resume-bar/resume-bar.component';

@Component({
  selector: 'app-athlete-tabs',
  templateUrl: './athlete-tabs.page.html',
  styleUrls: ['./tabs.scss'],
  standalone: true,
  imports: [IonicModule, ResumeBarComponent],
})
export class AthleteTabsPage implements ViewWillEnter {
  private activeWorkout = inject(ActiveWorkoutService);

  /** Five labels fit side by side up to 130% of their size, so they stop growing there */
  protected readonly labelSize = `${cappedFontSize(11, 1.3)}px`;

  // Also runs on return from the logger, whether minimised or completed
  ionViewWillEnter() {
    this.activeWorkout.refresh();
  }

  onTabChange() {
    this.activeWorkout.refresh();
  }
}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module';
import { PoliciesModule } from '../policies/policies.module';
import { VisionModule } from '../vision/vision.module';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { SetMedia } from './set-media.entity';
import { SetMediaService } from './set-media.service';
import { VisionSubject } from './vision-subject.entity';

// Creates a set's job at Vision. No endpoint uses it at the moment: uploads go
// to LiftBig's own bucket (VideosModule, ADR 0040), and analysing an uploaded
// video comes later (VB5).
@Module({
  imports: [
    TypeOrmModule.forFeature([SetMedia, VisionSubject, WorkoutSet]),
    FeatureFlagsModule,
    PoliciesModule,
    VisionModule,
  ],
  providers: [SetMediaService],
})
export class SetMediaModule {}

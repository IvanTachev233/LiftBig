import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module';
import { PoliciesModule } from '../policies/policies.module';
import { VisionModule } from '../vision/vision.module';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { SetMediaController } from './set-media.controller';
import { SetMedia } from './set-media.entity';
import { SetMediaService } from './set-media.service';
import { VisionSubject } from './vision-subject.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([SetMedia, VisionSubject, WorkoutSet]),
    FeatureFlagsModule,
    PoliciesModule,
    VisionModule,
  ],
  controllers: [SetMediaController],
  providers: [SetMediaService],
})
export class SetMediaModule {}

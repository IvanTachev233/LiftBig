import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module';
import { WorkoutSet } from '../workouts/entities/workout-set.entity';
import { VideoDeletion } from './video-deletion.entity';
import { VideoDeletionModule } from './video-deletion.module';
import { Video } from './video.entity';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video, VideoDeletion, WorkoutSet]),
    FeatureFlagsModule,
    VideoDeletionModule,
  ],
  controllers: [VideosController],
  providers: [VideosService],
})
export class VideosModule {}

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createVideoStorage } from './storage/video-storage.factory';
import { VideoStorage } from './storage/video-storage';
import { VideoDeletion } from './video-deletion.entity';
import { VideoDeletionService } from './video-deletion.service';

// The bucket and the deletion of videos: shared by VideosModule, and by
// WorkoutsModule and UsersModule, whose deletions take videos with them.
@Module({
  imports: [TypeOrmModule.forFeature([VideoDeletion])],
  providers: [
    {
      provide: VideoStorage,
      useFactory: (config: ConfigService) =>
        createVideoStorage((name) => config.get<string>(name)),
      inject: [ConfigService],
    },
    VideoDeletionService,
  ],
  exports: [VideoStorage, VideoDeletionService],
})
export class VideoDeletionModule {}

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VisionClient } from './vision-client';
import { createVisionClient } from './vision-client.factory';

@Module({
  providers: [
    {
      provide: VisionClient,
      useFactory: (config: ConfigService) =>
        createVisionClient((name) => config.get<string>(name)),
      inject: [ConfigService],
    },
  ],
  exports: [VisionClient],
})
export class VisionModule {}

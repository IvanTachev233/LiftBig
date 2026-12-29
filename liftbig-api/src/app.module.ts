import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { BugReportsModule } from './bug-reports/bug-reports.module';
import { WorkoutsModule } from './workouts/workouts.module';
import { ProgramsModule } from './programs/programs.module';
import { LiftsModule } from './lifts/lifts.module';
import { PbBackfillModule } from './lifts/pb-backfill.module';
import { UsersModule } from './users/users.module';
import { PublicPagesModule } from './public-pages/public-pages.module';
import { AppConfigModule } from './app-config/app-config.module';
import { PoliciesModule } from './policies/policies.module';
import { HealthModule } from './health/health.module';
import { SetMediaModule } from './set-media/set-media.module';
import { VideosModule } from './videos/videos.module';
import { databaseConfig } from './config/database.config';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    TypeOrmModule.forRoot(databaseConfig),
    AuthModule,
    BugReportsModule,
    WorkoutsModule,
    SetMediaModule,
    VideosModule,
    ProgramsModule,
    LiftsModule,
    PbBackfillModule,
    UsersModule,
    PublicPagesModule,
    AppConfigModule,
    PoliciesModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [
    // Reports unexpected errors (not HttpExceptions) to Sentry when it runs
    { provide: APP_FILTER, useClass: SentryGlobalFilter },
    AppService,
  ],
})
export class AppModule {}

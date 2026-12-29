import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkoutsService } from './workouts.service';
import { WorkoutsController } from './workouts.controller';
import { Workout } from './entities/workout.entity';
import { WorkoutExercise } from './entities/workout-exercise.entity';
import { WorkoutSet } from './entities/workout-set.entity';
import { Exercise } from './entities/exercise.entity';
import { CoachWorkoutsController } from './coach-workouts.controller';
import { CoachWorkoutsService } from './coach-workouts.service';
import { LiftsModule } from '../lifts/lifts.module';
import { VideoDeletionModule } from '../videos/video-deletion.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Workout, WorkoutExercise, WorkoutSet, Exercise]),
    LiftsModule,
    VideoDeletionModule,
  ],
  controllers: [WorkoutsController, CoachWorkoutsController],
  providers: [WorkoutsService, CoachWorkoutsService],
})
export class WorkoutsModule {}

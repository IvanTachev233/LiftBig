import { MigrationInterface, QueryRunner } from 'typeorm';

// workout_set.addedByUser: the user added the set to the workout and may
// delete it, also from a coach's or program's plan. Who added the sets stored
// before this isn't known, so they count as planned.

export class SetAddedByUser1798618218000 implements MigrationInterface {
  name = 'SetAddedByUser1798618218000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "workout_set" ADD "addedByUser" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "workout_set" DROP COLUMN "addedByUser"`,
    );
  }
}

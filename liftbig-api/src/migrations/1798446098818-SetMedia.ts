import { MigrationInterface, QueryRunner } from 'typeorm';

// set_media: the one video a set can have, with its Vision job.
// vision_subject: the random id Vision knows a user by (LB-R01; see
// notes/spec.md § Tier 3 Vision pilot). Both start empty.

export class SetMedia1798446098818 implements MigrationInterface {
  name = 'SetMedia1798446098818';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "vision_subject" ("subjectId" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid NOT NULL, "createdAt" TIMESTAMP NOT NULL, CONSTRAINT "REL_9725fe440a3ab984f6d1f81eb5" UNIQUE ("userId"), CONSTRAINT "PK_611978bc33d6ec44d39c1f262a2" PRIMARY KEY ("subjectId"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "set_media" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "setId" uuid NOT NULL, "durationMs" integer NOT NULL, "recordedAt" TIMESTAMP NOT NULL, "sourceDevice" character varying, "visionJobId" character varying, "visionJobStatus" character varying, "resultSummary" jsonb, "createdAt" TIMESTAMP NOT NULL, CONSTRAINT "UQ_036d2ec67785a34f3c387a1742e" UNIQUE ("visionJobId"), CONSTRAINT "REL_e90a23152f6f4ce00d06358bce" UNIQUE ("setId"), CONSTRAINT "CHK_e5b3b6992e295179b6ed15bfac" CHECK ("durationMs" > 0), CONSTRAINT "PK_9ca82297d69d3314d2b396c143c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "vision_subject" ADD CONSTRAINT "FK_9725fe440a3ab984f6d1f81eb55" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "set_media" ADD CONSTRAINT "FK_e90a23152f6f4ce00d06358bcec" FOREIGN KEY ("setId") REFERENCES "workout_set"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "set_media" DROP CONSTRAINT "FK_e90a23152f6f4ce00d06358bcec"`,
    );
    await queryRunner.query(
      `ALTER TABLE "vision_subject" DROP CONSTRAINT "FK_9725fe440a3ab984f6d1f81eb55"`,
    );
    await queryRunner.query(`DROP TABLE "set_media"`);
    await queryRunner.query(`DROP TABLE "vision_subject"`);
  }
}

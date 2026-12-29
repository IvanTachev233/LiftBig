import { MigrationInterface, QueryRunner } from 'typeorm';

// video: users' own set videos in LiftBig's bucket. video_deletion: files of
// deleted videos, until they are gone (ADR 0040). Both start empty.

export class Videos1798537304359 implements MigrationInterface {
  name = 'Videos1798537304359';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "video" ("id" uuid NOT NULL, "userId" uuid NOT NULL, "setId" uuid, "exerciseName" character varying, "weight" numeric(6,2), "reps" integer, "recordedAt" TIMESTAMP NOT NULL, "durationMs" integer NOT NULL, "sizeBytes" integer NOT NULL, "contentType" character varying NOT NULL, "objectKey" character varying NOT NULL, "sessionUrl" character varying, "sessionExpiresAt" TIMESTAMP, "uploadedAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL, CONSTRAINT "UQ_002139dd795f49fa2afa418a177" UNIQUE ("objectKey"), CONSTRAINT "REL_3553b6f92f75e450e014052ba5" UNIQUE ("setId"), CONSTRAINT "CHK_27ffd9026fb2571f8b226a0f33" CHECK ("sizeBytes" > 0), CONSTRAINT "CHK_17e79888b188aa6ddacb44f38a" CHECK ("durationMs" > 0), CONSTRAINT "PK_1a2f3856250765d72e7e1636c8e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5c55788f0954507e628de3c9c3" ON "video" ("userId", "recordedAt") `,
    );
    await queryRunner.query(
      `CREATE TABLE "video_deletion" ("objectKey" character varying NOT NULL, "videoId" uuid NOT NULL, "deletedAt" TIMESTAMP NOT NULL, "nextAttemptAt" TIMESTAMP NOT NULL, CONSTRAINT "PK_c8c278a78b37ccdb4fd3d30a0cf" PRIMARY KEY ("objectKey"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "video" ADD CONSTRAINT "FK_74e27b13f8ac66f999400df12f6" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "video" ADD CONSTRAINT "FK_3553b6f92f75e450e014052ba52" FOREIGN KEY ("setId") REFERENCES "workout_set"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "video" DROP CONSTRAINT "FK_3553b6f92f75e450e014052ba52"`,
    );
    await queryRunner.query(
      `ALTER TABLE "video" DROP CONSTRAINT "FK_74e27b13f8ac66f999400df12f6"`,
    );
    await queryRunner.query(`DROP TABLE "video_deletion"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5c55788f0954507e628de3c9c3"`,
    );
    await queryRunner.query(`DROP TABLE "video"`);
  }
}

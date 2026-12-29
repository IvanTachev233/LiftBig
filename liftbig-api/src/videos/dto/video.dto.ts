import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { INT4_MAX } from '../../common/int4';
import { MAX_WEIGHT_KG } from '../../lifts/dto/lift.dto';
import {
  CONTENT_TYPES,
  DATE_TIME_WITH_ZONE,
  MAX_DURATION_MS,
  MAX_SIZE_BYTES,
} from '../../set-media/dto/create-set-media.dto';

const MAX_PAGE = 100;

export class StartVideoDto {
  @ApiProperty({
    format: 'uuid',
    description: "The phone's own id for this video; the same one every time",
  })
  @IsUUID()
  id: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The own set it was filmed for; leave out when it is gone',
  })
  @IsOptional()
  @IsUUID()
  setId?: string | null;

  @ApiPropertyOptional({
    maxLength: 200,
    nullable: true,
    description: 'As it was when filmed, like weight and reps',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  exerciseName?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: MAX_WEIGHT_KG,
    description: 'In kg',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_WEIGHT_KG)
  weight?: number | null;

  @ApiPropertyOptional({ type: 'integer', nullable: true, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(INT4_MAX)
  reps?: number | null;

  @ApiProperty({
    format: 'date-time',
    description: 'When filming started, with a time zone',
  })
  @IsDateString({ strict: true })
  @Matches(DATE_TIME_WITH_ZONE)
  recordedAt: string;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_DURATION_MS })
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_MS)
  durationMs: number;

  @ApiProperty({ enum: CONTENT_TYPES })
  @IsIn(CONTENT_TYPES)
  contentType: (typeof CONTENT_TYPES)[number];

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: MAX_SIZE_BYTES,
    description: 'The exact size of the file that will be uploaded',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_SIZE_BYTES)
  sizeBytes: number;

  @ApiPropertyOptional({
    description:
      'True when storage no longer knows the current session, to get a new one before its expiry',
  })
  @IsOptional()
  @IsBoolean()
  sessionGone?: boolean;
}

export class ListVideosDto {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_PAGE,
    default: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  limit: number = 20;

  @ApiPropertyOptional({ description: 'nextCursor of the page before' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;
}

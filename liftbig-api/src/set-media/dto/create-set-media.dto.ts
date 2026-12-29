import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// notes/spec.md § Tier 3 Vision pilot › Recording and upload
export const MAX_DURATION_MS = 60_000;
// video.sizeBytes in contracts/vision-v1.yaml: 200 MiB
export const MAX_SIZE_BYTES = 209_715_200;
export const CONTENT_TYPES = ['video/mp4', 'video/quicktime'] as const;

// Narrower than ISO 8601, which allows forms that Date can't read
export const DATE_TIME_WITH_ZONE =
  /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export class CreateSetMediaDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_DURATION_MS })
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_MS)
  durationMs: number;

  @ApiProperty({
    format: 'date-time',
    description: 'When filming started, with a time zone',
  })
  @IsDateString({ strict: true })
  @Matches(DATE_TIME_WITH_ZONE)
  recordedAt: string;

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

  @ApiPropertyOptional({ maxLength: 100, description: "The phone's model" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sourceDevice?: string | null;
}

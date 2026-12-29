import {
  Body,
  Controller,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateSetMediaDto } from './dto/create-set-media.dto';
import { SetMediaService } from './set-media.service';
import { VisionFlagGuard } from './vision-flag.guard';

@ApiTags('set-media')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, VisionFlagGuard)
@Controller('sets')
export class SetMediaController {
  constructor(private readonly setMedia: SetMediaService) {}

  @Post(':id/media')
  @ApiOperation({
    summary: 'Announce the video of an own, logged set and get its upload URL',
    description:
      'Safe to repeat for the same clip (same recordedAt and durationMs): it returns the same upload session, or 200 with no upload once the video has arrived.',
  })
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSetMediaDto,
    @Request() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const media = await this.setMedia.create(req.user.id, id, dto);
    if (!media.upload) res.status(HttpStatus.OK);
    return media;
  }
}

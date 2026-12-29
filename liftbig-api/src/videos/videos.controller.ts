import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { VisionFlagGuard } from '../set-media/vision-flag.guard';
import { ListVideosDto, StartVideoDto } from './dto/video.dto';
import { VideosService } from './videos.service';

// Owner only: no coach access yet (ADR 0040)
@ApiTags('videos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, VisionFlagGuard)
@Controller('videos')
export class VideosController {
  constructor(private readonly videos: VideosService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Start, or go on with, the upload of an own video',
    description:
      'Safe to repeat: the same video gets the same upload session, a new one after its expiry, or 200 with no upload once the file has arrived.',
  })
  async start(
    @Body() dto: StartVideoDto,
    @Request() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const video = await this.videos.start(req.user.id, dto);
    if (!video.upload) res.status(HttpStatus.OK);
    return video;
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Say that the file was sent; 409 while it is not in storage',
  })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.videos.confirm(req.user.id, id);
  }

  @Get()
  @ApiOperation({ summary: 'Own uploaded videos, newest first, page by page' })
  list(@Query() query: ListVideosDto, @Request() req: AuthenticatedRequest) {
    return this.videos.list(req.user.id, query);
  }

  @Get(':id/playback')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'A link that plays an own video for 15 minutes' })
  playback(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.videos.playback(req.user.id, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an own video, uploaded or not' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.videos.remove(req.user.id, id);
  }
}

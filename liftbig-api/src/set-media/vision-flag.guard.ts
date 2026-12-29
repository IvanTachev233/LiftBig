import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth-user.interface';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';

// Lets only users with the `vision` flag through. Goes after JwtAuthGuard.
@Injectable()
export class VisionFlagGuard implements CanActivate {
  constructor(private readonly flags: FeatureFlagsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const { vision } = await this.flags.flagsFor(user.id);
    if (!vision) {
      throw new ForbiddenException('Video is not available on your account');
    }
    return true;
  }
}

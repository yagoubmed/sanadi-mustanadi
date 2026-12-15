import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { TwoFactorService } from './two-factor.service';
import { z } from 'zod';

const verifyCodeSchema = z.object({
  token: z.string().length(6),
});

@Controller('auth/2fa')
@UseGuards(JwtAuthGuard)
export class TwoFactorController {
  constructor(private readonly twoFactorService: TwoFactorService) {}

  @Post('setup')
  async setup(@Request() req: any) {
    const result = await this.twoFactorService.generateSecret(req.user.id);
    return {
      secret: result.secret,
      qrCode: result.qrCode,
      message: 'Scan the QR code with your authenticator app, then verify with the code',
    };
  }

  @Post('verify')
  async verify(@Request() req: any, @Body() body: any) {
    const { token } = verifyCodeSchema.parse(body);
    const verified = await this.twoFactorService.verifyCode(req.user.id, token);
    return { verified, message: verified ? '2FA enabled successfully' : 'Invalid code' };
  }

  @Post('disable')
  async disable(@Request() req: any) {
    await this.twoFactorService.disableTwoFactor(req.user.id);
    return { message: '2FA disabled successfully' };
  }

  @Get('status')
  async status(@Request() req: any) {
    const enabled = await this.twoFactorService.isTwoFactorEnabled(req.user.id);
    return { twoFactorEnabled: enabled };
  }
}

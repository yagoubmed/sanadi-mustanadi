import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Request,
  UsePipes,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { TwoFactorService } from './two-factor.service';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';

const verifyCodeSchema = z.object({
  token: z.string().regex(/^\d{6}$/),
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
      otpauthUrl: result.otpauthUrl,
      qrCode: result.qrCode,
      message: 'Scan the QR code with your authenticator app, then verify with the code',
    };
  }

  @Post('verify')
  @UsePipes(new ZodValidationPipe(verifyCodeSchema))
  async verify(@Request() req: any, @Body() body: { token: string }) {
    const { token } = body;
    const verified = await this.twoFactorService.verifyCode(req.user.id, token);
    return { verified, message: verified ? '2FA enabled successfully' : 'Invalid code' };
  }

  @Post('disable')
  @UsePipes(new ZodValidationPipe(verifyCodeSchema))
  async disable(@Request() req: any, @Body() body: { token: string }) {
    await this.twoFactorService.disableTwoFactor(req.user.id, body.token);
    return { message: '2FA disabled successfully' };
  }

  @Get('status')
  async status(@Request() req: any) {
    const enabled = await this.twoFactorService.isTwoFactorEnabled(req.user.id);
    return { twoFactorEnabled: enabled };
  }
}

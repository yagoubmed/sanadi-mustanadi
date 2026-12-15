import { Body, Controller, Get, Post, UsePipes } from '@nestjs/common';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from '@sanadi/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { Public } from '../common/public.decorator';
import { UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Public()
  @UsePipes(new ZodValidationPipe(registerSchema))
  register(@Body() body: { email: string; password: string; displayName: string; interfaceLang?: 'ar' | 'en' | 'fr' }) {
    return this.auth.register(body);
  }

  @Post('login')
  @Public()
  @UsePipes(new ZodValidationPipe(loginSchema))
  login(@Body() body: { email: string; password: string }) {
    return this.auth.login(body);
  }

  @Post('forgot-password')
  @Public()
  @UsePipes(new ZodValidationPipe(forgotPasswordSchema))
  forgotPassword(@Body() body: { email: string }) {
    return this.auth.requestPasswordReset(body.email);
  }

  @Post('reset-password')
  @Public()
  @UsePipes(new ZodValidationPipe(resetPasswordSchema))
  resetPassword(@Body() body: { token: string; password: string }) {
    return this.auth.resetPassword(body.token, body.password);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user.id);
  }
}

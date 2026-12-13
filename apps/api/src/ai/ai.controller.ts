import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { CurrentUser, AuthUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { aiEstimateSchema } from '@sanadi/shared';
import { AiService, AiProviderDto, AiEstimateDto, AiUsageDto } from './ai.service';

@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Public()
  @Get('providers')
  listProviders(): Promise<AiProviderDto[]> {
    return this.ai.listProviders();
  }

  @Post('estimate')
  estimate(
    @Body(new ZodValidationPipe(aiEstimateSchema)) body: Parameters<AiService['estimate']>[0],
    @CurrentUser() user: AuthUser,
  ): Promise<AiEstimateDto> {
    return this.ai.estimate(body, user);
  }

  @Get('usage')
  usage(
    @Query('documentId') documentId: string | undefined,
    @CurrentUser() user: AuthUser,
  ): Promise<AiUsageDto> {
    return this.ai.usage({ documentId }, user);
  }
}

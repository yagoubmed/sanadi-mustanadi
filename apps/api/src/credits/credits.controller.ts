import { Controller, Get, Query } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CreditsService } from './credits.service';
import { CreditEntriesQuery, creditEntriesQuerySchema } from './credits.schemas';

@Controller('me')
export class CreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Get('credits')
  balance(@CurrentUser() user: AuthUser) {
    return this.credits.balance(user.id);
  }

  @Get('credits/entries')
  entries(
    @Query(new ZodValidationPipe(creditEntriesQuerySchema)) query: CreditEntriesQuery,
    @CurrentUser() user: AuthUser,
  ) {
    return this.credits.entries(user.id, query.page, query.pageSize, query.status);
  }

  @Get('credits/rates')
  rates() {
    return this.credits.rates();
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { FinanceService } from './finance.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import {
  CreateFinanceEntryDto,
  FinanceSummaryDto,
  ListFinanceEntryDto,
  UpdateFinanceEntryDto,
} from './dto/finance-entry.dto';
import { Section } from '../common/decorators/section.decorator';

/**
 * Доходы и расходы (ТЗ 7.1). Раздел «Доходы, расходы и деньги компании»
 * в «Ролях и доступах»: AccessGuard пускает по пометке @Section, а сервис ещё
 * раз сверяет право (finance:view / finance:manage) — там же, где решается,
 * что именно показать.
 */
@Section('finance')
@Controller('finance')
@UseGuards(JwtAuthGuard)
export class FinanceController {
  constructor(private service: FinanceService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListFinanceEntryDto) {
    return this.service.list(user, q);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query() q: FinanceSummaryDto) {
    return this.service.summary(user, q);
  }

  @Get('categories')
  categories(@CurrentUser() user: AuthUser) {
    return this.service.categories(user);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFinanceEntryDto) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateFinanceEntryDto,
  ) {
    return this.service.update(user, id, dto);
  }

  /** Удаление переносит запись в корзину (ТЗ 6), а не стирает её */
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('reason') reason?: string,
  ) {
    return this.service.remove(user, id, reason);
  }
}

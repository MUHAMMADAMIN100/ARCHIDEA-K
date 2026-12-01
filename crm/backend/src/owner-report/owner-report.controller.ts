import {
  BadRequestException,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { canExportCompany } from '../common/permissions';
import { OwnerReportService } from './owner-report.service';
import { parseDay } from './period';

/**
 * Пропускает только основателя.
 *
 * Отдельная проверка до обработчика, а не условие внутри: тот, кому отчёт не
 * положен, не должен даже запустить выборку всей базы. Флаг основателя
 * читается из базы при каждом запросе (см. jwt.strategy).
 */
@Injectable()
export class OwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    if (!canExportCompany(user)) {
      throw new ForbiddenException('Отчёт может скачать только основатель компании');
    }
    return true;
  }
}

@UseGuards(JwtAuthGuard, OwnerGuard)
@Controller('owner-report')
export class OwnerReportController {
  constructor(private service: OwnerReportService) {}

  /** Отчёт за период; без дат — за всё время */
  @Get('excel')
  async excel(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<void> {
    const start = parseDay(from);
    const end = parseDay(to);
    if (start === null || end === null) {
      throw new BadRequestException('Проверьте даты периода');
    }
    if (start && end && start > end) {
      throw new BadRequestException('Начало периода позже его конца');
    }

    const { file, name } = await this.service.build(user, start, end);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="archidea-report.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Content-Length': String(file.length),
      // в файле деньги и телефоны клиентов: ни браузер, ни прокси его не хранят
      'Cache-Control': 'private, no-store',
    });
    res.end(file);
  }
}

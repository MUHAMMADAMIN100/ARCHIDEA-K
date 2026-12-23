import { ConflictException, Injectable } from '@nestjs/common';
import { AnalyticsService } from '../analytics/analytics.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { dayKey } from '../common/time/dushanbe';
import { PrismaService } from '../prisma/prisma.service';
import { loadFacts } from './facts.loader';
import { previousPeriod } from './period';
import { buildPdf } from './pdf';
import { buildReport, PeriodTotals, ReportInput, reportFileName } from './sheets';

/** xlsx — итоги таблицей; pdf — те же итоги с графиком, для чтения и печати */
export type ReportFormat = 'xlsx' | 'pdf';

/**
 * Отчёт основателя: итоги компании за период — файлом Excel или PDF.
 *
 * Итоги берутся у AnalyticsService — того же, что рисует экран. Повторять
 * формулы здесь нельзя: стоит одной измениться, и файл разойдётся с экраном.
 */
@Injectable()
export class OwnerReportService {
  constructor(
    private prisma: PrismaService,
    private analytics: AnalyticsService,
  ) {}

  /** Отчёт уже собирается: за всё время он читает много данных, два сразу заняли бы память */
  private busy = false;

  async build(
    user: AuthUser,
    from: string | undefined,
    to: string | undefined,
    format: ReportFormat = 'xlsx',
  ): Promise<{ file: Buffer; name: string }> {
    if (this.busy) {
      throw new ConflictException('Отчёт уже готовится. Подождите минуту и попробуйте снова');
    }
    this.busy = true;
    try {
      const input = await this.gather(user, from, to);
      // заказы и расходы по дням нужны только графику PDF — Excel их не ждёт
      const file =
        format === 'pdf'
          ? await buildPdf({ ...input, facts: await loadFacts(this.prisma, from, to, input.createdAt) })
          : await buildReport(input);
      return { file, name: reportFileName(from, to, input.createdAt, format) };
    } finally {
      this.busy = false;
    }
  }

  /** Итоги экрана за период и за прошлый такой же — для сравнения */
  private async gather(
    user: AuthUser,
    from: string | undefined,
    to: string | undefined,
  ): Promise<ReportInput> {
    const now = new Date();
    const compared = previousPeriod(from, to, dayKey(now));

    // по очереди, а не разом: большие выборки не должны жить в памяти вместе
    const screen = await this.analytics.full(user, 'all', from, to);
    const before = compared
      ? await this.analytics.full(user, 'all', compared.from, compared.to)
      : null;

    return {
      from: from ?? null,
      to: to ?? null,
      current: this.totals(screen),
      previous: before ? this.totals(before) : null,
      compared,
      createdAt: now,
    };
  }

  /** Те же поля, из которых экран рисует плитки (см. Analytics.tsx) */
  private totals(
    full: Awaited<ReturnType<AnalyticsService['full']>>,
  ): PeriodTotals {
    const { revenue, payroll, conversion, breakdowns } = full;
    return {
      revenue: revenue.period,
      cleaners: payroll.cleanersAccrued + payroll.cleanersBook,
      staffPay: payroll.staffPay,
      expenses: revenue.expenses,
      ownerExpenses: revenue.ownerExpenses,
      net: revenue.net,
      paidOrders: breakdowns.totals.paidOrders,
      average: breakdowns.totals.average,
      leads: conversion.total,
      conversion: conversion.rate,
      rejected: conversion.rejected,
      discounts: breakdowns.totals.discountTotal,
      extras: breakdowns.totals.extrasRevenue,
    };
  }
}

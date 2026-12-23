import { ConflictException, Injectable } from '@nestjs/common';
import { FinanceCategory } from '@prisma/client';
import { AnalyticsService } from '../analytics/analytics.service';
import { auditRetentionDays } from '../audit/audit.cleanup';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { NOT_DELETED } from '../common/soft-delete';
import { dayKey, momentRange } from '../common/time/dushanbe';
import { categoryLabel } from '../finance/finance.constants';
import { PrismaService } from '../prisma/prisma.service';
import { runChecks } from './checks';
import { loadFacts } from './facts.loader';
import { previousPeriod } from './period';
import { buildPdf } from './pdf';
import { buildReport, PeriodTotals, ReportInput, reportFileName } from './sheets';

/** xlsx — все данные по листам; pdf — «Главное», оформленное для чтения */
export type ReportFormat = 'xlsx' | 'pdf';

/**
 * Отчёт основателя: данные всей компании за период — файлом Excel или PDF.
 *
 * Итоги берутся у AnalyticsService — того же, что рисует экран. Повторять
 * формулы здесь нельзя: стоит одной измениться, и файл разойдётся с экраном.
 * Листы считаются отдельно, по строкам, и сверяются с этими итогами.
 */
@Injectable()
export class OwnerReportService {
  constructor(
    private prisma: PrismaService,
    private analytics: AnalyticsService,
  ) {}

  /** Отчёт уже собирается: он читает всю базу, и два сразу заняли бы память */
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
      // PDF и Excel собираются из одних и тех же данных — цифры в них совпадают
      const file = format === 'pdf' ? await buildPdf(input) : await buildReport(input);
      return { file, name: reportFileName(from, to, input.createdAt, format) };
    } finally {
      this.busy = false;
    }
  }

  /** Всё, из чего строится отчёт: итоги экрана, факты, проверки, расходы */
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
    const spent = await this.expensesByCategory(from, to);
    const spentBefore = compared
      ? await this.expensesByCategory(compared.from, compared.to)
      : null;
    const facts = await loadFacts(this.prisma, from, to, now);

    const categories = [...new Set([...spent.keys(), ...(spentBefore?.keys() ?? [])])]
      .map((category) => ({
        label: categoryLabel(category),
        amount: spent.get(category) ?? 0,
        previous: spentBefore ? (spentBefore.get(category) ?? 0) : null,
      }))
      .sort((a, b) => b.amount - a.amount);

    const historyStart = new Date(now.getTime() - auditRetentionDays() * 24 * 60 * 60 * 1000);

    return {
      facts,
      findings: runChecks(facts),
      current: this.totals(screen),
      previous: before ? this.totals(before) : null,
      compared,
      categories,
      extras: screen.breakdowns.extras,
      crmUrl: process.env.FRONTEND_URL?.replace(/\/+$/, '') || null,
      historyFrom: dayKey(historyStart),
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
      cleanersAccrued: payroll.cleanersAccrued,
      staffPay: payroll.staffPay,
      expenses: revenue.expenses,
      ownerExpenses: revenue.ownerExpenses,
      bookTotal: revenue.expensesTotal,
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

  private async expensesByCategory(
    from: string | undefined,
    to: string | undefined,
  ): Promise<Map<FinanceCategory, number>> {
    const rows = await this.prisma.financeEntry.groupBy({
      by: ['category'],
      where: {
        ...NOT_DELETED,
        kind: 'EXPENSE',
        ...(from || to ? { date: momentRange(from, to) } : {}),
      },
      _sum: { amount: true },
    });
    return new Map(rows.map((r) => [r.category, r._sum.amount ?? 0]));
  }
}

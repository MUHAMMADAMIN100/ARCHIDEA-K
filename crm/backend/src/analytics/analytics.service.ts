import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  CallType,
  CleaningType,
  FunnelStage,
  LeadSource,
  Prisma,
  Role,
  FinanceKind,
  FinanceCategory,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AuthUser,
  seesAll,
  seesWholeBase,
} from '../common/decorators/current-user.decorator';
import { NOT_DELETED } from '../common/soft-delete';
import { guestsOf } from '../common/order-guests';
import { seesFinance } from '../common/permissions';
import {
  dayKey,
  momentRange,
  rangeUTC,
  startOfDay,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from '../common/time/dushanbe';

export const TYPE_LABEL: Record<string, string> = {
  MAINTENANCE: 'Поддерживающая (архив)',
  GENERAL: 'Генеральная',
  POST_RENOVATION: 'После ремонта',
  FURNITURE: 'Мягкая мебель',
};
export const SOURCE_LABEL: Record<string, string> = {
  SITE: 'Сайт',
  INSTAGRAM: 'Instagram',
  WHATSAPP: 'WhatsApp',
  TIKTOK: 'TikTok',
  CALL: 'Звонок',
  COLD_CALL: 'Холодный обзвон',
  RECOMMENDATION: 'Рекомендация',
  ANISA: 'От Анисы',
};

export type AnalyticsPeriod =
  | 'day'
  | 'week'
  | 'month'
  | 'quarter'
  | 'year'
  | 'all';

/**
 * Сумма заказа для выручки.
 * finalPrice — итог после осмотра, estimatedPrice — предварительный расчёт.
 * Ноль здесь означает, что сумму так и не проставили: такие заказы считаем
 * отдельно и показываем в сверке, а не растворяем в выручке молча.
 */
export function priceOf(o: { finalPrice: number | null; estimatedPrice: number }) {
  return o.finalPrice ?? o.estimatedPrice ?? 0;
}

/**
 * Начисление по выезду так, как его считает карточка заказа («Итого
 * клинерам»): штат — по участникам выезда, разовые — из карточки заказа.
 *
 * Разовых в участниках выезда может не быть: их вписали после закрытия
 * выезда, а закрытый выезд синхронизация не трогает. Карточка при этом
 * показывала 840, аналитика — 560 (решение владельца: цифры везде должны
 * быть одинаковыми). Разовые заказа считаются ОДИН раз — на первом его
 * выезде в списке (выезды приходят по дате).
 */
type ВыездСГостями = {
  orderId: string | null;
  members: { rate: number; isGuest: boolean; fullName: string }[];
  order?: { guestCleaners?: unknown } | null;
};
function начислениеВыезда(
  g: ВыездСГостями,
  учтено: Set<string>,
): { accrued: number; shifts: number; names: string[] } {
  const staff = g.members.filter((m) => !m.isGuest);
  const первыйВыездЗаказа = !!g.orderId && !учтено.has(g.orderId);
  if (g.orderId) учтено.add(g.orderId);
  const guests = первыйВыездЗаказа ? guestsOf(g.order?.guestCleaners) : [];
  return {
    accrued:
      staff.reduce((sum, m) => sum + m.rate, 0) +
      guests.reduce((sum, x) => sum + x.rate, 0),
    shifts: staff.length + guests.length,
    names: [...staff.map((m) => m.fullName), ...guests.map((x) => x.fullName)],
  };
}

@Injectable()
export class AnalyticsService {
  constructor(private prisma: PrismaService) {}

  /** Директор и ops-менеджер видят компанию целиком; менеджер — только своё */
  private scope(user: AuthUser): Prisma.OrderWhereInput {
    return seesAll(user)
      ? { ...NOT_DELETED }
      : { ...NOT_DELETED, managerId: user.id };
  }

  /**
   * Область данных для дашборда — вся компания (решение владельца).
   *
   * Дашборд считает не «мою работу», а положение дел сейчас: сколько новых
   * заявок, сколько в работе, сколько клиентов в базе. База общая, и эти
   * цифры обязаны сходиться с воронкой и разделом «Клиенты» — иначе на
   * дашборде «Клиентов в базе: 3», а в списке их полсотни, и человек решает,
   * что система врёт. Разрезы по менеджерам в «Аналитике» остаются на scope().
   */
  private boardScope(user: AuthUser): Prisma.OrderWhereInput {
    return seesWholeBase(user)
      ? { ...NOT_DELETED }
      : { ...NOT_DELETED, managerId: user.id };
  }

  /**
   * Границы периода по Душанбе (UTC+5).
   * Раньше считалось по времени сервера (UTC), из-за чего «сегодня» на дашборде
   * начиналось в 05:00 по местному времени, а заказ, оплаченный 1-го числа
   * в час ночи, попадал в выручку предыдущего месяца.
   */
  private rangeOf(
    period: AnalyticsPeriod,
    from?: string,
    to?: string,
  ): { gte?: Date; lte?: Date } {
    if (from || to) return momentRange(from, to);
    const now = new Date();
    switch (period) {
      case 'day':
        return { gte: startOfDay(now), lte: now };
      case 'week':
        return { gte: startOfWeek(now), lte: now };
      case 'quarter':
        return { gte: startOfQuarter(now), lte: now };
      case 'year':
        return { gte: startOfYear(now), lte: now };
      case 'all':
        return {};
      case 'month':
      default:
        return { gte: startOfMonth(now), lte: now };
    }
  }

  /** Сводка для дашборда */
  async summary(user: AuthUser) {
    // цифры дашборда — по всей компании, как воронка и список клиентов
    const scope = this.boardScope(user);
    const month = this.rangeOf('month');

    const [newLeads, inProgress, doneThisMonth, totalClients] =
      await Promise.all([
        this.prisma.order.count({ where: { ...scope, stage: FunnelStage.NEW } }),
        this.prisma.order.count({
          where: { ...scope, stage: FunnelStage.IN_PROGRESS },
        }),
        this.prisma.order.count({
          where: { ...scope, stage: FunnelStage.PAID, closedAt: month },
        }),
        this.prisma.client.count({
          where: seesWholeBase(user)
            ? { ...NOT_DELETED }
            : { ...NOT_DELETED, managerId: user.id },
        }),
      ]);

    const result: any = { newLeads, inProgress, doneThisMonth, totalClients };

    // выручка — только руководителю
    if (seesFinance(user)) {
      const r = await this.revenueInRange(scope, month);
      result.revenueMonth = r.revenue;
    }
    return result;
  }

  /**
   * Выручка за период. Возвращает не только сумму, но и сверку: сколько
   * оплаченных заказов не имеют суммы и сколько — даты закрытия. Раньше такие
   * заказы просто выпадали из отчётов, и цифры «не сходились» без объяснения.
   */
  private async revenueInRange(
    scope: Prisma.OrderWhereInput,
    range: { gte?: Date; lte?: Date },
  ) {
    const hasRange = range.gte !== undefined || range.lte !== undefined;

    const [orders, missingClosedAt] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          ...scope,
          stage: FunnelStage.PAID,
          ...(hasRange ? { closedAt: range } : {}),
        },
        select: { finalPrice: true, estimatedPrice: true },
      }),
      // оплачен, но даты закрытия нет — в период по дате он не попадёт никогда
      this.prisma.order.count({
        where: { ...scope, stage: FunnelStage.PAID, closedAt: null },
      }),
    ]);

    const revenue = orders.reduce((s, o) => s + priceOf(o), 0);
    const unpriced = orders.filter((o) => priceOf(o) <= 0).length;

    return { revenue, orders: orders.length, unpriced, missingClosedAt };
  }

  /** Полная аналитика. Менеджеру — без финансовых данных. */
  async full(
    user: AuthUser,
    period: AnalyticsPeriod = 'month',
    from?: string,
    to?: string,
  ) {
    const scope = this.scope(user);
    const range = this.rangeOf(period, from, to);
    const hasRange = range.gte !== undefined || range.lte !== undefined;

    /*
     * Все разрезы считаем за ОДИН И ТОТ ЖЕ период. Раньше конверсия, виды уборки
     * и источники считались за всю историю, а выручка — за выбранный период,
     * и на одном экране оказывались несопоставимые числа.
     * Период применяем по дате создания заказа: воронка — это про поступление заявок.
     */
    const periodScope: Prisma.OrderWhereInput = hasRange
      ? { ...scope, createdAt: range }
      : scope;

    const [byTypeRaw, bySourceRaw, totalOrders, paidOrders, rejectedOrders] =
      await Promise.all([
        this.prisma.order.groupBy({
          by: ['cleaningType'],
          where: periodScope,
          _count: { _all: true },
        }),
        this.prisma.order.groupBy({
          by: ['source'],
          where: periodScope,
          _count: { _all: true },
        }),
        this.prisma.order.count({ where: periodScope }),
        this.prisma.order.count({
          where: { ...periodScope, stage: FunnelStage.PAID },
        }),
        this.prisma.order.count({
          where: { ...periodScope, stage: FunnelStage.REJECTED },
        }),
      ]);

    const byType = byTypeRaw.map((r) => ({
      type: r.cleaningType,
      label: TYPE_LABEL[r.cleaningType] ?? r.cleaningType,
      count: r._count._all,
    }));
    const sources = bySourceRaw.map((r) => ({
      source: r.source,
      label: SOURCE_LABEL[r.source] ?? r.source,
      count: r._count._all,
    }));

    const conversion = {
      total: totalOrders,
      paid: paidOrders,
      rejected: rejectedOrders,
      rate: totalOrders ? Math.round((paidOrders / totalOrders) * 100) : 0,
    };

    const result: any = {
      period,
      from: range.gte ? dayKey(range.gte) : null,
      to: range.lte ? dayKey(range.lte) : null,
      byType,
      sources,
      conversion,
    };

    // Выручка — только руководителю
    if (seesFinance(user)) {
      const [
        day,
        week,
        month,
        quarter,
        current,
        revenueSeries,
        expenses,
        staffPay,
        cleanersBook,
        ownerExpenses,
      ] = await Promise.all([
        this.revenueInRange(scope, this.rangeOf('day')),
        this.revenueInRange(scope, this.rangeOf('week')),
        this.revenueInRange(scope, this.rangeOf('month')),
        this.revenueInRange(scope, this.rangeOf('quarter')),
        this.revenueInRange(scope, range),
        this.revenueSeries(scope, 14),
        this.expensesInRange(range),
        // зарплата и премии сотрудников — статьи книги за тот же период
        this.expensesInRange(range, [FinanceCategory.SALARY, FinanceCategory.BONUS]),
        // выплаты клинерам по книге — часть плитки «ЗП клинеров»
        this.expensesInRange(range, [FinanceCategory.CLEANERS_SALARY]),
        // статья «Расход Анисы» — своя плитка «Расходы Анисы»
        this.expensesInRange(range, [FinanceCategory.OWNER_EXPENSE]),
      ]);

      /*
       * Чистый доход (решение владельца): выручка периода минус ЗП клинеров
       * (начислено по выездам — вычитается ниже, когда посчитаны разрезы)
       * минус ВСЯ книга «Доходы и расходы» за тот же период. Клинерскую
       * зарплату в книгу не заносят — она из выездов, поэтому дважды не
       * списывается.
       *
       * Книга на экране показывается плитками, которые не пересекаются
       * (решение владельца, сентябрь 2026): «ЗП и премии сотрудников» —
       * статьи «Зарплата» и «Премии»; статья «ЗП клинеров» — на плитке
       * «ЗП клинеров» вместе с начислениями по сменам; статья «Расход
       * Анисы» — плитка «Расходы Анисы» (просьба владельца, сентябрь 2026);
       * «Все расходы» — всё остальное: материалы, транспорт, аренда,
       * коммуналка, реклама, налоги, прочее. Раньше «Все расходы» включали и зарплату, и плитки
       * пересекались: 19 938 показывало книгу целиком, а 7 090 рядом — её
       * же часть. В сумме плитки дают всю книгу, чистый доход от разбиения
       * не меняется.
       */
      const expensesTotal = expenses;
      const expensesOther = Math.max(
        0,
        expensesTotal - staffPay - cleanersBook - ownerExpenses,
      );
      result.revenue = {
        day: day.revenue,
        week: week.revenue,
        month: month.revenue,
        quarter: quarter.revenue,
        period: current.revenue,
        // расходы БЕЗ зарплат, премий и расходов Анисы — плитка «Все расходы»
        expenses: expensesOther,
        // статья «Расход Анисы» — плитка «Расходы Анисы»; в чистом доходе
        // вычитается один раз, в составе всей книги (expensesTotal)
        ownerExpenses,
        // вся книга за период — для сверки: «ЗП клинеров» по книге + «ЗП и премии» + «Все расходы»
        expensesTotal,
        net: current.revenue - expensesTotal,
      };
      /*
       * Зарплаты — первое, на что смотрит руководитель (решение владельца):
       * начислено клинерам по сменам, выплаты клинерам по книге (статья
       * «ЗП клинеров» — просьба владельца, сентябрь 2026) и выплаты
       * сотрудникам по книге. Начисления по сменам считаются ниже, вместе
       * с разрезами. Плитка «ЗП клинеров» показывает сумму двух первых.
       */
      result.payroll = { cleanersAccrued: 0, cleanersBook, staffPay };
      result.revenueSeries = revenueSeries;
      // сверка: расхождения видны сразу, а не «теряются» в цифрах
      result.reconciliation = {
        paidOrdersInPeriod: current.orders,
        ordersWithoutPrice: current.unpriced,
        paidWithoutCloseDate: month.missingClosedAt,
      };
    }

    // Загруженность менеджеров (не финансы) — директору и ops-менеджеру
    if (seesAll(user)) {
      result.managerWorkload = await this.managerWorkload();
      /*
       * KPI по менеджерам открыт тому, кто ведёт всю компанию, — как и
       * разрезы продаж. Обычный менеджер видит только свои заказы, чужих
       * показателей ему не отдаём.
       */
      result.managerKpi = await this.managerKpi(
        periodScope,
        hasRange ? { gte: range.gte, lte: range.lte } : undefined,
      );

      /*
       * Разрезы. Деньги в них видит только руководитель, поэтому
       * ops-менеджеру суммы обнуляем, а количества оставляем — они не финансы.
       */
      const paidInRange: Prisma.OrderWhereInput = hasRange
        ? { ...scope, stage: FunnelStage.PAID, closedAt: range }
        : { ...scope, stage: FunnelStage.PAID };
      // границы для выездов: тот же период, но по дню-снапшоту
      const dayRange = hasRange
        ? rangeUTC(
            range.gte ? dayKey(range.gte) : undefined,
            range.lte ? dayKey(range.lte) : undefined,
          )
        : undefined;
      const rows = await this.breakdowns(periodScope, paidInRange, dayRange);
      // ЗП клинеров = ставки по выездам ОПЛАЧЕННЫХ заказов периода, включая разовых
      if (result.payroll && seesFinance(user)) {
        result.payroll.cleanersAccrued = rows.brigades.reduce((s, r) => s + r.accrued, 0);
        /*
         * Начисленное клинерам — тоже расход компании (решение владельца):
         * без него «чистый доход» был завышен ровно на зарплату бригад.
         */
        if (result.revenue) {
          result.revenue.net -= result.payroll.cleanersAccrued;
        }
      }
      /*
       * Два разных уровня доступа к цифрам, и путать их нельзя.
       *
       *  - КАССА (finance:view, только руководитель): выручка компании,
       *    начисления клинерам, скидки и доход от доп. услуг одной строкой.
       *  - ПРОДАЖИ (seesAll): кто сколько продал — суммы по менеджерам,
       *    услугам, клиентам и источникам. Без этого нельзя управлять
       *    менеджерами, поэтому они открыты тому, кто ведёт всю компанию.
       *
       * Менеджеру со своей областью данных по-прежнему не видно ни того,
       * ни другого: он и так смотрит только на собственные заказы.
       */
      const seesMoney = seesFinance(user);
      const seesSales = seesAll(user);
      result.breakdowns = seesMoney
        ? rows
        : {
            ...rows,
            // начисления клинерам — зарплата, её видит только руководитель
            brigades: rows.brigades.map((r) => ({ ...r, accrued: 0 })),
            cleaners: rows.cleaners.map((r) => ({ ...r, accrued: 0 })),
            cleanersTotal: { ...rows.cleanersTotal, accrued: 0 },
            ...(seesSales
              ? {}
              : {
                  managers: rows.managers.map((m) => ({
                    ...m,
                    amount: 0,
                    average: 0,
                  })),
                  services: rows.services.map((r) => ({ ...r, amount: 0 })),
                  extras: rows.extras.map((r) => ({ ...r, amount: 0 })),
                  clients: rows.clients.map((r) => ({ ...r, amount: 0 })),
                  clientsTotal: { ...rows.clientsTotal, amount: 0 },
                  sourceRows: rows.sourceRows.map((r) => ({ ...r, amount: 0 })),
                }),
            totals: {
              ...rows.totals,
              // сводная выручка компании и её производные — только касса
              revenue: 0,
              average: 0,
              discountTotal: 0,
              extrasRevenue: 0,
            },
          };
    }

    return result;
  }


  /**
   * Разрезы за выбранный период: кто сколько принял и что сколько принесло.
   *
   * Сводные цифры сверху отвечают на «сколько всего», но не на «за счёт кого
   * и чего». Раньше этих ответов в аналитике не было вовсе — руководитель
   * собирал их руками по воронке и ведомостям.
   *
   * Всё считается ОДНИМ условием периода — тем же, что и цифры выше, иначе
   * разрезы не сойдутся с итогом и доверие к аналитике пропадёт.
   */
  private async breakdowns(
    periodScope: Prisma.OrderWhereInput,
    paidInRange: Prisma.OrderWhereInput,
    dayRange?: { gte?: Date; lte?: Date },
  ) {
    const [orders, paid, extrasCatalogue, brigades, shiftGroups] =
      await Promise.all([
        // все обращения периода — для конверсии по менеджеру и источнику
        this.prisma.order.findMany({
          where: periodScope,
          select: {
            id: true,
            stage: true,
            source: true,
            managerId: true,
            manager: { select: { fullName: true } },
          },
        }),
        // оплаченные — для денег
        this.prisma.order.findMany({
          where: paidInRange,
          select: {
            id: true,
            source: true,
            serviceKey: true,
            cleaningType: true,
            finalPrice: true,
            estimatedPrice: true,
            discount: true,
            extras: true,
            customExtras: true,
            managerId: true,
            manager: { select: { fullName: true } },
            client: { select: { id: true, fullName: true } },
          },
        }),
        this.prisma.extraService.findMany({
          where: NOT_DELETED,
          select: { key: true, title: true, price: true, hasQty: true },
        }),
        this.prisma.brigade.findMany({
          select: {
            id: true,
            name: true,
            leader: { select: { fullName: true } },
          },
        }),
        this.prisma.shiftGroup.findMany({
          /*
           * Только выезды ОПЛАЧЕННЫХ заказов периода — по дате оплаты, как
           * выручка (решение владельца). Раньше брались все выезды по дню
           * выезда, включая заказы «в работе» и запланированные: «ЗП
           * клинеров» 6 900 при четырёх оплаченных заказах, и чистый доход
           * уходил в минус на стыке месяцев. Теперь выручка и зарплата
           * всегда об одних и тех же заказах.
           */
          where: { ...NOT_DELETED, order: paidInRange },
          orderBy: { date: 'asc' },
          select: {
            id: true,
            orderId: true,
            brigadeId: true,
            brigadeName: true,
            order: { select: { guestCleaners: true } },
            members: {
              select: { cleanerId: true, fullName: true, rate: true, isGuest: true },
            },
          },
        }),
      ]);

    const money = (o: { finalPrice: number | null; estimatedPrice: number }) =>
      o.finalPrice ?? o.estimatedPrice ?? 0;

    // ── менеджеры: обращения, оплачено, деньги, средний чек
    const byManager = new Map<
      string,
      { id: string | null; name: string; total: number; paid: number; amount: number }
    >();
    const mgrRow = (id: string | null, name: string) => {
      const key = id ?? 'none';
      if (!byManager.has(key)) {
        byManager.set(key, { id, name, total: 0, paid: 0, amount: 0 });
      }
      return byManager.get(key)!;
    };
    for (const o of orders) {
      mgrRow(o.managerId, o.manager?.fullName ?? 'без менеджера').total += 1;
    }
    for (const o of paid) {
      const row = mgrRow(o.managerId, o.manager?.fullName ?? 'без менеджера');
      row.paid += 1;
      row.amount += money(o);
    }
    const managers = [...byManager.values()]
      .map((r) => ({
        ...r,
        average: r.paid ? Math.round(r.amount / r.paid) : 0,
      }))
      .sort((a, b) => b.amount - a.amount || b.total - a.total);

    // ── услуги: сколько заказов и денег принесла каждая
    const byService = new Map<string, { key: string; label: string; count: number; amount: number }>();
    for (const o of paid) {
      const key = o.serviceKey || o.cleaningType;
      const label = TYPE_LABEL[o.cleaningType] ?? key;
      const row = byService.get(key) ?? { key, label, count: 0, amount: 0 };
      row.count += 1;
      row.amount += money(o);
      byService.set(key, row);
    }
    const services = [...byService.values()].sort((a, b) => b.amount - a.amount);

    // ── доп. услуги: сколько раз брали и на какую сумму
    const byExtra = new Map<string, { key: string; label: string; count: number; amount: number }>();
    for (const o of paid) {
      const chosen = (o.extras as Record<string, number> | null) ?? null;
      if (!chosen) continue;
      for (const [key, rawQty] of Object.entries(chosen)) {
        const item = extrasCatalogue.find((e) => e.key === key);
        if (!item) continue;
        const qty = Math.max(0, Math.round(Number(rawQty) || 0));
        if (qty === 0) continue;
        const row = byExtra.get(key) ?? { key, label: item.title, count: 0, amount: 0 };
        row.count += 1;
        row.amount += item.hasQty ? item.price * qty : item.price;
        byExtra.set(key, row);
      }
    }
    /*
     * Доп. услуги, вписанные СТРОКАМИ в заказ (customExtras) — основной
     * путь CRM. Раньше здесь считались только услуги с сайта (extras), и
     * плитка показывала «0 сомони», хотя менеджеры оформляли химчистку и
     * мойку матрасов каждый день. В счёт идут только отмеченные галочкой —
     * ровно те, что вошли в сумму заказа.
     *
     * Группируем по названию без хвоста «× N»: «Мойка матраса × 2» и
     * «Мойка матраса» — одна услуга. Ключ с префиксом custom: — чтобы
     * раскрытие отличало такие строки от ключей справочника.
     */
    for (const o of paid) {
      const rows = Array.isArray(o.customExtras)
        ? (o.customExtras as { title?: string; price?: number; checked?: boolean }[])
        : [];
      for (const r of rows) {
        if (!r?.checked || !r.title) continue;
        const label = String(r.title).replace(/\s*×\s*\d+\s*$/, '').trim() || String(r.title);
        const key = `custom:${label.toLowerCase()}`;
        const row = byExtra.get(key) ?? { key, label, count: 0, amount: 0 };
        row.count += 1;
        row.amount += Math.max(0, Math.round(Number(r.price) || 0));
        byExtra.set(key, row);
      }
    }
    const extras = [...byExtra.values()].sort((a, b) => b.amount - a.amount);

    // ── бригады и клинеры: выезды, смены, начислено
    const byBrigade = new Map<
      string,
      { id: string | null; name: string; leader: string | null; visits: number; shifts: number; accrued: number }
    >();
    const byCleaner = new Map<
      string,
      { id: string; name: string; shifts: number; accrued: number }
    >();
    const гостиУчтены = new Set<string>();
    for (const g of shiftGroups) {
      const итог = начислениеВыезда(g, гостиУчтены);
      const key = g.brigadeId ?? 'none';
      const info = brigades.find((b) => b.id === g.brigadeId);
      const row =
        byBrigade.get(key) ??
        {
          id: g.brigadeId,
          name: g.brigadeName ?? info?.name ?? 'без бригады',
          leader: info?.leader?.fullName ?? null,
          visits: 0,
          shifts: 0,
          accrued: 0,
        };
      row.visits += 1;
      row.shifts += итог.shifts;
      row.accrued += итог.accrued;
      byBrigade.set(key, row);

      for (const m of g.members) {
        if (!m.cleanerId) continue; // разовый клинер — без персонального разреза
        const c = byCleaner.get(m.cleanerId) ?? {
          id: m.cleanerId,
          name: m.fullName,
          shifts: 0,
          accrued: 0,
        };
        c.shifts += 1;
        c.accrued += m.rate;
        byCleaner.set(m.cleanerId, c);
      }
    }
    const brigadeRows = [...byBrigade.values()].sort((a, b) => b.visits - a.visits);
    const cleanerRows = [...byCleaner.values()]
      .sort((a, b) => b.shifts - a.shifts)
      .slice(0, 30);
    // итог по ВСЕМ клинерам периода — в таблице показаны первые 30
    const cleanersTotal = {
      cleaners: byCleaner.size,
      shifts: [...byCleaner.values()].reduce((s, c) => s + c.shifts, 0),
      accrued: [...byCleaner.values()].reduce((s, c) => s + c.accrued, 0),
    };

    // ── клиенты: топ по деньгам
    const byClient = new Map<string, { id: string; name: string; count: number; amount: number }>();
    for (const o of paid) {
      if (!o.client) continue;
      const row =
        byClient.get(o.client.id) ??
        { id: o.client.id, name: o.client.fullName, count: 0, amount: 0 };
      row.count += 1;
      row.amount += money(o);
      byClient.set(o.client.id, row);
    }
    const clients = [...byClient.values()]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 20);
    /*
     * Итог по ВСЕМ клиентам периода, а не по топу (решение владельца):
     * так строка «Итого» сходится с выручкой наверху страницы, а не
     * с произвольной десяткой.
     */
    const clientsTotal = {
      clients: byClient.size,
      count: [...byClient.values()].reduce((s, r) => s + r.count, 0),
      amount: [...byClient.values()].reduce((s, r) => s + r.amount, 0),
    };

    // ── источники: не только обращения, но и деньги
    const bySource = new Map<
      string,
      { source: string; label: string; total: number; paid: number; amount: number }
    >();
    const srcRow = (source: string) => {
      if (!bySource.has(source)) {
        bySource.set(source, {
          source,
          label: SOURCE_LABEL[source as LeadSource] ?? source,
          total: 0,
          paid: 0,
          amount: 0,
        });
      }
      return bySource.get(source)!;
    };
    for (const o of orders) srcRow(o.source).total += 1;
    for (const o of paid) {
      const row = srcRow(o.source);
      row.paid += 1;
      row.amount += money(o);
    }
    const sourceRows = [...bySource.values()].sort((a, b) => b.amount - a.amount);

    // ── итоги периода для карточек
    const revenue = paid.reduce((sum, o) => sum + money(o), 0);
    const discountTotal = paid.reduce((sum, o) => sum + (o.discount ?? 0), 0);
    const extrasRevenue = extras.reduce((sum, e) => sum + e.amount, 0);

    return {
      managers,
      services,
      extras,
      brigades: brigadeRows,
      cleaners: cleanerRows,
      cleanersTotal,
      clients,
      clientsTotal,
      sourceRows,
      totals: {
        paidOrders: paid.length,
        revenue,
        average: paid.length ? Math.round(revenue / paid.length) : 0,
        discountTotal,
        extrasRevenue,
      },
    };
  }

  /**
   * Расшифровка одной цифры с экрана аналитики.
   *
   * Правило кабинета: сводная цифра не тупик. Столбик диаграммы, сектор
   * «источники», карточка выручки — за каждым стоит конкретный список заказов,
   * и его должно быть видно в один клик, а не собирать руками через фильтры.
   *
   * Здесь важнее всего одно: срез считается ТЕМ ЖЕ условием, что и цифра над
   * ним. Иначе расшифровка «не сойдётся» с числом, которое её открыло, и
   * доверие к аналитике пропадёт быстрее, чем от любой ошибки в сумме.
   */
  async drilldown(
    user: AuthUser,
    metric: string,
    key?: string,
    from?: string,
    to?: string,
    period: AnalyticsPeriod = 'month',
  ) {
    /*
     * Права те же, что и у самих цифр: расшифровка не должна становиться
     * дырой, через которую менеджер увидит выручку компании или чужую
     * загруженность в обход `full()`.
     */
    const MONEY = ['revenuePeriod', 'revenueMoment', 'revenueDay', 'unpriced', 'noCloseDate', 'discounts'];
    const ALL_STAFF = [
      'managerActive',
      'managerPaid',
      'managerOrders',
      'managerPaidOrders',
    ];
    if (MONEY.includes(metric) && !seesFinance(user)) {
      throw new ForbiddenException('Финансовые данные доступны только руководителю');
    }
    if (ALL_STAFF.includes(metric) && !seesAll(user)) {
      throw new ForbiddenException('Загруженность сотрудников доступна руководству');
    }

    const scope = this.scope(user);
    const range = this.rangeOf(period, from, to);
    const hasRange = range.gte !== undefined || range.lte !== undefined;
    // воронка/типы/источники считаются по дате создания заказа
    const periodScope: Prisma.OrderWhereInput = hasRange
      ? { ...scope, createdAt: range }
      : scope;

    /*
     * Выезды бригады и смены клинера — не заказы, у них свой ответ.
     * «26 смен» в разрезе должно раскрываться в конкретные дни и адреса.
     */
    if (metric === 'brigadeVisits' || metric === 'cleanerShifts') {
      if (!seesAll(user)) {
        throw new ForbiddenException('Доступно руководству');
      }
      const dayRange = hasRange
        ? rangeUTC(
            range.gte ? dayKey(range.gte) : undefined,
            range.lte ? dayKey(range.lte) : undefined,
          )
        : undefined;
      const groups = await this.prisma.shiftGroup.findMany({
        where: {
          ...NOT_DELETED,
          // выезды оплаченных заказов периода — как и сама плитка «ЗП клинеров»
          order: {
            ...scope,
            stage: FunnelStage.PAID,
            ...(hasRange ? { closedAt: range } : {}),
          },
          ...(metric === 'brigadeVisits'
            ? { brigadeId: key === 'none' ? null : key }
            : { members: { some: { cleanerId: key } } }),
        },
        select: {
          id: true,
          date: true,
          address: true,
          startTime: true,
          status: true,
          brigadeName: true,
          managerName: true,
          // от какого клиента выезд и сколько стоил заказ (просьба владельца)
          orderId: true,
          order: {
            select: {
              finalPrice: true,
              estimatedPrice: true,
              guestCleaners: true,
              client: { select: { fullName: true, phone: true } },
            },
          },
          members: {
            select: { cleanerId: true, fullName: true, rate: true, role: true, isGuest: true },
          },
        },
        orderBy: { date: 'asc' },
        take: 300,
      });
      // разовые — из карточки заказа, один раз на заказ (см. начислениеВыезда)
      const гостиУчтены = new Set<string>();
      const итогПоВыезду = new Map(groups.map((g) => [g.id, начислениеВыезда(g, гостиУчтены)]));
      groups.reverse(); // показываем от свежих к старым, как раньше
      const клиент = (g: (typeof groups)[number]) => ({
        // по заказу строка открывает его карточку в воронке (просьба владельца)
        orderId: g.orderId ?? null,
        clientName: g.order?.client?.fullName ?? null,
        clientPhone: g.order?.client?.phone ?? null,
        orderPrice: showMoney && g.order ? priceOf(g.order) : null,
      });
      const showMoney = seesFinance(user);
      if (metric === 'brigadeVisits') {
        return {
          metric,
          key: key ?? null,
          kind: 'visits',
          rows: groups.map((g) => ({
            id: g.id,
            date: g.date,
            address: g.address,
            startTime: g.startTime,
            status: g.status,
            managerName: g.managerName,
            ...клиент(g),
            members: итогПоВыезду.get(g.id)!.names,
            shifts: итогПоВыезду.get(g.id)!.shifts,
            accrued: showMoney ? итогПоВыезду.get(g.id)!.accrued : null,
          })),
        };
      }
      // смены конкретного клинера: день, адрес, роль и ставка на выезде
      const rows = groups.map((g) => {
        const me = g.members.find((m) => m.cleanerId === key);
        return {
          id: g.id,
          date: g.date,
          address: g.address,
          startTime: g.startTime,
          status: g.status,
          brigadeName: g.brigadeName,
          ...клиент(g),
          role: me?.role ?? null,
          rate: showMoney ? (me?.rate ?? null) : null,
        };
      });
      return { metric, key: key ?? null, kind: 'shifts', rows };
    }
    // выручка — по дате закрытия
    const paidInRange: Prisma.OrderWhereInput = {
      ...scope,
      stage: FunnelStage.PAID,
      ...(hasRange ? { closedAt: range } : {}),
    };

    const activeStages: FunnelStage[] = [
      FunnelStage.NEW,
      FunnelStage.PROCESSING,
      FunnelStage.INSPECTION,
      FunnelStage.OFFER,
      FunnelStage.CONFIRMED,
      FunnelStage.IN_PROGRESS,
      FunnelStage.DONE,
    ];

    let where: Prisma.OrderWhereInput;
    switch (metric) {
      case 'type':
        where = { ...periodScope, cleaningType: key as any };
        break;
      case 'source':
        where = { ...periodScope, source: key as any };
        break;
      case 'conversionTotal':
        where = periodScope;
        break;
      /*
       * Скидки за период (просьба владельца): только оплаченные заказы, где
       * скидка больше нуля, — кому и сколько дали. Условие периода то же,
       * что у плитки «Скидки» (breakdowns): stage PAID + closedAt в диапазоне.
       */
      case 'discounts':
        where = {
          ...scope,
          stage: FunnelStage.PAID,
          ...(hasRange ? { closedAt: range } : {}),
          discount: { gt: 0 },
        };
        break;
      /*
       * Карточки дашборда. Они показывают положение дел СЕЙЧАС, а не за период,
       * поэтому диапазон здесь сознательно не применяется — иначе расшифровка
       * покажет меньше заказов, чем написано на карточке.
       */
      case 'stageNow':
        // расшифровка обязана сходиться с плиткой: та считает всю компанию
        where = { ...this.boardScope(user), stage: key as FunnelStage };
        break;
      case 'paidThisMonth':
        where = {
          ...this.boardScope(user),
          stage: FunnelStage.PAID,
          closedAt: this.rangeOf('month'),
        };
        break;
      /*
       * Разрезы за период: услуга, доп. услуга и клиент раскрываются в те же
       * оплаченные заказы, из которых сложилась их строка. Условие — то же,
       * что в breakdowns(): stage PAID + closedAt в диапазоне.
       */
      case 'serviceOrders': {
        const paidScope: Prisma.OrderWhereInput = {
          ...scope,
          stage: FunnelStage.PAID,
          ...(hasRange ? { closedAt: range } : {}),
        };
        const isBaseType = (Object.values(CleaningType) as string[]).includes(
          key ?? '',
        );
        where = {
          ...paidScope,
          OR: [
            { serviceKey: key },
            ...(isBaseType
              ? [{ serviceKey: null, cleaningType: key as CleaningType }]
              : []),
          ],
        };
        break;
      }
      case 'clientOrders':
        where = {
          ...scope,
          stage: FunnelStage.PAID,
          ...(hasRange ? { closedAt: range } : {}),
          clientId: key,
        };
        break;
      case 'extraOrders': {
        // extras — JSON «ключ → количество»: отбираем в памяти, где ключ выбран
        const paid = await this.prisma.order.findMany({
          where: {
            ...scope,
            stage: FunnelStage.PAID,
            ...(hasRange ? { closedAt: range } : {}),
          },
          select: { id: true, extras: true, customExtras: true },
        });
        /*
         * Ключ с префиксом custom: — доп. услуга, вписанная строкой в заказ;
         * без префикса — услуга из справочника сайта. Отбор строк тем же
         * правилом, что и сводка: отмеченные, название без хвоста «× N».
         */
        const customLabel = key?.startsWith('custom:')
          ? key.slice('custom:'.length)
          : null;
        const ids = paid
          .filter((o) => {
            if (customLabel !== null) {
              const rows = Array.isArray(o.customExtras)
                ? (o.customExtras as { title?: string; checked?: boolean }[])
                : [];
              return rows.some(
                (r) =>
                  r?.checked &&
                  String(r.title ?? '')
                    .replace(/\s*×\s*\d+\s*$/, '')
                    .trim()
                    .toLowerCase() === customLabel,
              );
            }
            const chosen = (o.extras as Record<string, number> | null) ?? null;
            return !!chosen && Number(chosen[key ?? '']) > 0;
          })
          .map((o) => o.id);
        where = { id: { in: ids } };
        break;
      }
      case 'extrasAllOrders': {
        /*
         * Раскрытие ПЛИТКИ «Доп. услуги»: заказы, где доп. услуги вообще
         * есть. Раньше плитка открывала все оплаченные заказы периода —
         * человек видел всю выручку под заголовком «Доп. услуги» и решал,
         * что цифра на плитке врёт.
         */
        const paid = await this.prisma.order.findMany({
          where: {
            ...scope,
            stage: FunnelStage.PAID,
            ...(hasRange ? { closedAt: range } : {}),
          },
          select: { id: true, extras: true, customExtras: true },
        });
        const ids = paid
          .filter((o) => {
            const rows = Array.isArray(o.customExtras)
              ? (o.customExtras as { checked?: boolean }[])
              : [];
            if (rows.some((r) => r?.checked)) return true;
            const chosen = (o.extras as Record<string, number> | null) ?? null;
            return !!chosen && Object.values(chosen).some((q) => Number(q) > 0);
          })
          .map((o) => o.id);
        where = { id: { in: ids } };
        break;
      }
      case 'conversionPaid':
        where = { ...periodScope, stage: FunnelStage.PAID };
        break;
      case 'conversionRejected':
        where = { ...periodScope, stage: FunnelStage.REJECTED };
        break;
      case 'revenuePeriod':
        where = paidInRange;
        break;
      // карточки «за день/неделю/месяц/квартал» живут по своему окну,
      // независимо от выбранного сверху периода — расшифровка тоже
      case 'revenueMoment': {
        const r = this.rangeOf((key as AnalyticsPeriod) ?? 'day');
        where = { ...scope, stage: FunnelStage.PAID, closedAt: r };
        break;
      }
      // один столбик графика «Доход за 14 дней» — конкретный день по Душанбе
      case 'revenueDay':
        where = {
          ...scope,
          stage: FunnelStage.PAID,
          closedAt: momentRange(key, key),
        };
        break;
      case 'managerActive':
        where = {
          ...NOT_DELETED,
          stage: { in: activeStages },
          managerId: key === 'none' ? null : key,
        };
        break;
      case 'managerPaid':
        where = {
          ...NOT_DELETED,
          stage: FunnelStage.PAID,
          managerId: key === 'none' ? null : key,
        };
        break;
      /*
       * Разрезы по менеджеру — за ВЫБРАННЫЙ период, в отличие от managerActive
       * и managerPaid, которые показывают текущую загруженность за всё время.
       */
      case 'managerOrders':
        where = { ...periodScope, managerId: key === 'none' ? null : key };
        break;
      case 'managerPaidOrders':
        where = { ...paidInRange, managerId: key === 'none' ? null : key };
        break;
      // сверка: заказы, которые молча выпадают из выручки
      case 'unpriced':
        where = {
          ...paidInRange,
          OR: [
            { finalPrice: { lte: 0 } },
            { finalPrice: null, estimatedPrice: { lte: 0 } },
          ],
        };
        break;
      case 'noCloseDate':
        where = { ...scope, stage: FunnelStage.PAID, closedAt: null };
        break;
      default:
        throw new BadRequestException('Неизвестный разрез аналитики');
    }

    const orders = await this.prisma.order.findMany({
      where,
      select: {
        id: true,
        createdAt: true,
        closedAt: true,
        stage: true,
        source: true,
        cleaningType: true,
        address: true,
        area: true,
        estimatedPrice: true,
        finalPrice: true,
        discount: true,
        client: { select: { id: true, fullName: true, phone: true } },
        manager: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    return {
      metric,
      key: key ?? null,
      count: orders.length,
      sum: orders.reduce((s, o) => s + priceOf(o), 0),
      // общая сумма скидок по срезу — для окна «Скидки за период»
      discountSum: orders.reduce((s, o) => s + (o.discount ?? 0), 0),
      orders: orders.map((o) => ({
        ...o,
        // цена до скидки: итог к оплате плюс скидка — «было → стало»
        priceBefore: priceOf(o) + (o.discount ?? 0),
        typeLabel: TYPE_LABEL[o.cleaningType] ?? o.cleaningType,
        sourceLabel: SOURCE_LABEL[o.source] ?? o.source,
        price: priceOf(o),
      })),
    };
  }

  /** Выручка по дням за последние N дней — для графика */
  private async revenueSeries(scope: Prisma.OrderWhereInput, days: number) {
    const start = startOfDay(new Date());
    start.setUTCDate(start.getUTCDate() - (days - 1));

    const orders = await this.prisma.order.findMany({
      where: { ...scope, stage: FunnelStage.PAID, closedAt: { gte: start } },
      select: { finalPrice: true, estimatedPrice: true, closedAt: true },
    });

    // ключ корзины — календарный день ПО ДУШАНБЕ, иначе вечерние заказы
    // попадают в соседние сутки
    const buckets = new Map<string, number>();
    const order: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start.getTime() + i * 24 * 60 * 60 * 1000);
      const key = dayKey(d);
      buckets.set(key, 0);
      order.push(key);
    }
    for (const o of orders) {
      if (!o.closedAt) continue;
      const key = dayKey(o.closedAt);
      if (buckets.has(key)) {
        buckets.set(key, (buckets.get(key) ?? 0) + priceOf(o));
      }
    }

    // расходы по дням — из книги, по дате операции (тоже по Душанбе)
    const spent = new Map<string, number>();
    const начислено = new Map<string, number>();
    const entries = await this.prisma.financeEntry.findMany({
      where: { ...NOT_DELETED, kind: FinanceKind.EXPENSE, date: { gte: start } },
      select: { amount: true, date: true, category: true },
    });
    for (const e of entries) {
      const key = dayKey(e.date);
      if (!buckets.has(key)) continue;
      // статья «ЗП клинеров» — на графике в зарплате клинеров, а не в расходах,
      // как и на плитках над ним
      const bucket = e.category === FinanceCategory.CLEANERS_SALARY ? начислено : spent;
      bucket.set(key, (bucket.get(key) ?? 0) + e.amount);
    }

    /*
     * ЗП клинеров по дням — из оплаченных смен: то же правило, что у плиток
     * «Чистый доход» и «ЗП клинеров». Без этого график показывал чистый
     * доход без зарплаты бригад и не сходился с плиткой над ним.
     */
    const выезды = await this.prisma.shiftGroup.findMany({
      where: {
        ...NOT_DELETED,
        order: { ...scope, stage: FunnelStage.PAID, closedAt: { gte: start } },
      },
      orderBy: { date: 'asc' },
      select: {
        orderId: true,
        order: { select: { closedAt: true, guestCleaners: true } },
        members: { select: { rate: true, isGuest: true, fullName: true } },
      },
    });
    const гостиУчтены = new Set<string>();
    for (const g of выезды) {
      const итог = начислениеВыезда(g, гостиУчтены);
      if (!g.order?.closedAt) continue;
      // день оплаты заказа — тот же, в который легла его выручка
      const key = dayKey(g.order.closedAt);
      if (buckets.has(key)) {
        начислено.set(key, (начислено.get(key) ?? 0) + итог.accrued);
      }
    }

    return order.map((key) => {
      const revenue = buckets.get(key) ?? 0;
      const expense = spent.get(key) ?? 0;
      const cleaners = начислено.get(key) ?? 0;
      return {
        // подпись оси по-русски, день.месяц: «28.07» (просьба владельца)
        date: `${key.slice(8, 10)}.${key.slice(5, 7)}`,
        day: key, // полная дата — по ней открывается расшифровка столбика
        revenue,
        expense,
        cleaners,
        net: revenue - expense - cleaners,
      };
    });
  }

  /** Все расходы из книги за период — для чистого дохода */
  private async expensesInRange(
    range: { gte?: Date; lte?: Date },
    categories?: FinanceCategory[],
  ): Promise<number> {
    const where: Prisma.FinanceEntryWhereInput = {
      ...NOT_DELETED,
      kind: FinanceKind.EXPENSE,
    };
    if (categories) where.category = { in: categories };
    if (range.gte || range.lte) where.date = range;
    const sum = await this.prisma.financeEntry.aggregate({
      where,
      _sum: { amount: true },
    });
    return sum._sum.amount ?? 0;
  }

  /**
   * Загруженность по сотрудникам.
   * Берём всех, кто реально ведёт заказы, а не только роль MANAGER: заказы
   * директора раньше не попадали в отчёт вообще, и сумма по строкам не сходилась
   * с общим числом заказов.
   */
  /**
   * KPI по каждому менеджеру за период.
   *
   * Всё считается по обращениям, СОЗДАННЫМ в периоде: сколько взял, сколько
   * довёл до оплаты, сколько потерял. Иначе конверсия сравнивала бы заявки
   * этого месяца с оплатами прошлого и всегда врала.
   *
   * Звонки — клиенты, у которых менеджер отметил тип разговора. Отдельного
   * журнала звонков в системе нет: тип ставится в карточке клиента, и вместе
   * с ним обновляется дата последнего контакта — по ней и считаем период.
   */
  private async managerKpi(
    periodScope: Prisma.OrderWhereInput,
    clientRange?: { gte?: Date; lte?: Date },
  ) {
    const hasClientRange =
      clientRange && (clientRange.gte !== undefined || clientRange.lte !== undefined);
    const clientWhere: Prisma.ClientWhereInput = { ...NOT_DELETED };
    const [users, orders, clientsNew, callRows] = await Promise.all([
      this.prisma.user.findMany({
        where: { ...NOT_DELETED },
        select: { id: true, fullName: true },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.order.findMany({
        where: periodScope,
        select: {
          stage: true,
          managerId: true,
          finalPrice: true,
          estimatedPrice: true,
          manager: { select: { fullName: true } },
        },
      }),
      this.prisma.client.groupBy({
        by: ['managerId'],
        where: hasClientRange
          ? { ...clientWhere, createdAt: clientRange }
          : clientWhere,
        _count: { _all: true },
      }),
      this.prisma.client.groupBy({
        by: ['managerId', 'callType'],
        where: hasClientRange
          ? { ...clientWhere, callType: { not: null }, lastContactAt: clientRange }
          : { ...clientWhere, callType: { not: null } },
        _count: { _all: true },
      }),
    ]);

    type Row = {
      id: string | null;
      name: string;
      calls: number;
      cold: number;
      neutral: number;
      hot: number;
      newClients: number;
      orders: number;
      paid: number;
      rejected: number;
      amount: number;
      conversion: number;
    };
    const by = new Map<string, Row>();
    const row = (id: string | null, name: string): Row => {
      const key = id ?? 'none';
      if (!by.has(key)) {
        by.set(key, {
          id,
          name,
          calls: 0,
          cold: 0,
          neutral: 0,
          hot: 0,
          newClients: 0,
          orders: 0,
          paid: 0,
          rejected: 0,
          amount: 0,
          conversion: 0,
        });
      }
      return by.get(key)!;
    };
    const nameOf = (id: string | null) =>
      users.find((u) => u.id === id)?.fullName ?? 'Без ответственного';

    const money = (o: { finalPrice: number | null; estimatedPrice: number }) =>
      o.finalPrice ?? o.estimatedPrice ?? 0;

    for (const o of orders) {
      const r = row(o.managerId, o.manager?.fullName ?? 'Без ответственного');
      r.orders += 1;
      if (o.stage === FunnelStage.PAID) {
        r.paid += 1;
        r.amount += money(o);
      }
      if (o.stage === FunnelStage.REJECTED) r.rejected += 1;
    }
    for (const g of clientsNew) {
      row(g.managerId, nameOf(g.managerId)).newClients += g._count._all;
    }
    for (const g of callRows) {
      const r = row(g.managerId, nameOf(g.managerId));
      r.calls += g._count._all;
      if (g.callType === CallType.COLD) r.cold += g._count._all;
      if (g.callType === CallType.NEUTRAL) r.neutral += g._count._all;
      if (g.callType === CallType.HOT) r.hot += g._count._all;
    }

    return [...by.values()]
      .map((r) => ({
        ...r,
        conversion: r.orders ? Math.round((r.paid / r.orders) * 100) : 0,
      }))
      // сотрудники, за которыми в периоде вообще ничего нет, — это шум
      .filter((r) => r.orders > 0 || r.calls > 0 || r.newClients > 0)
      .sort((a, b) => b.paid - a.paid || b.orders - a.orders);
  }

  private async managerWorkload() {
    const activeStages: FunnelStage[] = [
      FunnelStage.NEW,
      FunnelStage.PROCESSING,
      FunnelStage.INSPECTION,
      FunnelStage.OFFER,
      FunnelStage.CONFIRMED,
      FunnelStage.IN_PROGRESS,
      FunnelStage.DONE,
    ];

    const [users, activeGroups, paidGroups, unassignedActive, unassignedPaid] =
      await Promise.all([
        this.prisma.user.findMany({
          where: { ...NOT_DELETED },
          select: { id: true, fullName: true, role: true },
          orderBy: { fullName: 'asc' },
        }),
        this.prisma.order.groupBy({
          by: ['managerId'],
          where: {
            ...NOT_DELETED,
            stage: { in: activeStages },
            managerId: { not: null },
          },
          _count: { _all: true },
        }),
        this.prisma.order.groupBy({
          by: ['managerId'],
          where: {
            ...NOT_DELETED,
            stage: FunnelStage.PAID,
            managerId: { not: null },
          },
          _count: { _all: true },
        }),
        this.prisma.order.count({
          where: { ...NOT_DELETED, stage: { in: activeStages }, managerId: null },
        }),
        this.prisma.order.count({
          where: { ...NOT_DELETED, stage: FunnelStage.PAID, managerId: null },
        }),
      ]);

    const activeBy = new Map(
      activeGroups.map((g) => [g.managerId, g._count._all]),
    );
    const paidBy = new Map(paidGroups.map((g) => [g.managerId, g._count._all]));

    const rows = users
      .map((u) => ({
        id: u.id,
        name: u.fullName,
        active: activeBy.get(u.id) ?? 0,
        paid: paidBy.get(u.id) ?? 0,
      }))
      // сотрудников без единого заказа в отчёте не показываем — это шум
      .filter((r) => r.active > 0 || r.paid > 0);

    // заказы без ответственного тоже должны быть видны, иначе итог не сойдётся
    if (unassignedActive > 0 || unassignedPaid > 0) {
      rows.push({
        id: 'unassigned',
        name: 'Без ответственного',
        active: unassignedActive,
        paid: unassignedPaid,
      });
    }
    return rows;
  }
}

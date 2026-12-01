import { Worksheet } from 'exceljs';
import { formatDate, formatDateTime } from '../common/time/dushanbe';
import { basePay } from './checks/reports';
import { groupBy, LIMITS, sum } from './checks/finding';
import { isStale } from './checks/people';
import { LEVEL_ORDER } from './checks';
import {
  daysBetween,
  Facts,
  Finding,
  Level,
  nameKey,
  NO_MANAGER,
  OrderFact,
  ru,
} from './facts';
import {
  ACTION_LABEL,
  ENTITY_LABEL,
  REPORT_STATUS,
  showValue,
  STAGE_LABEL,
  VISIT_STATUS,
} from './labels';
import { ComparedPeriod } from './period';
import {
  addHeading,
  addTable,
  Book,
  COLOR,
  HOME,
  LEVEL_LABEL,
  linkFont,
  MONEY,
  pause,
  sheetLink,
  solid,
  styleHeader,
  writeBook,
} from './workbook';

/** Цифры плиток аналитики за один период */
export interface PeriodTotals {
  revenue: number;
  /** Плитка «ЗП клинеров»: начислено по выездам и выплаты из книги */
  cleaners: number;
  /** Из неё — только начисленное по выездам */
  cleanersAccrued: number;
  staffPay: number;
  expenses: number;
  ownerExpenses: number;
  /** Вся книга расходов */
  bookTotal: number;
  net: number;
  paidOrders: number;
  average: number;
  leads: number;
  conversion: number;
  rejected: number;
  discounts: number;
  extras: number;
}

export interface ReportInput {
  facts: Facts;
  findings: Finding[];
  current: PeriodTotals;
  previous: PeriodTotals | null;
  compared: ComparedPeriod | null;
  categories: { label: string; amount: number; previous: number | null }[];
  extras: { label: string; count: number; amount: number }[];
  /** Адрес CRM для ссылок на заказы; null — ссылок не будет */
  crmUrl: string | null;
  /** С какого дня сохранилась история изменений */
  historyFrom: string;
  createdAt: Date;
}

const yes = (v: boolean) => (v ? 'Да' : 'Нет');
const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const inPeriod = (o: OrderFact) => o.inFunnel || o.inRevenue;
const payOf = (o: OrderFact) => o.staffPay + o.guestPay + o.guestPayMissed;
const left = (o: OrderFact) => (o.stage === 'REJECTED' ? 0 : o.debt);

/** Готовый файл отчёта */
export function buildReport(input: ReportInput): Promise<Buffer> {
  const { facts } = input;
  const link: Link = (orderId) =>
    orderId && input.crmUrl ? `${input.crmUrl}/funnel?order=${orderId}` : null;
  const dynamics = dynamicsOf(facts);

  // листы идут строго по порядку: записанный лист изменить уже нельзя
  return writeBook(input.createdAt, async (wb) => {
    await homeSheet(wb, input, dynamics.rows);
    await findingsSheet(wb, input, link);
    await dynamicsSheet(wb, dynamics);
    await ordersSheet(wb, input, link);
    await debtsSheet(wb, facts, link);
    await moneySheets(wb, facts, link);
    await managersSheet(wb, input);
    await lostSheet(wb, facts, link);
    await staffSheets(wb, facts, link);
    await reportsSheet(wb, facts, link);
    await sourcesSheet(wb, input);
    await clientsSheet(wb, facts);
    await historySheets(wb, input, link);
  });
}

type Link = (orderId: string | null) => string | null;

async function findingsSheet(wb: Book, input: ReportInput, link: Link): Promise<void> {
  await addTable(wb, {
    name: 'Проверить',
    title: 'Что проверить',
    tab: COLOR.red,
    notes: [
      'Это поводы для проверки, а не обвинения: у многих случаев есть обычная причина. Сначала идут срочные, затем — самые большие суммы.',
      `Долги и заявки без движения показаны по состоянию на ${ru(input.facts.today)}, включая заказы прошлых периодов.`,
    ],
    emptyText: 'Проверять нечего: отметок за этот период нет',
    rows: input.findings,
    columns: [
      {
        title: 'Срочность',
        width: 14,
        value: (f) => LEVEL_LABEL[f.level],
        fill: (f) => COLOR[f.level],
      },
      { title: 'Что проверить', width: 28, value: (f) => f.title },
      { title: 'Подробности', width: 52, value: (f) => f.details },
      { title: 'Сумма для проверки', width: 14, kind: 'money', value: (f) => f.amount },
      { title: 'Кого спросить', width: 18, value: (f) => f.who },
      { title: 'Дата', width: 12, kind: 'day', value: (f) => f.day },
      { title: 'Клиент или объект', width: 24, value: (f) => f.subject },
      { title: 'Телефон', width: 18, value: (f) => f.phone },
      { title: 'Как проверить', width: 52, value: (f) => f.howTo },
      { title: 'Раздел', width: 20, value: (f) => f.topic },
      { title: 'Заказ', width: 11, kind: 'link', value: (f) => link(f.orderId) },
    ],
  });
}

interface DayRow {
  key: string;
  leads: number;
  paid: number;
  revenue: number;
  discounts: number;
  cleaners: number;
  book: number;
}

/** По дням до двух месяцев, дальше — по месяцам */
function dynamicsOf(facts: Facts): { rows: DayRow[]; byDay: boolean } {
  const byDay = !!facts.from && daysBetween(facts.from, facts.to ?? facts.today) < 62;
  const rows = new Map<string, DayRow>();
  const at = (day: string | null): DayRow => {
    const key = day ? (byDay ? day : day.slice(0, 7)) : '';
    let row = rows.get(key);
    if (!row) {
      row = { key, leads: 0, paid: 0, revenue: 0, discounts: 0, cleaners: 0, book: 0 };
      rows.set(key, row);
    }
    return row;
  };
  for (const o of facts.orders) {
    if (o.inFunnel) at(o.day).leads += 1;
    if (!o.inRevenue) continue;
    const row = at(o.closedDay);
    row.paid += 1;
    row.revenue += o.price;
    row.discounts += o.discount;
    row.cleaners += o.staffPay + o.guestPay;
  }
  for (const e of facts.entries) if (e.kind === 'EXPENSE') at(e.day).book += e.amount;

  return { rows: [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)), byDay };
}

async function dynamicsSheet(
  wb: Book,
  { rows, byDay }: ReturnType<typeof dynamicsOf>,
): Promise<void> {
  const label = (key: string) =>
    !key ? 'Без даты' : byDay ? ru(key) : `${key.slice(5, 7)}.${key.slice(0, 4)}`;
  const net = (r: DayRow) => r.revenue - r.cleaners - r.book;

  await addTable(wb, {
    name: 'Динамика',
    title: byDay ? 'Динамика по дням' : 'Динамика по месяцам',
    notes: ['Показаны только дни или месяцы, в которых были заявки, оплаты или расходы.'],
    rows,
    columns: [
      { title: byDay ? 'День' : 'Месяц', width: 18, value: (r) => label(r.key) },
      { title: 'Заявок', width: 10, kind: 'number', value: (r) => r.leads, total: true },
      { title: 'Оплачено заказов', width: 12, kind: 'number', value: (r) => r.paid, total: true },
      { title: 'Выручка', width: 14, kind: 'money', value: (r) => r.revenue, total: true },
      { title: 'Скидки', width: 12, kind: 'money', value: (r) => r.discounts, total: true },
      {
        title: 'ЗП клинеров по выездам',
        width: 16,
        kind: 'money',
        value: (r) => r.cleaners,
        total: true,
      },
      { title: 'Расходы из книги', width: 14, kind: 'money', value: (r) => r.book, total: true },
      {
        title: 'Чистый доход',
        width: 14,
        kind: 'money',
        value: net,
        total: true,
        fill: (r) => (net(r) < 0 ? COLOR.HIGH : undefined),
      },
    ],
  });
}

async function ordersSheet(wb: Book, input: ReportInput, link: Link): Promise<void> {
  const marks = new Map<string, Level>();
  for (const f of input.findings) {
    if (!f.orderId) continue;
    const was = marks.get(f.orderId);
    if (!was || LEVEL_ORDER[f.level] < LEVEL_ORDER[was]) marks.set(f.orderId, f.level);
  }
  const mark = (o: OrderFact) => marks.get(o.id);
  const sold = (v: (o: OrderFact) => number | null) => (o: OrderFact) =>
    o.inRevenue ? v(o) : null;

  await addTable(wb, {
    name: 'Заказы',
    title: 'Заказы',
    freeze: 1,
    notes: [
      'Зарплата и прибыль показаны только по заказам, вошедшим в выручку. Из прибыли заказа не вычтены общие расходы компании: аренда, реклама и другие.',
      '«По расчёту CRM» и «По прайсу» считаются по сегодняшним ценам. Если прайс меняли, старые заказы могут отличаться.',
    ],
    rows: input.facts.orders.filter(inPeriod),
    columns: [
      { title: 'Клиент', width: 24, value: (o) => o.clientName },
      {
        title: 'Отметка',
        width: 14,
        value: (o) => {
          const level = mark(o);
          return level ? LEVEL_LABEL[level] : null;
        },
        fill: (o) => {
          const level = mark(o);
          return level ? COLOR[level] : undefined;
        },
      },
      { title: 'Дата оформления', width: 13, kind: 'day', value: (o) => o.day },
      { title: 'Внесён в CRM', width: 13, kind: 'day', value: (o) => o.registeredDay },
      { title: 'Уборка с', width: 12, kind: 'day', value: (o) => o.cleaningStart },
      { title: 'Уборка по', width: 12, kind: 'day', value: (o) => o.cleaningEnd },
      { title: 'Этап', width: 18, value: (o) => STAGE_LABEL[o.stage] },
      { title: 'Ответственный', width: 18, value: (o) => o.managerName ?? NO_MANAGER },
      { title: 'Услуга', width: 20, value: (o) => o.service },
      { title: 'Объём', width: 9, kind: 'number', value: (o) => o.units || null },
      { title: 'Единица', width: 9, value: (o) => (o.units ? o.unit : null) },
      { title: 'Цена за единицу', width: 11, kind: 'money', value: (o) => o.unitPrice },
      { title: 'По прайсу', width: 10, kind: 'money', value: (o) => o.tariffPrice },
      { title: 'По расчёту CRM', width: 12, kind: 'money', value: (o) => o.calcTotal },
      { title: 'Сумма вписана вручную', width: 12, value: (o) => yes(o.isManualPrice) },
      { title: 'Цена до скидки', width: 12, kind: 'money', value: (o) => o.priceBefore },
      { title: 'Скидка', width: 10, kind: 'money', value: (o) => o.discount, total: true },
      {
        title: 'Скидка, %',
        width: 10,
        kind: 'percent',
        value: (o) => (o.discount ? share(o.discount, o.priceBefore) : null),
      },
      { title: 'Цена', width: 12, kind: 'money', value: (o) => o.price },
      { title: 'Оплачено', width: 12, kind: 'money', value: (o) => o.paid, total: true },
      {
        title: 'Из них наличными',
        width: 12,
        kind: 'money',
        value: (o) => o.cash,
        total: true,
      },
      { title: 'Осталось оплатить', width: 12, kind: 'money', value: left, total: true },
      { title: 'Вошёл в выручку', width: 11, value: (o) => yes(o.inRevenue) },
      { title: 'Выручка', width: 12, kind: 'money', value: sold((o) => o.price), total: true },
      { title: 'ЗП штатных', width: 12, kind: 'money', value: sold((o) => o.staffPay), total: true },
      {
        title: 'ЗП разовых',
        width: 12,
        kind: 'money',
        value: sold((o) => o.guestPay + o.guestPayMissed),
        total: true,
      },
      {
        title: 'Расходы заказа',
        width: 12,
        kind: 'money',
        value: sold((o) => o.expenses),
        total: true,
      },
      {
        title: 'Прибыль',
        width: 12,
        kind: 'money',
        value: sold((o) => o.profit),
        total: true,
        fill: (o) => (o.inRevenue && o.profit < 0 ? COLOR.HIGH : undefined),
      },
      {
        title: 'Рентабельность',
        width: 16,
        kind: 'percent',
        value: sold((o) => share(o.profit, o.price)),
      },
      { title: 'Команда', width: 34, value: (o) => o.team.map((t) => t.name).join(', ') },
      {
        title: 'Разовые клинеры',
        width: 28,
        value: (o) => o.guests.map((g) => `${g.fullName} — ${g.rate}`).join('; '),
      },
      { title: 'Источник', width: 18, value: (o) => o.source },
      { title: 'От кого', width: 18, value: (o) => o.sourceDetail },
      { title: 'Телефон', width: 18, value: (o) => o.phone },
      { title: 'Адрес', width: 34, value: (o) => o.address },
      { title: 'Причина отказа', width: 28, value: (o) => o.rejectionReason },
      { title: 'Заказ', width: 11, kind: 'link', value: (o) => link(o.id) },
    ],
  });
}

async function debtsSheet(wb: Book, facts: Facts, link: Link): Promise<void> {
  const days = (o: OrderFact) =>
    o.cleaningEnd ? daysBetween(o.cleaningEnd, facts.today) : null;
  await addTable(wb, {
    name: 'Долги',
    title: `Долги на ${ru(facts.today)}`,
    notes: [
      'Начатые, выполненные и закрытые заказы, оплаченные не полностью, за всё время до конца выбранного периода.',
      `Цветом выделены долги, с уборки по которым прошло ${LIMITS.debtDays} дней и больше.`,
    ],
    emptyText: 'Долгов нет',
    rows: facts.orders
      .filter((o) => ['IN_PROGRESS', 'DONE', 'PAID'].includes(o.stage) && o.debt > 0)
      .sort((a, b) => b.debt - a.debt),
    columns: [
      { title: 'Клиент', width: 26, value: (o) => o.clientName },
      { title: 'Телефон', width: 18, value: (o) => o.phone },
      { title: 'Цена', width: 12, kind: 'money', value: (o) => o.price, total: true },
      { title: 'Оплачено', width: 12, kind: 'money', value: (o) => o.paid, total: true },
      { title: 'Долг', width: 12, kind: 'money', value: (o) => o.debt, total: true },
      { title: 'Уборка закончилась', width: 14, kind: 'day', value: (o) => o.cleaningEnd },
      {
        title: 'Дней после уборки',
        width: 12,
        kind: 'number',
        value: (o) => {
          const n = days(o);
          return n !== null && n >= 0 ? n : null;
        },
        fill: (o) => {
          const n = days(o) ?? 0;
          if (n < LIMITS.debtDays) return undefined;
          return n >= LIMITS.oldDebtDays ? COLOR.HIGH : COLOR.MEDIUM;
        },
      },
      { title: 'Этап', width: 18, value: (o) => STAGE_LABEL[o.stage] },
      { title: 'Ответственный', width: 20, value: (o) => o.managerName ?? NO_MANAGER },
      { title: 'Адрес', width: 34, value: (o) => o.address },
      { title: 'Заказ', width: 11, kind: 'link', value: (o) => link(o.id) },
    ],
  });
}

async function moneySheets(wb: Book, facts: Facts, link: Link): Promise<void> {
  await addTable(wb, {
    name: 'Оплаты',
    title: 'Оплаты клиентов',
    notes: [
      'Платежи, полученные за период. Их сумма может отличаться от выручки: выручка — это закрытые заказы, а здесь есть и предоплаты.',
    ],
    rows: facts.payments,
    columns: [
      { title: 'Деньги получены', width: 13, kind: 'day', value: (p) => p.day },
      { title: 'Внесены в CRM', width: 13, kind: 'day', value: (p) => p.createdDay },
      {
        title: 'Дней до внесения',
        width: 12,
        kind: 'number',
        value: (p) => daysBetween(p.day, p.createdDay),
        fill: (p) =>
          p.createdById && daysBetween(p.day, p.createdDay) >= LIMITS.lateEntryDays
            ? COLOR.MEDIUM
            : undefined,
      },
      { title: 'Клиент', width: 26, value: (p) => p.clientName },
      { title: 'Телефон', width: 18, value: (p) => p.phone },
      { title: 'Сумма', width: 12, kind: 'money', value: (p) => p.amount, total: true },
      { title: 'Способ', width: 18, value: (p) => p.channel },
      { title: 'Кто внёс', width: 20, value: (p) => p.createdByName ?? 'Система' },
      { title: 'Ответственный за заказ', width: 20, value: (p) => p.managerName ?? NO_MANAGER },
      { title: 'Примечание', width: 34, value: (p) => p.note },
      { title: 'Заказ', width: 11, kind: 'link', value: (p) => link(p.orderId) },
    ],
  });

  await addTable(wb, {
    name: 'Доходы и расходы',
    title: 'Книга доходов и расходов',
    rows: facts.entries,
    columns: [
      { title: 'Дата', width: 12, kind: 'day', value: (e) => e.day },
      { title: 'Внесено в CRM', width: 13, kind: 'day', value: (e) => e.createdDay },
      { title: 'Тип', width: 10, value: (e) => (e.kind === 'INCOME' ? 'Доход' : 'Расход') },
      { title: 'Статья', width: 22, value: (e) => e.categoryLabel },
      { title: 'Название', width: 34, value: (e) => e.title },
      { title: 'Комментарий', width: 34, value: (e) => e.comment },
      {
        title: 'Доход',
        width: 12,
        kind: 'money',
        value: (e) => (e.kind === 'INCOME' ? e.amount : null),
        total: true,
      },
      {
        title: 'Расход',
        width: 12,
        kind: 'money',
        value: (e) => (e.kind === 'EXPENSE' ? e.amount : null),
        total: true,
      },
      { title: 'Способ', width: 16, value: (e) => e.channel },
      { title: 'Кто внёс', width: 20, value: (e) => e.createdByName ?? 'Система' },
      {
        title: 'Как создана',
        width: 22,
        value: (e) =>
          !e.manual ? 'Автоматически' : e.hasAutoKey ? 'Исправлена вручную' : 'Вручную',
        fill: (e) => (e.manual && e.hasAutoKey ? COLOR.MEDIUM : undefined),
      },
      { title: 'Клиент', width: 24, value: (e) => e.clientName },
      { title: 'Заказ', width: 11, kind: 'link', value: (e) => link(e.orderId) },
    ],
  });
}

async function managersSheet(wb: Book, input: ReportInput): Promise<void> {
  const { facts, findings } = input;
  const rows = groupBy(facts.orders, (o) => o.managerId ?? '').map((own) => {
    const { managerId, managerName } = own[0];
    const created = own.filter((o) => o.inFunnel);
    const sold = own.filter((o) => o.inRevenue);
    const rejected = created.filter((o) => o.stage === 'REJECTED');
    const stale = own.filter((o) => isStale(o, facts.today));
    const revenue = sum(sold.map((o) => o.price));
    const discount = sum(sold.map((o) => o.discount));
    const got = facts.payments.filter((p) => p.managerId === managerId);
    const cash = sum(got.filter((p) => p.method === 'CASH').map((p) => p.amount));
    const marks = (level: Level) =>
      findings.filter((f) => f.who === managerName && !!managerName && f.level === level).length;
    return {
      name: managerName ?? NO_MANAGER,
      leads: created.length,
      conversion: share(created.filter((o) => o.stage === 'PAID').length, created.length),
      rejected: rejected.length,
      rejectedSum: sum(rejected.map((o) => o.price)),
      stale: stale.length,
      staleSum: sum(stale.map((o) => o.price)),
      paid: sold.length,
      revenue,
      average: sold.length ? Math.round(revenue / sold.length) : null,
      profit: sum(sold.map((o) => o.profit)),
      discount,
      discountShare: share(discount, revenue + discount),
      manualCut: sum(
        sold
          .filter((o) => o.isManualPrice && o.price < o.calcTotal)
          .map((o) => o.calcTotal - o.price),
      ),
      debt: sum(
        own.filter((o) => ['IN_PROGRESS', 'DONE', 'PAID'].includes(o.stage)).map((o) => o.debt),
      ),
      payments: sum(got.map((p) => p.amount)),
      cash,
      cashShare: share(cash, sum(got.map((p) => p.amount))),
      high: marks('HIGH'),
      medium: marks('MEDIUM'),
      low: marks('LOW'),
    };
  });
  type Row = (typeof rows)[number];

  await addTable<Row>(wb, {
    name: 'Менеджеры',
    title: 'Работа менеджеров',
    freeze: 1,
    notes: [
      'Сравнивайте менеджеров между собой. Сильное отличие — повод разобраться, а не вывод о человеке.',
      'Отметки считаются, если на листе «Проверить» в столбце «Кого спросить» указан этот человек.',
    ],
    rows: rows.sort((a, b) => b.revenue - a.revenue || b.leads - a.leads),
    columns: [
      { title: 'Менеджер', width: 22, value: (r) => r.name },
      { title: 'Заявок', width: 9, kind: 'number', value: (r) => r.leads, total: true },
      { title: 'Конверсия в оплату', width: 12, kind: 'percent', value: (r) => r.conversion },
      { title: 'Отказов', width: 10, kind: 'number', value: (r) => r.rejected, total: true },
      { title: 'Сумма отказов', width: 12, kind: 'money', value: (r) => r.rejectedSum, total: true },
      {
        title: 'Заявок без движения',
        width: 12,
        kind: 'number',
        value: (r) => r.stale,
        total: true,
        fill: (r) => (r.stale ? COLOR.MEDIUM : undefined),
      },
      {
        title: 'Сумма без движения',
        width: 12,
        kind: 'money',
        value: (r) => r.staleSum,
        total: true,
      },
      { title: 'Оплачено заказов', width: 11, kind: 'number', value: (r) => r.paid, total: true },
      { title: 'Выручка', width: 13, kind: 'money', value: (r) => r.revenue, total: true },
      { title: 'Средний чек', width: 11, kind: 'money', value: (r) => r.average },
      { title: 'Прибыль заказов', width: 13, kind: 'money', value: (r) => r.profit, total: true },
      { title: 'Скидки', width: 11, kind: 'money', value: (r) => r.discount, total: true },
      { title: 'Скидки, %', width: 10, kind: 'percent', value: (r) => r.discountShare },
      {
        title: 'Цены снижены вручную на',
        width: 13,
        kind: 'money',
        value: (r) => r.manualCut,
        total: true,
      },
      {
        title: 'Долги клиентов',
        width: 12,
        kind: 'money',
        value: (r) => r.debt,
        total: true,
        fill: (r) => (r.debt ? COLOR.LOW : undefined),
      },
      { title: 'Получено оплат', width: 13, kind: 'money', value: (r) => r.payments, total: true },
      { title: 'Из них наличными', width: 13, kind: 'money', value: (r) => r.cash, total: true },
      { title: 'Доля наличных', width: 11, kind: 'percent', value: (r) => r.cashShare },
      {
        title: 'Срочно',
        width: 10,
        kind: 'number',
        value: (r) => r.high,
        fill: (r) => (r.high ? COLOR.HIGH : undefined),
      },
      {
        title: 'Проверить',
        width: 11,
        kind: 'number',
        value: (r) => r.medium,
        fill: (r) => (r.medium ? COLOR.MEDIUM : undefined),
      },
      {
        title: 'Обратить внимание',
        width: 12,
        kind: 'number',
        value: (r) => r.low,
        fill: (r) => (r.low ? COLOR.LOW : undefined),
      },
    ],
  });
}

async function lostSheet(wb: Book, facts: Facts, link: Link): Promise<void> {
  const rejected = (o: OrderFact) => o.stage === 'REJECTED';
  await addTable(wb, {
    name: 'Потерянные заявки',
    title: 'Потерянные заявки',
    notes: [
      `Здесь отказы за период и все заявки, к которым не прикасались ${LIMITS.staleDays} дней и больше и где не назначен следующий шаг.`,
    ],
    emptyText: 'Потерянных заявок нет',
    rows: facts.orders
      .filter((o) => (rejected(o) && o.inFunnel) || isStale(o, facts.today))
      .sort((a, b) => b.price - a.price),
    columns: [
      { title: 'Клиент', width: 26, value: (o) => o.clientName },
      { title: 'Телефон', width: 18, value: (o) => o.phone },
      {
        title: 'Что случилось',
        width: 16,
        value: (o) => (rejected(o) ? 'Отказ' : 'Без движения'),
        fill: (o) => (rejected(o) ? COLOR.HIGH : COLOR.MEDIUM),
      },
      { title: 'Сумма', width: 12, kind: 'money', value: (o) => o.price, total: true },
      {
        title: 'Причина отказа',
        width: 36,
        value: (o) => (rejected(o) ? (o.rejectionReason ?? 'Не указана') : null),
      },
      { title: 'Дата оформления', width: 13, kind: 'day', value: (o) => o.day },
      { title: 'Последнее действие', width: 14, kind: 'day', value: (o) => o.lastTouchDay },
      {
        title: 'Дней без движения',
        width: 12,
        kind: 'number',
        value: (o) => (rejected(o) ? null : daysBetween(o.lastTouchDay, facts.today)),
      },
      { title: 'Этап', width: 18, value: (o) => STAGE_LABEL[o.stage] },
      { title: 'Ответственный', width: 20, value: (o) => o.managerName ?? NO_MANAGER },
      { title: 'Услуга', width: 20, value: (o) => o.service },
      { title: 'Источник', width: 18, value: (o) => o.source },
      { title: 'Заказ', width: 11, kind: 'link', value: (o) => link(o.id) },
    ],
  });
}

async function staffSheets(wb: Book, facts: Facts, link: Link): Promise<void> {
  const people = facts.visits.flatMap((v) => v.people.map((p) => ({ v, p })));
  const paidWork = people.filter((x) => x.v.inPay);

  const staff = facts.cleaners
    .map((c) => {
      const shifts = facts.shifts.filter((s) => s.cleanerId === c.id);
      const visits = paidWork.filter((x) => x.p.cleanerId === c.id);
      const accrued = sum(shifts.map((s) => s.rate));
      const fines = sum(facts.fines.filter((f) => f.cleanerId === c.id).map((f) => f.amount));
      return {
        name: c.name,
        status: c.deletedDay ? 'Удалён' : c.isActive ? 'В штате' : 'Отключён',
        brigade: c.brigade,
        rate: c.rate as number | null,
        shifts: shifts.length,
        accrued,
        fines,
        toPay: accrued - fines,
        bonuses: sum(
          facts.bonuses.filter((b) => b.cleanerId === c.id).map((b) => b.amount),
        ),
        visits: visits.length,
        visitPay: sum(visits.map((x) => x.p.rate)),
      };
    })
    .filter((r) => r.status === 'В штате' || r.shifts || r.visits || r.fines || r.bonuses);

  // разовые карточки не имеют — складываем по имени
  const guests = groupBy(
    paidWork.filter((x) => !x.p.cleanerId),
    (x) => nameKey(x.p.name),
  ).map((list) => ({
    name: list[0].p.name,
    status: 'Разовый',
    brigade: null,
    rate: null,
    shifts: 0,
    accrued: 0,
    fines: 0,
    toPay: 0,
    bonuses: 0,
    visits: list.length,
    visitPay: sum(list.map((x) => x.p.rate)),
  }));

  await addTable(wb, {
    name: 'Клинеры',
    title: 'Клинеры',
    freeze: 1,
    notes: [
      'Смены считаются по дням работы, как в разделе «Смены и выезды», а «ЗП клинеров» в аналитике — по оплаченным заказам. Поэтому суммы могут отличаться.',
    ],
    rows: [...staff, ...guests].sort(
      (a, b) => b.accrued + b.visitPay - (a.accrued + a.visitPay) || a.name.localeCompare(b.name),
    ),
    columns: [
      { title: 'Клинер', width: 26, value: (r) => r.name },
      {
        title: 'Статус',
        width: 12,
        value: (r) => r.status,
        fill: (r) => (r.status === 'Удалён' ? COLOR.HIGH : undefined),
      },
      { title: 'Бригада', width: 18, value: (r) => r.brigade },
      { title: 'Ставка сейчас', width: 11, kind: 'money', value: (r) => r.rate },
      { title: 'Смен', width: 9, kind: 'number', value: (r) => r.shifts, total: true },
      { title: 'Начислено за смены', width: 13, kind: 'money', value: (r) => r.accrued, total: true },
      { title: 'Штрафы', width: 11, kind: 'money', value: (r) => r.fines, total: true },
      { title: 'К выплате за смены', width: 13, kind: 'money', value: (r) => r.toPay, total: true },
      { title: 'Премии', width: 11, kind: 'money', value: (r) => r.bonuses, total: true },
      {
        title: 'Выездов по оплаченным заказам',
        width: 15,
        kind: 'number',
        value: (r) => r.visits,
        total: true,
      },
      {
        title: 'Начислено по оплаченным заказам',
        width: 16,
        kind: 'money',
        value: (r) => r.visitPay,
        total: true,
      },
    ],
  });

  await addTable(wb, {
    name: 'Выезды',
    title: 'Выезды: кто, где и за сколько работал',
    notes: [
      'Каждая строка — один человек на одном выезде. Сумма столбца «Вошло в ЗП клинеров» совпадает с начислениями по выездам в аналитике.',
    ],
    rows: facts.visits.flatMap((v) =>
      (v.people.length ? v.people : [null]).map((p) => ({ v, p })),
    ),
    columns: [
      { title: 'Дата', width: 12, kind: 'day', value: (r) => r.v.day },
      { title: 'Клиент', width: 24, value: (r) => r.v.clientName },
      { title: 'Адрес', width: 34, value: (r) => r.v.address },
      { title: 'Статус выезда', width: 14, value: (r) => VISIT_STATUS[r.v.status] },
      { title: 'Кто работал', width: 24, value: (r) => r.p?.name ?? 'Никто не указан' },
      {
        title: 'Роль',
        width: 12,
        value: (r) => r.p?.role,
        fill: (r) => (r.p?.guest ? COLOR.LOW : undefined),
      },
      { title: 'Ставка', width: 11, kind: 'money', value: (r) => r.p?.rate, total: true },
      {
        title: 'Вошло в ЗП клинеров',
        width: 13,
        kind: 'money',
        value: (r) => (r.v.inPay ? r.p?.rate : null),
        total: true,
      },
      { title: 'Бригада', width: 16, value: (r) => r.v.brigadeName },
      { title: 'Бригадир', width: 20, value: (r) => r.v.brigadierName },
      { title: 'Ответственный', width: 20, value: (r) => r.v.managerName },
      { title: 'Начало', width: 10, value: (r) => r.v.startTime },
      { title: 'Заказ', width: 11, kind: 'link', value: (r) => link(r.v.orderId) },
    ],
  });

  await addTable(wb, {
    name: 'Смены',
    title: 'Смены, за которые начислена зарплата',
    rows: facts.shifts,
    columns: [
      { title: 'Дата', width: 12, kind: 'day', value: (s) => s.day },
      { title: 'Клинер', width: 26, value: (s) => s.cleanerName },
      { title: 'Ставка', width: 12, kind: 'money', value: (s) => s.rate, total: true },
      {
        title: 'Откуда смена',
        width: 18,
        value: (s) =>
          s.fromVisit ? 'Выезд' : s.note?.startsWith('Ведомость:') ? 'Ведомость' : 'Вручную',
        fill: (s) =>
          s.fromVisit || s.note?.startsWith('Ведомость:') ? undefined : COLOR.MEDIUM,
      },
      { title: 'Примечание', width: 44, value: (s) => s.note },
    ],
  });

  await addTable(wb, {
    name: 'Штрафы и премии',
    title: 'Штрафы и премии',
    rows: [
      ...facts.fines.map((f) => ({
        day: f.day,
        type: 'Штраф',
        name: f.cleanerName,
        amount: f.amount,
        reason: f.reason,
        by: f.createdByName,
        paid: null as string | null,
      })),
      ...facts.bonuses.map((b) => ({
        day: b.day,
        type: 'Премия',
        name: b.recipientName,
        amount: b.amount,
        reason: b.reason,
        by: b.createdByName as string | null,
        paid: b.paidDay,
      })),
    ].sort((a, b) => b.day.localeCompare(a.day)),
    columns: [
      { title: 'Дата', width: 12, kind: 'day', value: (r) => r.day },
      { title: 'Тип', width: 11, value: (r) => r.type },
      { title: 'Кому', width: 26, value: (r) => r.name },
      {
        title: 'Штраф',
        width: 12,
        kind: 'money',
        value: (r) => (r.type === 'Штраф' ? r.amount : null),
        total: true,
      },
      {
        title: 'Премия',
        width: 12,
        kind: 'money',
        value: (r) => (r.type === 'Премия' ? r.amount : null),
        total: true,
      },
      { title: 'Причина', width: 44, value: (r) => r.reason },
      { title: 'Кто назначил', width: 22, value: (r) => r.by },
      { title: 'Премия выплачена', width: 13, kind: 'day', value: (r) => r.paid },
    ],
  });
}

async function reportsSheet(wb: Book, facts: Facts, link: Link): Promise<void> {
  const orders = new Map(facts.orders.map((o) => [o.id, o]));
  const rows = facts.reports.map((r) => {
    const order = r.orderId ? orders.get(r.orderId) : undefined;
    const paid = order?.stage === 'PAID' ? order : undefined;
    const pay = basePay(r);
    const fines = sum(r.workers.map((w) => w.fine));
    const extras = sum(r.workers.map((w) => w.extra));
    const visits = paid?.visitDays.length ? paid.staffPay + paid.guestPay : null;
    return {
      r,
      orderPrice: paid?.price ?? null,
      priceDiff: paid ? r.totalPrice - paid.price : null,
      pay,
      visits,
      payDiff: visits === null ? null : pay - visits,
      fines,
      extras,
      toPay: pay - fines + extras,
      spent: sum(r.expenses.map((e) => e.amount)),
    };
  });
  type Row = (typeof rows)[number];
  const differs = (v: number | null) => (v ? COLOR.HIGH : undefined);

  await addTable<Row>(wb, {
    name: 'Ведомости',
    title: 'Платёжные ведомости',
    freeze: 1,
    notes: [
      'Красным выделены отличия ведомости от заказа и выездов. Сверка идёт только с оплаченными заказами, вошедшими в этот отчёт.',
    ],
    rows,
    columns: [
      { title: 'Клиент', width: 24, value: (x) => x.r.clientName },
      { title: 'Дата работ', width: 12, kind: 'day', value: (x) => x.r.day },
      { title: 'Статус', width: 12, value: (x) => REPORT_STATUS[x.r.status] },
      {
        title: 'Сумма ведомости',
        width: 13,
        kind: 'money',
        value: (x) => x.r.totalPrice,
        total: true,
      },
      { title: 'Цена заказа', width: 12, kind: 'money', value: (x) => x.orderPrice },
      {
        title: 'Разница в цене',
        width: 12,
        kind: 'money',
        value: (x) => x.priceDiff,
        fill: (x) => differs(x.priceDiff),
      },
      { title: 'Зарплата по ставкам', width: 13, kind: 'money', value: (x) => x.pay, total: true },
      { title: 'По выездам', width: 12, kind: 'money', value: (x) => x.visits },
      {
        title: 'Разница в зарплате',
        width: 12,
        kind: 'money',
        value: (x) => x.payDiff,
        fill: (x) => differs(x.payDiff),
      },
      { title: 'Штрафы', width: 11, kind: 'money', value: (x) => x.fines, total: true },
      { title: 'Доплаты', width: 11, kind: 'money', value: (x) => x.extras, total: true },
      { title: 'К выплате', width: 12, kind: 'money', value: (x) => x.toPay, total: true },
      { title: 'Доп. расходы', width: 12, kind: 'money', value: (x) => x.spent, total: true },
      {
        title: 'На что',
        width: 36,
        value: (x) =>
          x.r.expenses
            .map((e) => `${e.title} — ${e.amount}${e.note ? ` (${e.note})` : ''}`)
            .join('; '),
      },
      {
        title: 'Работники',
        width: 56,
        value: (x) =>
          x.r.workers
            .map(
              (w) =>
                `${w.name} (${w.role}): ${w.days} × ${w.rate}` +
                `${w.fine ? `, штраф ${w.fine}` : ''}${w.extra ? `, доплата ${w.extra}` : ''}`,
            )
            .join('; '),
      },
      { title: 'Скидка', width: 10, kind: 'money', value: (x) => x.r.discount, total: true },
      { title: 'Ответственный', width: 20, value: (x) => x.r.managerName },
      { title: 'Бригадир', width: 20, value: (x) => x.r.brigadierName },
      { title: 'Создана', width: 12, kind: 'day', value: (x) => x.r.createdDay },
      { title: 'Кто принял', width: 20, value: (x) => x.r.acceptedByName },
      { title: 'Принята', width: 12, kind: 'day', value: (x) => x.r.acceptedDay },
      { title: 'Заказ', width: 11, kind: 'link', value: (x) => link(x.r.orderId) },
    ],
  });
}

/** Простая таблица без фильтра; возвращает номер следующей строки */
function block(
  ws: Worksheet,
  start: number,
  title: string,
  headers: string[],
  rows: (string | number | null)[][],
  formats: (string | null)[],
): number {
  const caption = ws.getCell(start, 1);
  caption.value = title;
  caption.font = { bold: true, size: 13 };
  headers.forEach((h, i) => {
    const cell = ws.getCell(start + 1, i + 1);
    cell.value = h;
    styleHeader(cell);
  });
  rows.forEach((row, n) =>
    row.forEach((value, i) => {
      if (value === null) return;
      const cell = ws.getCell(start + 2 + n, i + 1);
      cell.value = value;
      const format = formats[i];
      if (format && typeof value === 'number') cell.numFmt = format;
    }),
  );
  if (!rows.length) {
    const cell = ws.getCell(start + 2, 1);
    cell.value = 'За этот период данных нет';
    cell.font = { italic: true, color: { argb: COLOR.muted } };
  }
  return start + 2 + Math.max(rows.length, 1) + 1;
}

const PCT = '0.0%;[Red]-0.0%';
const POINTS = '0.0" п.п.";-0.0" п.п."';
const INT = '#,##0';

async function sourcesSheet(wb: Book, input: ReportInput): Promise<void> {
  const ws = wb.addWorksheet('Услуги и источники', {
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  [30, 13, 14, 14, 14, 14, 14].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  let row = addHeading(ws, 'Что приносит деньги', [], HOME) + 1;

  const sold = input.facts.orders.filter((o) => o.inRevenue);
  const services = groupBy(sold, (o) => o.service)
    .map((list) => {
      const revenue = sum(list.map((o) => o.price));
      const profit = sum(list.map((o) => o.profit));
      return [
        list[0].service,
        list.length,
        revenue,
        Math.round(revenue / list.length),
        sum(list.map(payOf)),
        profit,
        share(profit, revenue),
      ];
    })
    .sort((a, b) => (b[2] as number) - (a[2] as number));
  row = block(
    ws,
    row,
    'Услуги',
    ['Услуга', 'Заказов', 'Выручка', 'Средний чек', 'ЗП клинеров', 'Прибыль', 'Рентабельность'],
    services,
    [null, INT, MONEY, MONEY, MONEY, MONEY, PCT],
  );

  const sources = groupBy(
    input.facts.orders.filter(inPeriod),
    (o) => o.source,
  )
    .map((list) => {
      const created = list.filter((o) => o.inFunnel);
      const paid = list.filter((o) => o.inRevenue);
      const revenue = sum(paid.map((o) => o.price));
      return [
        list[0].source,
        created.length,
        paid.length,
        share(created.filter((o) => o.stage === 'PAID').length, created.length),
        revenue,
        sum(paid.map((o) => o.discount)),
        paid.length ? Math.round(revenue / paid.length) : null,
      ];
    })
    .sort((a, b) => (b[4] as number) - (a[4] as number));
  row = block(
    ws,
    row,
    'Откуда приходят клиенты',
    ['Источник', 'Заявок', 'Оплачено', 'Конверсия', 'Выручка', 'Скидки', 'Средний чек'],
    sources,
    [null, INT, INT, PCT, MONEY, MONEY, MONEY],
  );

  block(
    ws,
    row,
    'Доп. услуги',
    ['Услуга', 'Раз заказали', 'Сумма'],
    input.extras.map((e) => [e.label, e.count, e.amount]),
    [null, INT, MONEY],
  );
  ws.commit();
  await pause();
}

async function clientsSheet(wb: Book, facts: Facts): Promise<void> {
  const rows = groupBy(facts.orders.filter(inPeriod), (o) => o.clientId).map((list) => {
    const sold = list.filter((o) => o.inRevenue);
    const revenue = sum(sold.map((o) => o.price));
    const discount = sum(sold.map((o) => o.discount));
    return {
      name: list[0].clientName,
      phone: list[0].phone,
      leads: list.filter((o) => o.inFunnel).length,
      paid: sold.length,
      rejected: list.filter((o) => o.stage === 'REJECTED').length,
      revenue,
      discount,
      discountShare: share(discount, revenue + discount),
      left: sum(list.map(left)),
      profit: sum(sold.map((o) => o.profit)),
      managers: [...new Set(list.map((o) => o.managerName ?? NO_MANAGER))].join(', '),
    };
  });
  type Row = (typeof rows)[number];

  await addTable<Row>(wb, {
    name: 'Клиенты',
    title: 'Клиенты',
    freeze: 1,
    rows: rows.sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)),
    columns: [
      { title: 'Клиент', width: 28, value: (r) => r.name },
      { title: 'Телефон', width: 18, value: (r) => r.phone },
      { title: 'Заявок', width: 9, kind: 'number', value: (r) => r.leads, total: true },
      { title: 'Оплачено заказов', width: 11, kind: 'number', value: (r) => r.paid, total: true },
      { title: 'Отказов', width: 10, kind: 'number', value: (r) => r.rejected, total: true },
      { title: 'Выручка', width: 13, kind: 'money', value: (r) => r.revenue, total: true },
      { title: 'Прибыль заказов', width: 13, kind: 'money', value: (r) => r.profit, total: true },
      { title: 'Скидки', width: 11, kind: 'money', value: (r) => r.discount, total: true },
      { title: 'Скидки, %', width: 10, kind: 'percent', value: (r) => r.discountShare },
      { title: 'Осталось оплатить', width: 12, kind: 'money', value: (r) => r.left, total: true },
      { title: 'Кто вёл', width: 30, value: (r) => r.managers },
    ],
  });
}

async function historySheets(wb: Book, input: ReportInput, link: Link): Promise<void> {
  const { facts, historyFrom } = input;
  const names = new Map<string, string>([
    ...facts.users.map((u) => [u.id, u.name] as const),
    ...facts.cleaners.map((c) => [c.id, c.name] as const),
    ...facts.orders.map((o) => [o.clientId, o.clientName] as const),
    ...[...facts.orderRefs.values()].map((o) => [o.id, o.clientName] as const),
  ]);
  const cut = !facts.from || facts.from < historyFrom;

  await addTable(wb, {
    name: 'Изменения',
    title: 'История изменений',
    notes: [
      `CRM хранит историю ограниченное время: сейчас она доступна с ${ru(historyFrom)}.` +
        (cut
          ? ' Более ранние изменения уже удалены, поэтому за начало периода их здесь нет.'
          : ''),
      'Изменения скидок, допуслуг, разовых клинеров, даты заказа и ручные правки ведомостей записываются только с декабря 2026 года.',
    ],
    rows: facts.audit.flatMap((a) =>
      (a.changes.length ? a.changes : [null]).map((c) => ({ a, c })),
    ),
    columns: [
      { title: 'Когда', width: 17, kind: 'moment', value: (r) => r.a.at },
      { title: 'Кто', width: 20, value: (r) => r.a.actorName },
      { title: 'Раздел', width: 14, value: (r) => ENTITY_LABEL[r.a.entity] ?? r.a.entity },
      {
        title: 'Действие',
        width: 18,
        value: (r) => ACTION_LABEL[r.a.action] ?? r.a.action,
        fill: (r) =>
          r.a.action === 'PURGE'
            ? COLOR.HIGH
            : r.a.action === 'DELETE'
              ? COLOR.MEDIUM
              : undefined,
      },
      { title: 'Где', width: 34, value: (r) => r.a.title },
      {
        title: 'Клиент',
        width: 24,
        value: (r) =>
          r.a.entity === 'ORDER' ? facts.orderRefs.get(r.a.entityId)?.clientName : null,
      },
      { title: 'Описание', width: 44, value: (r) => r.a.summary },
      { title: 'Что изменили', width: 24, value: (r) => r.c?.label },
      {
        title: 'Было',
        width: 30,
        value: (r) => (r.c ? showValue(r.c.field, r.c.before, names) : null),
      },
      {
        title: 'Стало',
        width: 30,
        value: (r) => (r.c ? showValue(r.c.field, r.c.after, names) : null),
      },
      {
        title: 'Заказ',
        width: 11,
        kind: 'link',
        value: (r) => (r.a.entity === 'ORDER' ? link(r.a.entityId) : null),
      },
    ],
  });

  await addTable(wb, {
    name: 'Удалённое',
    title: 'Что удалили за период',
    notes: [
      'Здесь записи, которые ещё лежат в корзине. То, что удалили навсегда, ищите на листе «Изменения», пока хранится история.',
    ],
    emptyText: 'За этот период в корзине ничего нет',
    rows: facts.deleted,
    columns: [
      { title: 'Когда', width: 17, kind: 'moment', value: (d) => d.at },
      { title: 'Кто удалил', width: 20, value: (d) => d.byName ?? 'Не указано' },
      { title: 'Раздел', width: 14, value: (d) => ENTITY_LABEL[d.type] ?? d.type },
      { title: 'Что удалили', width: 40, value: (d) => d.title },
      { title: 'Клиент', width: 24, value: (d) => d.clientName },
      { title: 'Телефон', width: 18, value: (d) => d.phone },
      { title: 'Сумма', width: 12, kind: 'money', value: (d) => d.amount },
      { title: 'Было оплачено', width: 12, kind: 'money', value: (d) => d.paid },
      {
        title: 'Этап или статус',
        width: 18,
        value: (d) =>
          d.stage
            ? STAGE_LABEL[d.stage]
            : d.reportStatus
              ? REPORT_STATUS[d.reportStatus]
              : null,
      },
      { title: 'Причина', width: 36, value: (d) => d.reason },
      {
        title: 'Удалено автоматически',
        width: 16,
        value: (d) => yes(d.automatic),
      },
    ],
  });
}

const SHEET_INFO: [string, string][] = [
  ['Проверить', 'Что похоже на ошибку или обман и как это проверить'],
  ['Динамика', 'Выручка, расходы и прибыль по дням или месяцам'],
  ['Заказы', 'Цена, скидка, оплата, зарплата и прибыль каждого заказа'],
  ['Долги', 'Кто ещё не заплатил и сколько дней прошло после уборки'],
  ['Оплаты', 'Каждый платёж: когда, как и кто его внёс'],
  ['Доходы и расходы', 'Каждая запись книги и кто её внёс'],
  ['Менеджеры', 'Заявки, продажи, скидки, долги и наличные'],
  ['Потерянные заявки', 'Отказы и заявки, о которых забыли'],
  ['Клинеры', 'Смены, выплаты, штрафы и премии каждого, включая разовых'],
  ['Выезды', 'Кто, где и за сколько работал'],
  ['Смены', 'За какие дни начислена зарплата'],
  ['Штрафы и премии', 'Кому, сколько, за что и кто назначил'],
  ['Ведомости', 'Сверка ведомостей с заказами и выездами'],
  ['Услуги и источники', 'Какие услуги и каналы приносят деньги'],
  ['Клиенты', 'Сколько принёс каждый клиент'],
  ['Изменения', 'Кто, что и когда изменил'],
  ['Удалённое', 'Что удалили, на какую сумму и почему'],
];

async function homeSheet(wb: Book, input: ReportInput, days: DayRow[]): Promise<void> {
  const { facts, findings, current, previous, compared } = input;
  const ws = wb.addWorksheet(HOME, {
    properties: { tabColor: { argb: COLOR.brand } },
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToHeight: 0 },
    views: [{ state: 'normal', showGridLines: false }],
  });
  [46, 17, 18, 20, 22].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  const period =
    facts.from || facts.to
      ? `${facts.from ? ru(facts.from) : 'начало'} — ${facts.to ? ru(facts.to) : 'сегодня'}`
      : 'всё время';
  const comparison = !compared
    ? 'Сравнения нет: для этого периода нет предыдущего такого же.'
    : `Сравнение с периодом ${ru(compared.from)} — ${ru(compared.to)}` +
      (compared.partial
        ? ': выбранный период ещё не закончился, поэтому взято столько же дней.'
        : '.');
  let row =
    addHeading(ws, 'Отчёт основателя — Archidea Cleaning', [
      `Период: ${period}. Все суммы в сомони.`,
      comparison,
      `Отчёт создан ${formatDateTime(input.createdAt)}. В нём личные данные клиентов и деньги компании — не пересылайте его посторонним.`,
    ]) + 1;

  // ── Итоги ──
  type Metric = [string, (t: PeriodTotals) => number, string, 1 | -1 | 0];
  const margin = (t: PeriodTotals) => (t.revenue > 0 ? t.net / t.revenue : 0);
  const metrics: Metric[] = [
    ['Выручка', (t) => t.revenue, MONEY, 1],
    ['ЗП клинеров', (t) => t.cleaners, MONEY, 0],
    ['ЗП и премии сотрудников', (t) => t.staffPay, MONEY, 0],
    ['Все расходы', (t) => t.expenses, MONEY, -1],
    ['Расходы Анисы', (t) => t.ownerExpenses, MONEY, 0],
    ['Чистый доход', (t) => t.net, MONEY, 1],
    ['Рентабельность', margin, PCT, 1],
    ['Оплаченных заказов', (t) => t.paidOrders, INT, 1],
    ['Средний чек', (t) => t.average, MONEY, 1],
    ['Всего обращений', (t) => t.leads, INT, 1],
    ['Конверсия в оплату', (t) => t.conversion / 100, PCT, 1],
    ['Отказы', (t) => t.rejected, INT, -1],
    ['Скидки', (t) => t.discounts, MONEY, -1],
    ['Доп. услуги', (t) => t.extras, MONEY, 1],
  ];
  const first = row + 2;
  row = block(
    ws,
    row,
    'Итоги',
    previous
      ? ['Показатель', 'За период', 'Прошлый период', 'Изменение', 'Изменение, %']
      : ['Показатель', 'За период'],
    metrics.map(([label, get, format]) => {
      const now = get(current);
      if (!previous) return [label, now];
      const was = get(previous);
      // у процентов показываем разницу в пунктах: «процент от процента» сбивает с толку
      if (format === PCT) return [label, now, was, (now - was) * 100, null];
      return [label, now, was, now - was, was ? (now - was) / Math.abs(was) : null];
    }),
    [],
  );
  metrics.forEach(([label, get, format, good], n) => {
    for (const c of [2, 3, 4]) ws.getCell(first + n, c).numFmt = format;
    if (format === PCT) ws.getCell(first + n, 4).numFmt = POINTS;
    ws.getCell(first + n, 5).numFmt = PCT;
    if (label === 'Чистый доход' || label === 'Выручка') {
      for (const c of [1, 2]) ws.getCell(first + n, c).font = { bold: true };
    }
    if (!previous || !good) return;
    const diff = (get(current) - get(previous)) * good;
    if (diff === 0) return;
    for (const c of [4, 5]) {
      ws.getCell(first + n, c).font = { color: { argb: diff > 0 ? COLOR.green : COLOR.red } };
    }
  });

  // ── Что проверить ──
  const levels: Level[] = ['HIGH', 'MEDIUM', 'LOW'];
  const count = (list: Finding[], level: Level) => list.filter((f) => f.level === level).length;
  const levelsAt = row + 2;
  row = block(
    ws,
    row,
    'Что проверить',
    ['Срочность', 'Случаев'],
    levels.map((l) => [LEVEL_LABEL[l], count(findings, l)]),
    [null, INT],
  );
  levels.forEach((l, n) => (ws.getCell(levelsAt + n, 1).fill = solid(COLOR[l])));
  ws.getCell(row - 1, 1).value = sheetLink('Открыть список →', 'Проверить');
  linkFont(ws.getCell(row - 1, 1));
  row += 1;

  const groups = groupBy(findings, (f) => f.title)
    .map((list) => ({
      title: list[0].title,
      count: list.length,
      amount: sum(list.map((f) => f.amount ?? 0)),
      level: [...list].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])[0].level,
      topic: list[0].topic,
    }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.amount - a.amount);
  const groupsAt = row + 2;
  row = block(
    ws,
    row,
    'Где могут теряться деньги',
    ['Что проверить', 'Случаев', 'Сумма для проверки', 'Срочность', 'Раздел'],
    groups.map((g) => [g.title, g.count, g.amount || null, LEVEL_LABEL[g.level], g.topic]),
    [null, INT, MONEY, null, null],
  );
  groups.forEach((g, n) => (ws.getCell(groupsAt + n, 4).fill = solid(COLOR[g.level])));
  const warning = ws.getCell(row - 1, 1);
  warning.value =
    'Не складывайте эти суммы: один заказ может попасть в несколько строк. Это не готовый убыток, а суммы для проверки.';
  warning.font = { italic: true, color: { argb: COLOR.muted } };
  row += 1;

  const people = groupBy(
    findings.filter((f) => f.who),
    (f) => f.who as string,
  )
    .map((list) => [
      list[0].who as string,
      ...levels.map((l) => count(list, l)),
      list.length,
    ])
    .sort((a, b) => Number(b[1]) - Number(a[1]) || Number(b[4]) - Number(a[4]));
  row = block(
    ws,
    row,
    'С кем поговорить в первую очередь',
    ['Сотрудник', ...levels.map((l) => LEVEL_LABEL[l]), 'Всего отметок'],
    people,
    [null, INT, INT, INT, INT],
  );
  const fair = ws.getCell(row - 1, 1);
  fair.value =
    'У того, кто ведёт больше заказов, и отметок обычно больше. Сначала посмотрите на сами случаи.';
  fair.font = { italic: true, color: { argb: COLOR.muted } };
  row += 1;

  // ── Расходы ──
  row = block(
    ws,
    row,
    'Расходы по статьям',
    previous
      ? ['Статья', 'За период', 'Доля', 'Прошлый период', 'Изменение']
      : ['Статья', 'За период', 'Доля'],
    input.categories.map((c) => [
      c.label,
      c.amount,
      share(c.amount, current.bookTotal),
      ...(previous ? [c.previous ?? 0, c.amount - (c.previous ?? 0)] : []),
    ]),
    [null, MONEY, PCT, MONEY, MONEY],
  );

  // ── Сверка ──
  const sold = facts.orders.filter((o) => o.inRevenue);
  const checks: [string, number, number][] = [
    ['Выручка: лист «Заказы»', current.revenue, sum(sold.map((o) => o.price))],
    [
      'ЗП клинеров по выездам: лист «Выезды»',
      current.cleanersAccrued,
      sum(
        facts.visits.filter((v) => v.inPay).flatMap((v) => v.people.map((p) => p.rate)),
      ),
    ],
    [
      'Расходы: лист «Доходы и расходы»',
      current.bookTotal,
      sum(facts.entries.filter((e) => e.kind === 'EXPENSE').map((e) => e.amount)),
    ],
    [
      'Чистый доход: лист «Динамика»',
      current.net,
      sum(days.map((d) => d.revenue - d.cleaners - d.book)),
    ],
  ];
  const checksAt = row + 2;
  row = block(
    ws,
    row,
    'Сверка с экраном «Аналитика»',
    ['Что сверяем', 'На экране', 'В файле', 'Результат'],
    checks.map(([label, screen, file]) => [
      label,
      screen,
      file,
      screen === file ? 'Сходится' : `Не сходится: ${file - screen}`,
    ]),
    [null, MONEY, MONEY, null],
  );
  checks.forEach(([, screen, file], n) => {
    ws.getCell(checksAt + n, 4).fill = solid(screen === file ? COLOR.good : COLOR.HIGH);
  });

  if (checks.some(([, screen, file]) => screen !== file)) {
    const hint = ws.getCell(row - 1, 1);
    hint.value =
      'Если что-то не сходится, данные могли измениться, пока готовился файл. Скачайте его ещё раз.';
    hint.font = { italic: true, color: { argb: COLOR.muted } };
    row += 1;
  }

  // ── Листы ──
  const linksAt = row + 2;
  block(
    ws,
    row,
    'Что есть в отчёте',
    ['Лист', 'Что внутри'],
    SHEET_INFO.map(([, about]) => [null, about]),
    [],
  );
  SHEET_INFO.forEach(([name], n) => {
    const cell = ws.getCell(linksAt + n, 1);
    cell.value = sheetLink(name, name);
    linkFont(cell);
  });

  ws.commit();
  await pause();
}

/** «Отчёт Archidea 01.11.2026-30.11.2026.xlsx» */
export function reportFileName(
  from: string | null | undefined,
  to: string | null | undefined,
  createdAt: Date,
): string {
  if (!from && !to) return `Отчёт Archidea за всё время (${formatDate(createdAt)}).xlsx`;
  return `Отчёт Archidea ${from ? ru(from) : 'начало'}-${to ? ru(to) : formatDate(createdAt)}.xlsx`;
}

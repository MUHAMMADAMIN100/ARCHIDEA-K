import { FunnelStage, Prisma } from '@prisma/client';
import { priceOf, SOURCE_LABEL, TYPE_LABEL } from '../analytics/analytics.service';
import { AuditChange } from '../audit/audit.types';
import { guestsOf } from '../common/order-guests';
import { NOT_DELETED } from '../common/soft-delete';
import { formatPhone } from '../common/validation/contact';
import { dayKey, momentRange, rangeUTC } from '../common/time/dushanbe';
import { categoryLabel, kindLabel } from '../finance/finance.constants';
import { calculatePrice, CustomExtra, unitPrice } from '../orders/order-pricing';
import { PrismaService } from '../prisma/prisma.service';
import { shiftsOfOrder } from '../reports/report-from-order';
import {
  AuditFact,
  DeletedFact,
  EntryFact,
  Facts,
  nameKey,
  OrderFact,
  orderEconomics,
  OrderRef,
  VisitPerson,
} from './facts';

/**
 * Загрузка фактов для отчёта основателя.
 *
 * Условия периода здесь те же, что в аналитике: обращение относится к периоду
 * по дате оформления, выручка — по дате закрытия, книга — по дате операции,
 * выезды и смены — по календарному дню. Поэтому итоги листов обязаны сойтись
 * с плитками на экране, и это проверяется на листе «Главное».
 */

/** Сколько идентификаторов уходит в один запрос: у Postgres есть предел */
const CHUNK = 5000;

const OPEN_STAGES: FunnelStage[] = [
  'NEW',
  'PROCESSING',
  'INSPECTION',
  'OFFER',
  'CONFIRMED',
  'IN_PROGRESS',
  'DONE',
];
const AFTER_START: FunnelStage[] = ['IN_PROGRESS', 'DONE', 'PAID'];

/** Календарный день для полей-снимков: они лежат полночью UTC без сдвига */
const snapshotDay = (d: Date) => d.toISOString().slice(0, 10);
/** «992900000001» → «+992 90 000 00 01», как на экранах CRM */
const phoneText = (phone: string | null | undefined) => formatPhone(phone) || null;
const dayOrNull = (d: Date | null | undefined) => (d ? dayKey(d) : null);

async function byChunks<T>(ids: string[], load: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const result: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    result.push(...(await load(ids.slice(i, i + CHUNK))));
  }
  return result;
}

/** Сколько крупных записей держать в памяти за раз */
const PAGE = 1000;

/**
 * Выборка страницами с превращением в факты по ходу дела.
 *
 * Строка базы со всеми связями в несколько раз тяжелее факта. Загруженные
 * разом, десять тысяч заказов занимали почти всю память сервера.
 */
async function byPages<Row extends { id: string }, Fact>(
  load: (page: { take: number; skip?: number; cursor?: { id: string } }) => Promise<Row[]>,
  toFact: (row: Row) => Fact,
): Promise<Fact[]> {
  const result: Fact[] = [];
  let last: string | undefined;
  for (;;) {
    const rows = await load({ take: PAGE, ...(last ? { skip: 1, cursor: { id: last } } : {}) });
    for (const row of rows) result.push(toFact(row));
    if (rows.length < PAGE) return result;
    last = rows[rows.length - 1].id;
  }
}

const orderSelect = {
  id: true,
  createdAt: true,
  registeredAt: true,
  closedAt: true,
  updatedAt: true,
  stage: true,
  source: true,
  sourceDetail: true,
  serviceKey: true,
  cleaningType: true,
  dirtLevel: true,
  area: true,
  seats: true,
  address: true,
  estimatedPrice: true,
  finalPrice: true,
  pricePerSqm: true,
  isManualPrice: true,
  discount: true,
  paidAmount: true,
  extras: true,
  customExtras: true,
  additionalServices: true,
  guestCleaners: true,
  inspectionDate: true,
  scheduledDate: true,
  scheduledEndDate: true,
  preferredDate: true,
  rejectionReason: true,
  managerId: true,
  manager: { select: { fullName: true } },
  client: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      discount: true,
      lastContactAt: true,
      callbackAt: true,
      reminders: {
        where: { ...NOT_DELETED, status: 'PENDING' },
        select: { remindAt: true, orderId: true },
      },
    },
  },
  cleaners: { select: { id: true, fullName: true } },
  payments: { where: NOT_DELETED, select: { amount: true, method: true } },
  shiftGroups: {
    where: NOT_DELETED,
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      date: true,
      status: true,
      members: { select: { cleanerId: true, fullName: true, rate: true, isGuest: true } },
    },
  },
  reports: { where: NOT_DELETED, select: { id: true } },
  financeEntries: { where: NOT_DELETED, select: { kind: true, amount: true } },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

export async function loadFacts(
  db: PrismaService,
  from: string | undefined,
  to: string | undefined,
  now: Date = new Date(),
): Promise<Facts> {
  const today = dayKey(now);
  const bounded = !!(from || to);
  const range = momentRange(from, to);
  const dayRange = rangeUTC(from, to);
  const period = bounded ? range : undefined;
  const dayPeriod = bounded ? dayRange : undefined;
  const inRange = (d: Date | null) =>
    !bounded || (!!d && (!range.gte || d >= range.gte) && (!range.lte || d <= range.lte));

  const paidInRange: Prisma.OrderWhereInput = {
    ...NOT_DELETED,
    stage: 'PAID',
    ...(period ? { closedAt: period } : {}),
  };
  const upToEnd = range.lte ? { createdAt: { lte: range.lte } } : {};

  // закрытые, но оплаченные не полностью, — за всё время до конца периода
  const closed = await db.order.findMany({
    where: { ...NOT_DELETED, stage: 'PAID', ...upToEnd },
    select: { id: true, finalPrice: true, estimatedPrice: true, paidAmount: true },
  });
  const underpaid = closed.filter((o) => priceOf(o) > o.paidAmount).map((o) => o.id);

  const deletedIn = { deletedAt: period ?? { not: null } };

  const orderWhere: Prisma.OrderWhereInput = bounded
        ? {
            ...NOT_DELETED,
            OR: [
              { createdAt: range },
              { stage: 'PAID', closedAt: range },
              // долги и зависшие заявки прошлых периодов не должны теряться
              { stage: { in: OPEN_STAGES }, ...upToEnd },
            ],
          }
        : NOT_DELETED;

  const [tariffs, extrasList, users, cleaners] = await Promise.all([
    db.tariff.findMany(),
    db.extraService.findMany({ select: { key: true, price: true, hasQty: true } }),
    db.user.findMany({ select: { id: true, fullName: true, role: true, isOwner: true } }),
    db.cleaner.findMany({
      select: {
        id: true,
        fullName: true,
        rate: true,
        isActive: true,
        deletedAt: true,
        brigade: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
    }),
  ]);

  // запросы выполняются по одному: каждая выборка живёт, пока превращается в факты
  const query = {
    payments: () =>
      db.orderPayment.findMany({
        where: { ...NOT_DELETED, order: NOT_DELETED, ...(period ? { paidAt: period } : {}) },
        orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
        include: {
          bank: { select: { title: true } },
          order: {
            select: {
              registeredAt: true,
              client: { select: { fullName: true, phone: true } },
              managerId: true,
              manager: { select: { fullName: true } },
            },
          },
        },
      }),
    entries: () =>
      db.financeEntry.findMany({
        where: { ...NOT_DELETED, ...(period ? { date: period } : {}) },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          bank: { select: { title: true } },
          order: { select: { client: { select: { fullName: true } } } },
        },
      }),
    visits: () =>
      db.shiftGroup.findMany({
        where: {
          ...NOT_DELETED,
          ...(dayPeriod ? { OR: [{ date: dayPeriod }, { order: paidInRange }] } : {}),
        },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        include: {
          members: true,
          order: {
            select: {
              stage: true,
              closedAt: true,
              deletedAt: true,
              guestCleaners: true,
              client: { select: { fullName: true, phone: true } },
              // разовые заказа ставятся один раз — на первый его выезд
              shiftGroups: {
                where: NOT_DELETED,
                orderBy: [{ date: 'asc' }, { id: 'asc' }],
                take: 1,
                select: { id: true },
              },
            },
          },
        },
      }),
    shifts: () =>
      db.shift.findMany({
        where: dayPeriod ? { date: dayPeriod } : {},
        orderBy: { date: 'desc' },
        include: { cleaner: { select: { fullName: true } } },
      }),
    fines: () =>
      db.fine.findMany({
        where: dayPeriod ? { date: dayPeriod } : {},
        orderBy: { date: 'desc' },
        include: { cleaner: { select: { fullName: true } } },
      }),
    bonuses: () =>
      db.bonus.findMany({
        where: { ...NOT_DELETED, ...(period ? { createdAt: period } : {}) },
        orderBy: { createdAt: 'desc' },
      }),
    reports: () =>
      db.report.findMany({
        where: {
          ...NOT_DELETED,
          ...(period && dayPeriod
            ? { OR: [{ workDate: dayPeriod }, { createdAt: period }, { order: paidInRange }] }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { workers: { orderBy: { rate: 'desc' } }, expenses: true },
      }),
  };

  const userName = new Map(users.map((u) => [u.id, u.fullName]));
  const nameOf = (id: string | null) => (id ? (userName.get(id) ?? null) : null);
  const tariffOf = new Map(tariffs.map((t) => [t.key, t]));

  const toOrder = (o: OrderRow): OrderFact => {
    const price = priceOf(o);
    const guests = guestsOf(o.guestCleaners);
    const visitList = o.shiftGroups.map((g) => ({
      people: g.members.map((m) => ({ rate: m.rate, guest: m.isGuest })),
    }));
    const expenses = o.financeEntries
      .filter((e) => e.kind === 'EXPENSE')
      .reduce((s, e) => s + e.amount, 0);

    /*
     * Пустой ключ услуги бывает в двух случаях: заказ только из допуслуг
     * (объёма нет) и старый заказ, заведённый до справочника услуг (объём есть).
     */
    const serviceKey = o.serviceKey ?? (o.area > 0 || o.seats ? o.cleaningType : null);
    const tariff = serviceKey ? (tariffOf.get(serviceKey) ?? null) : null;
    const customExtras = Array.isArray(o.customExtras)
      ? (o.customExtras as unknown as CustomExtra[])
      : null;
    const additionalWork = Array.isArray(o.additionalServices)
      ? (o.additionalServices as { total?: number }[]).reduce(
          (s, r) => s + (Number(r?.total) || 0),
          0,
        )
      : 0;
    const calc = calculatePrice(
      {
        serviceKey,
        area: o.area,
        seats: o.seats,
        dirtLevel: o.dirtLevel,
        pricePerSqm: o.pricePerSqm,
        customExtras,
        extras: customExtras ? undefined : (o.extras as Record<string, number> | null),
        discount: o.discount,
        additionalWork,
      },
      tariff,
      extrasList,
    );

    const visitDays = o.shiftGroups.map((g) => snapshotDay(g.date));
    // у начатой работы без даты в карточке берём дни выездов
    const worked = AFTER_START.includes(o.stage);
    const cleaningStart =
      dayOrNull(o.scheduledDate) ?? (worked ? (visitDays[0] ?? null) : null);
    const cleaningEnd =
      dayOrNull(o.scheduledEndDate ?? o.scheduledDate) ??
      (worked ? (visitDays[visitDays.length - 1] ?? null) : null);

    const team = new Map<string, { id: string | null; name: string }>();
    for (const c of o.cleaners) team.set(c.id, { id: c.id, name: c.fullName });
    for (const m of o.shiftGroups.flatMap((g) => g.members)) {
      if (m.isGuest) continue;
      team.set(m.cleanerId ?? nameKey(m.fullName), { id: m.cleanerId, name: m.fullName });
    }

    const lastTouch = o.client.lastContactAt > o.updatedAt ? o.client.lastContactAt : o.updatedAt;
    const nextStep = [
      o.client.callbackAt,
      o.inspectionDate,
      o.scheduledDate,
      o.preferredDate,
      ...o.client.reminders
        .filter((r) => !r.orderId || r.orderId === o.id)
        .map((r) => r.remindAt),
    ]
      .filter((d): d is Date => !!d)
      .map((d) => dayKey(d))
      .filter((d) => d >= today)
      .sort()[0];

    return {
      id: o.id,
      day: dayKey(o.createdAt),
      registeredDay: dayKey(o.registeredAt),
      closedDay: dayOrNull(o.closedAt),
      updatedDay: dayKey(o.updatedAt),
      stage: o.stage,
      clientId: o.client.id,
      clientName: o.client.fullName,
      phone: phoneText(o.client.phone),
      address: o.address,
      clientDiscount: o.client.discount,
      managerId: o.managerId,
      managerName: o.manager?.fullName ?? null,
      source: SOURCE_LABEL[o.source] ?? o.source,
      sourceDetail: o.sourceDetail,
      service: serviceKey
        ? (tariff?.title ?? TYPE_LABEL[serviceKey] ?? serviceKey)
        : 'Только доп. услуги',
      units: calc.units,
      unit: calc.unit,
      unitPrice: o.pricePerSqm,
      tariffPrice: tariff ? unitPrice(tariff) || null : null,
      tariffDay: tariff ? dayKey(tariff.updatedAt) : null,
      minimumApplied: calc.minimumApplied,
      calcTotal: calc.total,
      isManualPrice: o.isManualPrice,
      price,
      priceBefore: price + o.discount,
      discount: o.discount,
      paid: o.paidAmount,
      paymentsSum: o.payments.reduce((s, p) => s + p.amount, 0),
      cash: o.payments.reduce((s, p) => s + (p.method === 'CASH' ? p.amount : 0), 0),
      debt: Math.max(0, price - o.paidAmount),
      guests,
      team: [...team.values()],
      visitDays,
      hasClosedVisit: o.shiftGroups.some((g) => g.status === 'CLOSED'),
      ...orderEconomics({ price, visits: visitList, guests, expenses }),
      expenses,
      bookIncome: o.financeEntries
        .filter((e) => e.kind === 'INCOME')
        .reduce((s, e) => s + e.amount, 0),
      cleaningStart,
      cleaningEnd,
      cleaningDays: shiftsOfOrder(o),
      rejectionReason: o.rejectionReason,
      lastTouchDay: dayKey(lastTouch),
      nextStepDay: nextStep ?? null,
      reportsCount: o.reports.length,
      inFunnel: inRange(o.createdAt),
      inRevenue: o.stage === 'PAID' && inRange(o.closedAt),
    };
  };

  const withTime = (o: OrderRow) => ({ at: o.createdAt.getTime(), fact: toOrder(o) });
  const found = await byPages(
    (page) =>
      db.order.findMany({
        where: orderWhere,
        select: orderSelect,
        orderBy: { id: 'desc' },
        ...page,
      }),
    withTime,
  );
  const loaded = new Set(found.map((o) => o.fact.id));
  const rest = await byChunks(
    underpaid.filter((id) => !loaded.has(id)),
    async (ids) =>
      (await db.order.findMany({ where: { id: { in: ids } }, select: orderSelect })).map(
        withTime,
      ),
  );
  const orders = [...found, ...rest].sort((a, b) => b.at - a.at).map((o) => o.fact);

  const audit = await byPages(
    (page) =>
      db.auditLog.findMany({
        where: period ? { createdAt: period } : {},
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...page,
      }),
    (a): AuditFact => ({
      id: a.id,
      at: a.createdAt,
      day: dayKey(a.createdAt),
      entity: a.entity,
      entityId: a.entityId,
      title: a.entityTitle,
      action: a.action,
      summary: a.summary,
      changes: Array.isArray(a.changes) ? (a.changes as unknown as AuditChange[]) : [],
      actorId: a.actorId,
      actorName: a.actorName,
    }),
  );

  const deleted = await loadDeleted(db, deletedIn, nameOf);
  const orderRefs = await loadOrderRefs(db, orders, audit);

  const loadEntries = async (): Promise<EntryFact[]> => {
    const rows = await query.entries();
    // запись бывает привязана к клиенту без заказа
    const clients = await loadClientNames(
      db,
      rows.filter((e) => !e.order && e.clientId).map((e) => e.clientId as string),
    );
    return rows.map((e) => ({
      id: e.id,
      day: dayKey(e.date),
      createdDay: dayKey(e.createdAt),
      kind: e.kind,
      category: e.category,
      categoryLabel: categoryLabel(e.category),
      amount: e.amount,
      title: e.title,
      comment: e.comment,
      manual: e.source === 'MANUAL',
      hasAutoKey: !!e.autoKey,
      channel: channelOf(e.paymentMethod, e.bank?.title),
      createdById: e.createdById,
      createdByName: e.createdByName ?? nameOf(e.createdById),
      orderId: e.orderId,
      clientName:
        e.order?.client.fullName ?? (e.clientId ? (clients.get(e.clientId) ?? null) : null),
    }));
  };

  return {
    today,
    from: from ?? null,
    to: to ?? null,
    orders,
    orderRefs,
    payments: (await query.payments()).map((p) => ({
      id: p.id,
      day: dayKey(p.paidAt),
      createdDay: dayKey(p.createdAt),
      amount: p.amount,
      method: p.method,
      channel: channelOf(p.method, p.bank?.title) ?? 'Способ не указан',
      note: p.note,
      createdById: p.createdById,
      createdByName: p.createdByName ?? nameOf(p.createdById),
      orderId: p.orderId,
      orderRegisteredDay: dayKey(p.order.registeredAt),
      clientName: p.order.client.fullName,
      phone: phoneText(p.order.client.phone),
      managerId: p.order.managerId,
      managerName: p.order.manager?.fullName ?? null,
    })),
    entries: await loadEntries(),
    visits: (await query.visits()).map((v) => {
      const staff: VisitPerson[] = v.members
        .filter((m) => !m.isGuest)
        .map((m) => ({
          cleanerId: m.cleanerId,
          name: m.fullName,
          role: m.role,
          guest: false,
          rate: m.rate,
        }));
      const isFirst = v.order?.shiftGroups[0]?.id === v.id;
      // у заказа разовые — из карточки, как в аналитике; без заказа — из выезда
      const guestRows = v.order
        ? isFirst
          ? guestsOf(v.order.guestCleaners)
          : []
        : v.members.filter((m) => m.isGuest);
      return {
        id: v.id,
        day: snapshotDay(v.date),
        status: v.status,
        address: v.address,
        startTime: v.startTime,
        orderId: v.orderId,
        clientName: v.order?.client.fullName ?? null,
        phone: phoneText(v.order?.client.phone),
        brigadeName: v.brigadeName,
        brigadierName: v.brigadierName,
        managerName: v.managerName ?? nameOf(v.managerId),
        inPay:
          !!v.order &&
          !v.order.deletedAt &&
          v.order.stage === 'PAID' &&
          inRange(v.order.closedAt),
        people: [
          ...staff,
          ...guestRows.map((g) => ({
            cleanerId: null,
            name: g.fullName,
            role: 'Разовый',
            guest: true,
            rate: g.rate,
          })),
        ],
      };
    }),
    shifts: (await query.shifts()).map((s) => ({
      id: s.id,
      day: snapshotDay(s.date),
      cleanerId: s.cleanerId,
      cleanerName: s.cleaner.fullName,
      rate: s.rate,
      note: s.note,
      fromVisit: !!s.groupId,
    })),
    fines: (await query.fines()).map((f) => ({
      id: f.id,
      day: snapshotDay(f.date),
      cleanerId: f.cleanerId,
      cleanerName: f.cleaner.fullName,
      amount: f.amount,
      reason: f.reason,
      createdByName: nameOf(f.createdById),
    })),
    bonuses: (await query.bonuses()).map((b) => ({
      id: b.id,
      day: dayKey(b.createdAt),
      recipientName: b.recipientName,
      userId: b.userId,
      cleanerId: b.cleanerId,
      amount: b.amount,
      reason: b.reason,
      createdById: b.createdById,
      createdByName: b.createdByName,
      paidDay: dayOrNull(b.paidAt),
    })),
    reports: (await query.reports()).map((r) => ({
      id: r.id,
      orderId: r.orderId,
      clientName: r.clientName,
      phone: phoneText(r.clientPhone),
      status: r.status,
      day: r.workDate ? snapshotDay(r.workDate) : dayKey(r.createdAt),
      createdDay: dayKey(r.createdAt),
      totalPrice: r.totalPrice,
      discount: r.discount,
      managerName: r.managerName ?? nameOf(r.managerId),
      brigadierName: r.brigadierName,
      acceptedByName: nameOf(r.acceptedById),
      acceptedDay: dayOrNull(r.acceptedAt),
      workers: r.workers.map((w) => ({
        name: w.fullName,
        role: w.role,
        days: w.days,
        rate: w.rate,
        fine: w.fine,
        extra: w.extra,
      })),
      expenses: r.expenses.map((e) => ({
        title: e.title,
        amount: e.amount,
        note: [e.initiator, e.comment].filter(Boolean).join('; ') || null,
      })),
    })),
    cleaners: cleaners.map((c) => ({
      id: c.id,
      name: c.fullName,
      rate: c.rate,
      isActive: c.isActive,
      deletedDay: dayOrNull(c.deletedAt),
      brigade: c.brigade?.name ?? null,
    })),
    users: users.map((u) => ({
      id: u.id,
      name: u.fullName,
      role: u.role,
      isOwner: u.isOwner,
    })),
    audit,
    deleted,
  };
}

function channelOf(method: 'CASH' | 'BANK' | null, bank?: string | null): string | null {
  if (!method) return null;
  return method === 'CASH' ? 'Наличные' : (bank ?? 'Банк');
}

async function loadClientNames(db: PrismaService, ids: string[]): Promise<Map<string, string>> {
  const rows = await byChunks([...new Set(ids)], (part) =>
    db.client.findMany({ where: { id: { in: part } }, select: { id: true, fullName: true } }),
  );
  return new Map(rows.map((c) => [c.id, c.fullName]));
}

/** Заказы, о которых говорит история, — включая удалённые и из других периодов */
async function loadOrderRefs(
  db: PrismaService,
  orders: OrderFact[],
  audit: AuditFact[],
): Promise<Map<string, OrderRef>> {
  const refs = new Map<string, OrderRef>(
    orders.map((o) => [
      o.id,
      {
        id: o.id,
        clientName: o.clientName,
        phone: o.phone,
        managerName: o.managerName,
        registeredDay: o.registeredDay,
        cleaningEnd: o.cleaningEnd,
        price: o.price,
        stage: o.stage,
      },
    ]),
  );
  const missing = new Set(
    audit.filter((a) => a.entity === 'ORDER' && !refs.has(a.entityId)).map((a) => a.entityId),
  );
  const rows = await byChunks([...missing], (ids) =>
    db.order.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        stage: true,
        registeredAt: true,
        finalPrice: true,
        estimatedPrice: true,
        scheduledDate: true,
        scheduledEndDate: true,
        client: { select: { fullName: true, phone: true } },
        manager: { select: { fullName: true } },
      },
    }),
  );
  for (const o of rows) {
    refs.set(o.id, {
      id: o.id,
      clientName: o.client.fullName,
      phone: phoneText(o.client.phone),
      managerName: o.manager?.fullName ?? null,
      registeredDay: dayKey(o.registeredAt),
      cleaningEnd: dayOrNull(o.scheduledEndDate ?? o.scheduledDate),
      price: priceOf(o),
      stage: o.stage,
    });
  }
  return refs;
}

/** Причины, которые пишет сама система, когда убирает запись вслед за другой */
const SYSTEM_REASONS = new Set([
  'Взнос по заказу удалён',
  'Заказ вышел из этапа «Оплачено»',
  'Дней уборки в заказе стало меньше',
]);

async function loadDeleted(
  db: PrismaService,
  where: { deletedAt: { gte?: Date; lte?: Date } | { not: null } },
  nameOf: (id: string | null) => string | null,
): Promise<DeletedFact[]> {
  const client = { select: { fullName: true, phone: true } } as const;
  const parent = { select: { deletedAt: true, client } } as const;

  const [orders, payments, entries, reports, bonuses, visits, clients, cleaners] =
    await Promise.all([
      db.order.findMany({
        where,
        select: {
          id: true,
          deletedAt: true,
          deletedById: true,
          deleteReason: true,
          stage: true,
          cleaningType: true,
          area: true,
          finalPrice: true,
          estimatedPrice: true,
          paidAmount: true,
          client,
        },
      }),
      db.orderPayment.findMany({
        where,
        include: { bank: { select: { title: true } }, order: parent },
      }),
      db.financeEntry.findMany({ where, include: { order: parent } }),
      db.report.findMany({ where, include: { order: parent } }),
      db.bonus.findMany({ where }),
      db.shiftGroup.findMany({
        where,
        include: { order: parent, members: { select: { rate: true } } },
      }),
      db.client.findMany({
        where,
        select: {
          id: true,
          deletedAt: true,
          deletedById: true,
          deleteReason: true,
          fullName: true,
          phone: true,
        },
      }),
      db.cleaner.findMany({
        where,
        select: {
          id: true,
          deletedAt: true,
          deletedById: true,
          deleteReason: true,
          fullName: true,
        },
      }),
    ]);

  // премия уносит в корзину и свой расход — это одно действие, а не два
  const bonusKeys = new Set(bonuses.map((b) => `bonus:${b.id}`));

  type Row = {
    id: string;
    deletedAt: Date | null;
    deletedById: string | null;
    deleteReason: string | null;
  };
  type Parent = {
    deletedAt: Date | null;
    client: { fullName: string; phone: string };
  } | null;

  const fact = (
    type: DeletedFact['type'],
    row: Row,
    title: string,
    over: Partial<DeletedFact> & { parent?: Parent } = {},
  ): DeletedFact => {
    const { parent: owner, ...rest } = over;
    const at = row.deletedAt as Date;
    return {
      type,
      id: row.id,
      at,
      day: dayKey(at),
      byName: nameOf(row.deletedById),
      title,
      clientName: owner?.client.fullName ?? null,
      phone: phoneText(owner?.client.phone),
      amount: null,
      paid: null,
      stage: null,
      reportStatus: null,
      reason: row.deleteReason,
      automatic:
        SYSTEM_REASONS.has(row.deleteReason ?? '') ||
        // удалено тем же движением, что и заказ
        owner?.deletedAt?.getTime() === at.getTime(),
      ...rest,
    };
  };

  return [
    ...orders.map((o) =>
      fact(
        'ORDER',
        o,
        `${TYPE_LABEL[o.cleaningType] ?? o.cleaningType}${o.area ? `, ${o.area} м²` : ''}`,
        {
          clientName: o.client.fullName,
          phone: phoneText(o.client.phone),
          amount: priceOf(o),
          paid: o.paidAmount,
          stage: o.stage,
        },
      ),
    ),
    ...payments.map((p) =>
      fact(
        'PAYMENT',
        p,
        `${channelOf(p.method, p.bank?.title) ?? 'Способ не указан'}, оплата ${dayKey(p.paidAt)
          .split('-')
          .reverse()
          .join('.')}`,
        { parent: p.order, amount: p.amount },
      ),
    ),
    ...entries.map((e) => {
      const f = fact('FINANCE', e, `${kindLabel(e.kind)} — ${e.title}`, {
        parent: e.order,
        amount: e.amount,
      });
      return { ...f, automatic: f.automatic || (!!e.autoKey && bonusKeys.has(e.autoKey)) };
    }),
    ...reports.map((r) =>
      fact('REPORT', r, `Ведомость — ${r.clientName}`, {
        parent: r.order,
        clientName: r.clientName,
        phone: phoneText(r.clientPhone),
        amount: r.totalPrice,
        reportStatus: r.status,
      }),
    ),
    ...bonuses.map((b) =>
      fact('BONUS', b, `Премия — ${b.recipientName}: ${b.reason}`, { amount: b.amount }),
    ),
    ...visits.map((v) =>
      fact('VISIT', v, `Выезд — ${v.address}`, {
        parent: v.order,
        amount: v.members.reduce((s, m) => s + m.rate, 0),
      }),
    ),
    ...clients.map((c) =>
      fact('CLIENT', c, `Клиент — ${c.fullName}`, { clientName: c.fullName, phone: phoneText(c.phone) }),
    ),
    ...cleaners.map((c) => fact('CLEANER', c, `Клинер — ${c.fullName}`)),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}

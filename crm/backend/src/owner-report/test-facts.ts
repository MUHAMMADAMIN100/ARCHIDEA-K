import {
  AuditFact,
  DeletedFact,
  EntryFact,
  Facts,
  OrderFact,
  PaymentFact,
  ReportFact,
  VisitFact,
} from './facts';

/** Заготовки для тестов: честные данные, к которым у проверок нет вопросов */

export const TODAY = '2026-12-01';

export function order(over: Partial<OrderFact> = {}): OrderFact {
  return {
    id: 'o1',
    day: '2026-11-10',
    registeredDay: '2026-11-10',
    closedDay: '2026-11-10',
    updatedDay: '2026-11-13',
    stage: 'PAID',
    clientId: 'k1',
    clientName: 'Фархунда',
    phone: '+992900000001',
    address: 'ул. Айни, 1',
    clientDiscount: 0,
    managerId: 'm1',
    managerName: 'Муслим',
    source: 'Instagram',
    sourceDetail: null,
    service: 'Генеральная',
    units: 100,
    unit: 'м²',
    unitPrice: 25,
    tariffPrice: 25,
    tariffDay: '2026-08-01',
    minimumApplied: false,
    calcTotal: 2500,
    isManualPrice: false,
    price: 2500,
    priceBefore: 2500,
    discount: 0,
    paid: 2500,
    paymentsSum: 2500,
    cash: 2500,
    debt: 0,
    guests: [],
    team: [{ id: 'c1', name: 'Зарина' }],
    visitDays: ['2026-11-12'],
    hasClosedVisit: true,
    staffPay: 560,
    guestPay: 0,
    guestPayMissed: 0,
    expenses: 0,
    profit: 1940,
    bookIncome: 2500,
    cleaningStart: '2026-11-12',
    cleaningEnd: '2026-11-12',
    cleaningDays: 1,
    rejectionReason: null,
    lastTouchDay: '2026-11-13',
    nextStepDay: null,
    reportsCount: 1,
    inFunnel: true,
    inRevenue: true,
    ...over,
  };
}

/** Открытый заказ: деньги ещё не получены, уборки не было */
export function lead(over: Partial<OrderFact> = {}): OrderFact {
  return order({
    id: 'lead',
    stage: 'NEW',
    closedDay: null,
    paid: 0,
    paymentsSum: 0,
    cash: 0,
    debt: 2500,
    team: [],
    visitDays: [],
    hasClosedVisit: false,
    staffPay: 0,
    profit: 2500,
    bookIncome: 0,
    cleaningStart: null,
    cleaningEnd: null,
    reportsCount: 0,
    inRevenue: false,
    lastTouchDay: '2026-11-30',
    ...over,
  });
}

export function payment(over: Partial<PaymentFact> = {}): PaymentFact {
  return {
    id: 'p1',
    day: '2026-11-12',
    createdDay: '2026-11-12',
    amount: 2500,
    method: 'CASH',
    channel: 'Наличные',
    note: null,
    createdById: 'm1',
    createdByName: 'Муслим',
    orderId: 'o1',
    orderRegisteredDay: '2026-11-10',
    clientName: 'Фархунда',
    phone: '+992900000001',
    managerId: 'm1',
    managerName: 'Муслим',
    ...over,
  };
}

export function expense(over: Partial<EntryFact> = {}): EntryFact {
  return {
    id: 'e1',
    day: '2026-11-12',
    createdDay: '2026-11-12',
    kind: 'EXPENSE',
    category: 'TRANSPORT',
    categoryLabel: 'Транспорт',
    amount: 100,
    title: 'Такси',
    comment: 'до объекта',
    manual: true,
    hasAutoKey: false,
    channel: null,
    createdById: 's1',
    createdByName: 'Ибодат',
    orderId: null,
    clientName: null,
    ...over,
  };
}

export function visit(over: Partial<VisitFact> = {}): VisitFact {
  return {
    id: 'v1',
    day: '2026-11-12',
    status: 'CLOSED',
    address: 'ул. Айни, 1',
    startTime: '09:00',
    orderId: 'o1',
    clientName: 'Фархунда',
    phone: '+992900000001',
    brigadeName: 'Первая',
    brigadierName: 'Зарина',
    managerName: 'Муслим',
    inPay: true,
    people: [{ cleanerId: 'c1', name: 'Зарина', role: 'Бригадир', guest: false, rate: 330 }],
    ...over,
  };
}

export function report(over: Partial<ReportFact> = {}): ReportFact {
  return {
    id: 'r1',
    orderId: 'o1',
    clientName: 'Фархунда',
    phone: '+992900000001',
    status: 'ACCEPTED',
    day: '2026-11-12',
    createdDay: '2026-11-13',
    totalPrice: 2500,
    discount: 0,
    managerName: 'Муслим',
    brigadierName: 'Зарина',
    acceptedByName: 'Аниса',
    acceptedDay: '2026-11-14',
    workers: [
      { name: 'Зарина', role: 'Бригадир', days: 1, rate: 330, fine: 0, extra: 0 },
      { name: 'Гулнамо', role: 'Клинер', days: 1, rate: 230, fine: 0, extra: 0 },
    ],
    expenses: [],
    ...over,
  };
}

export function audit(over: Partial<AuditFact> = {}): AuditFact {
  const day = over.day ?? '2026-11-20';
  return {
    id: 'a1',
    at: new Date(`${day}T07:00:00.000Z`),
    day,
    entity: 'ORDER',
    entityId: 'o1',
    title: 'Заказ — Фархунда, 100 м²',
    action: 'UPDATE',
    summary: null,
    changes: [],
    actorId: 'm1',
    actorName: 'Муслим',
    ...over,
  };
}

export function deleted(over: Partial<DeletedFact> = {}): DeletedFact {
  return {
    type: 'ORDER',
    id: 'o1',
    at: new Date('2026-11-20T07:00:00.000Z'),
    day: '2026-11-20',
    byName: 'Муслим',
    title: 'Генеральная, 100 м²',
    clientName: 'Фархунда',
    phone: '+992900000001',
    amount: 2500,
    paid: 0,
    stage: 'NEW',
    reportStatus: null,
    reason: 'дубль',
    automatic: false,
    ...over,
  };
}

export function facts(over: Partial<Facts> = {}): Facts {
  const orders = over.orders ?? [];
  return {
    today: TODAY,
    from: '2026-11-01',
    to: '2026-11-30',
    orders,
    orderRefs: new Map(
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
    ),
    payments: [],
    entries: [],
    visits: [],
    shifts: [],
    fines: [],
    bonuses: [],
    reports: [],
    cleaners: [
      { id: 'c1', name: 'Зарина', rate: 330, isActive: true, deletedDay: null, brigade: 'Первая' },
      { id: 'c2', name: 'Гулнамо', rate: 230, isActive: true, deletedDay: null, brigade: 'Первая' },
    ],
    users: [
      { id: 'm1', name: 'Муслим', role: 'MANAGER', isOwner: false },
      { id: 's1', name: 'Ибодат', role: 'SUPERVISOR', isOwner: false },
      { id: 'a1', name: 'Аниса', role: 'DIRECTOR', isOwner: true },
    ],
    audit: [],
    deleted: [],
    ...over,
  };
}

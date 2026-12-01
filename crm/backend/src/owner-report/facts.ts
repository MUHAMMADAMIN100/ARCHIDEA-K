import {
  FinanceCategory,
  FinanceKind,
  FunnelStage,
  PaymentMethod,
  ReportStatus,
  Role,
  ShiftGroupStatus,
} from '@prisma/client';
import { AuditChange } from '../audit/audit.types';
import { OrderGuest } from '../common/order-guests';

/**
 * Факты для отчёта основателя — данные компании в готовом к проверке виде.
 *
 * Загрузка из базы, проверки и Excel разделены намеренно. Проверки ищут, где
 * теряются деньги, поэтому обязаны быть чистыми функциями: их можно прогнать
 * тестом на выдуманном заказе, без базы и без сервера.
 *
 * Все поля `day` — календарные дни Душанбе в виде «ГГГГ-ММ-ДД». Их можно
 * сравнивать как строки и не думать о часовом поясе.
 */

export interface OrderFact {
  id: string;
  /** Дата оформления — её можно поменять руками */
  day: string;
  /** Когда заказ на самом деле появился в CRM — поменять нельзя */
  registeredDay: string;
  closedDay: string | null;
  updatedDay: string;
  stage: FunnelStage;
  clientId: string;
  clientName: string;
  phone: string | null;
  address: string | null;
  /** Постоянная скидка из карточки клиента */
  clientDiscount: number;
  managerId: string | null;
  managerName: string | null;
  source: string;
  sourceDetail: string | null;
  service: string;
  units: number;
  unit: string;
  /** Цена за единицу в заказе и в сегодняшнем прайсе */
  unitPrice: number | null;
  tariffPrice: number | null;
  /** Когда прайс этой услуги меняли в последний раз */
  tariffDay: string | null;
  minimumApplied: boolean;
  /** Сколько заказ стоил бы по расчёту CRM (уже со скидкой) */
  calcTotal: number;
  isManualPrice: boolean;
  price: number;
  priceBefore: number;
  discount: number;
  /** Оплачено по карточке и отдельно — сумма платежей; обязаны совпадать */
  paid: number;
  paymentsSum: number;
  cash: number;
  debt: number;
  guests: OrderGuest[];
  /** Штатные: назначенные в карточке и бывшие на выездах */
  team: { id: string | null; name: string }[];
  visitDays: string[];
  hasClosedVisit: boolean;
  staffPay: number;
  guestPay: number;
  /** Разовые вписаны, но выезда нет — аналитика их не считает */
  guestPayMissed: number;
  /** Расходы книги, привязанные к этому заказу */
  expenses: number;
  profit: number;
  /** Доходы книги по этому заказу */
  bookIncome: number;
  cleaningStart: string | null;
  cleaningEnd: string | null;
  cleaningDays: number;
  rejectionReason: string | null;
  /** Последнее касание: правка заказа или разговор с клиентом */
  lastTouchDay: string;
  /** Ближайшая запланированная дата: звонок, осмотр, уборка, напоминание */
  nextStepDay: string | null;
  reportsCount: number;
  /** Обращение создано в выбранном периоде */
  inFunnel: boolean;
  /** Деньги заказа вошли в выручку выбранного периода */
  inRevenue: boolean;
}

/** Короткие сведения о любом заказе — для записей истории и удалений */
export interface OrderRef {
  id: string;
  clientName: string;
  phone: string | null;
  managerName: string | null;
  /** Когда заказ внесли в CRM: старые заказы вносят уже после уборки */
  registeredDay: string;
  cleaningEnd: string | null;
  price: number;
  stage: FunnelStage;
}

export interface PaymentFact {
  id: string;
  /** День, когда деньги получены, и день, когда их внесли в CRM */
  day: string;
  createdDay: string;
  amount: number;
  method: PaymentMethod | null;
  channel: string;
  note: string | null;
  createdById: string | null;
  createdByName: string | null;
  orderId: string;
  /** Когда внесли сам заказ: вместе с ним вносят и его старые оплаты */
  orderRegisteredDay: string;
  clientName: string;
  phone: string | null;
  managerId: string | null;
  managerName: string | null;
}

export interface EntryFact {
  id: string;
  day: string;
  createdDay: string;
  kind: FinanceKind;
  category: FinanceCategory;
  categoryLabel: string;
  amount: number;
  title: string;
  comment: string | null;
  /** Внесена или исправлена человеком */
  manual: boolean;
  /** Создана системой по ключу (платёж, заказ, премия) */
  hasAutoKey: boolean;
  channel: string | null;
  createdById: string | null;
  createdByName: string | null;
  orderId: string | null;
  clientName: string | null;
}

export interface VisitPerson {
  cleanerId: string | null;
  name: string;
  role: string;
  guest: boolean;
  rate: number;
}

export interface VisitFact {
  id: string;
  day: string;
  status: ShiftGroupStatus;
  address: string;
  startTime: string | null;
  orderId: string | null;
  clientName: string | null;
  phone: string | null;
  brigadeName: string | null;
  brigadierName: string | null;
  managerName: string | null;
  /** Выезд вошёл в плитку «ЗП клинеров» */
  inPay: boolean;
  people: VisitPerson[];
}

export interface ShiftFact {
  id: string;
  day: string;
  cleanerId: string;
  cleanerName: string;
  rate: number;
  note: string | null;
  fromVisit: boolean;
}

export interface FineFact {
  id: string;
  day: string;
  cleanerId: string;
  cleanerName: string;
  amount: number;
  reason: string;
  createdByName: string | null;
}

export interface BonusFact {
  id: string;
  day: string;
  recipientName: string;
  userId: string | null;
  cleanerId: string | null;
  amount: number;
  reason: string;
  createdById: string;
  createdByName: string;
  paidDay: string | null;
}

export interface ReportWorkerFact {
  name: string;
  role: string;
  days: number;
  rate: number;
  fine: number;
  extra: number;
}

export interface ReportFact {
  id: string;
  orderId: string | null;
  clientName: string;
  phone: string | null;
  status: ReportStatus;
  /** День работ, а если он не указан — день создания */
  day: string;
  createdDay: string;
  totalPrice: number;
  discount: number;
  managerName: string | null;
  brigadierName: string | null;
  acceptedByName: string | null;
  acceptedDay: string | null;
  workers: ReportWorkerFact[];
  expenses: { title: string; amount: number; note: string | null }[];
}

export interface CleanerFact {
  id: string;
  name: string;
  rate: number;
  isActive: boolean;
  deletedDay: string | null;
  brigade: string | null;
}

export interface UserFact {
  id: string;
  name: string;
  role: Role;
  isOwner: boolean;
}

export interface AuditFact {
  id: string;
  at: Date;
  day: string;
  entity: string;
  entityId: string;
  title: string;
  action: string;
  summary: string | null;
  changes: AuditChange[];
  actorId: string | null;
  actorName: string;
}

export type DeletedType =
  | 'ORDER'
  | 'PAYMENT'
  | 'FINANCE'
  | 'REPORT'
  | 'BONUS'
  | 'VISIT'
  | 'CLIENT'
  | 'CLEANER';

export interface DeletedFact {
  type: DeletedType;
  id: string;
  at: Date;
  day: string;
  byName: string | null;
  title: string;
  clientName: string | null;
  phone: string | null;
  amount: number | null;
  paid: number | null;
  stage: FunnelStage | null;
  reportStatus: ReportStatus | null;
  reason: string | null;
  /** Ушло в корзину само — вместе с заказом или по правилу системы */
  automatic: boolean;
}

export interface Facts {
  /** Сегодня по Душанбе */
  today: string;
  from: string | null;
  to: string | null;
  /** Заказы периода, а также все ещё открытые и неоплаченные до его конца */
  orders: OrderFact[];
  orderRefs: Map<string, OrderRef>;
  payments: PaymentFact[];
  entries: EntryFact[];
  visits: VisitFact[];
  shifts: ShiftFact[];
  fines: FineFact[];
  bonuses: BonusFact[];
  reports: ReportFact[];
  cleaners: CleanerFact[];
  users: UserFact[];
  audit: AuditFact[];
  deleted: DeletedFact[];
}

/** Насколько срочно проверить. Это повод посмотреть, а не обвинение. */
export type Level = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Finding {
  level: Level;
  topic: string;
  /** Короткое название: по нему случаи складываются в сводку */
  title: string;
  details: string;
  /** Сумма, которую стоит проверить; null — в деньгах не измерить */
  amount: number | null;
  /** Кого спросить */
  who: string | null;
  day: string | null;
  subject: string | null;
  phone: string | null;
  orderId: string | null;
  howTo: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Сколько полных дней от a до b; отрицательное — b раньше */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / DAY_MS,
  );
}

/** «2026-12-01» → «01.12.2026» */
export function ru(day: string | null | undefined): string {
  return day ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : '—';
}

/** Имена сравниваем без регистра, лишних пробелов и разницы «ё/е» */
export function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

/** Доля в процентах; от нуля доли не бывает */
export function percent(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

export const NO_MANAGER = 'Без ответственного';

/**
 * Экономика одного заказа — тем же правилом, что и плитка «ЗП клинеров».
 *
 * Штатные считаются по каждому выезду. Разовые берутся из карточки, один раз
 * на заказ и только если выезд есть. Когда выезда нет, аналитика их выплату
 * не видит: показываем её отдельно, чтобы деньги не потерялись молча.
 */
export function orderEconomics(o: {
  price: number;
  visits: { people: { rate: number; guest: boolean }[] }[];
  guests: OrderGuest[];
  expenses: number;
}): { staffPay: number; guestPay: number; guestPayMissed: number; profit: number } {
  const staffPay = o.visits.reduce(
    (sum, v) => sum + v.people.reduce((s, p) => s + (p.guest ? 0 : p.rate), 0),
    0,
  );
  const guests = o.guests.reduce((sum, g) => sum + g.rate, 0);
  const guestPay = o.visits.length ? guests : 0;
  return {
    staffPay,
    guestPay,
    guestPayMissed: guests - guestPay,
    profit: o.price - staffPay - guests - o.expenses,
  };
}

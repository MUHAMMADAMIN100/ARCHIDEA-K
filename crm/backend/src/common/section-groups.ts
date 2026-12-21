import { SectionKey } from './access';

/**
 * Справочники, которые нужны сразу нескольким разделам.
 *
 * Карточка заказа открывается не только из воронки: из клиента, календаря,
 * дашборда, ведомости, аналитики. Список клинеров нужен и команде, и
 * выездам, и форме заказа. Читать такие данные может тот, кто работает хоть
 * в одном из перечисленных разделов, — иначе закрытие, например, «Команды»
 * сломало бы назначение клинеров в заказе. Менять их можно только из своего
 * раздела.
 */

/** Чтение заказа: карточка, план, история, оплаты */
export const ORDER_READERS: SectionKey[] = [
  'funnel',
  'clients',
  'calendar',
  'dashboard',
  'reports',
  'shifts',
  'finance',
  'analytics',
];

/** Чтение клиентов: поиск клиента в формах заказа, КП, напоминаний */
export const CLIENT_READERS: SectionKey[] = [
  'clients',
  'funnel',
  'calendar',
  'dashboard',
  'proposals',
  'reminders',
  'tasks',
  'finance',
  'analytics',
];

/** Список клинеров: команда, выезды, заказ, ведомость, премии, карточка клиента */
export const CLEANER_READERS: SectionKey[] = [
  'team',
  'shifts',
  'funnel',
  'reports',
  'finance',
  'bonuses',
  'clients',
];

/** Список бригад */
export const BRIGADE_READERS: SectionKey[] = ['team', 'shifts', 'reports', 'funnel'];

/** Банки — для оплат в заказе, книги доходов, премий и справочника услуг */
export const BANK_READERS: SectionKey[] = [
  'funnel',
  'finance',
  'bonuses',
  'services',
  'reports',
];

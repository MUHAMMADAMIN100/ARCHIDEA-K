import {
  FinanceCategory,
  FinanceKind,
  FunnelStage,
  ReportStatus,
  Role,
  ShiftGroupStatus,
} from '@prisma/client';
import { SOURCE_LABEL, TYPE_LABEL } from '../analytics/analytics.service';
import { ROLE_TITLE } from '../common/permissions';
import { formatDateTime } from '../common/time/dushanbe';
import { categoryLabel, kindLabel } from '../finance/finance.constants';

/** Русские названия — те же, что на экранах CRM */

export const STAGE_LABEL: Record<FunnelStage, string> = {
  NEW: 'Новая заявка',
  PROCESSING: 'Обработка',
  INSPECTION: 'Осмотр объекта',
  OFFER: 'Коммерческое предложение',
  CONFIRMED: 'Подтверждён',
  IN_PROGRESS: 'В работе',
  DONE: 'К оплате',
  PAID: 'Оплачено / Закрыто',
  REJECTED: 'Отказ',
};

export const VISIT_STATUS: Record<ShiftGroupStatus, string> = {
  PLANNED: 'Запланирован',
  IN_PROGRESS: 'В работе',
  CLOSED: 'Закрыт',
};

export const REPORT_STATUS: Record<ReportStatus, string> = {
  DRAFT: 'Черновик',
  SENT: 'Отправлена',
  ACCEPTED: 'Принята',
};

export const ENTITY_LABEL: Record<string, string> = {
  ORDER: 'Заказ',
  CLIENT: 'Клиент',
  USER: 'Сотрудник',
  SHIFT_GROUP: 'Выезд',
  SHIFT: 'Смена',
  SERVICE: 'Услуга',
  TASK: 'Задача',
  CLEANER: 'Клинер',
  REPORT: 'Ведомость',
  FINANCE: 'Финансы',
  BONUS: 'Премия',
  PROPOSAL: 'КП',
  CHECKLIST: 'Чек-лист',
  REMINDER: 'Напоминание',
  PAYMENT: 'Платёж',
  VISIT: 'Выезд',
};

export const ACTION_LABEL: Record<string, string> = {
  CREATE: 'Создание',
  UPDATE: 'Изменение',
  DELETE: 'Удаление в корзину',
  RESTORE: 'Восстановление',
  PURGE: 'Удаление навсегда',
  STAGE_CHANGE: 'Смена этапа',
};

const DIRT_LABEL: Record<string, string> = {
  LIGHT: 'Лёгкая',
  MEDIUM: 'Средняя',
  HEAVY: 'Тяжёлая',
};

/**
 * Значение из истории — словами.
 *
 * Журнал хранит коды и идентификаторы: «MANAGER → DIRECTOR», «cm3x…→ cm9k…».
 * Человеку в отчёте нужны «Менеджер → Руководитель» и имена.
 */
export function showValue(
  field: string,
  value: string | null,
  names: Map<string, string> = new Map(),
): string {
  if (value === null || value === '') return '—';
  if (value === '***') return 'скрыто';
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
  if (field.endsWith('Id')) return names.get(value) ?? value;
  switch (field) {
    case 'role':
      return ROLE_TITLE[value as Role] ?? value;
    case 'stage':
      return STAGE_LABEL[value as FunnelStage] ?? value;
    case 'cleaningType':
    case 'serviceKey':
      return TYPE_LABEL[value] ?? names.get(value) ?? value;
    case 'source':
      return (
        SOURCE_LABEL[value] ??
        { AUTO: 'Автоматически', MANUAL: 'Вручную' }[value] ??
        value
      );
    case 'dirtLevel':
      return DIRT_LABEL[value] ?? value;
    case 'category':
      return categoryLabel(value as FinanceCategory);
    case 'kind':
      return value === 'INCOME' || value === 'EXPENSE' ? kindLabel(value as FinanceKind) : value;
    default:
      return value;
  }
}

import { Facts, Finding, Level } from '../facts';
import { bookChecks, paymentChecks } from './money';
import { orderChecks, priceChecks } from './orders';
import { managerChecks, removedChecks } from './people';
import { reportChecks } from './reports';
import { staffChecks } from './staff';

export const LEVEL_ORDER: Record<Level, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

/**
 * Все поводы для проверки: сначала срочные, внутри — самые большие суммы.
 *
 * Отметка значит «посмотрите», а не «виноват»: у скидки, правки и удаления
 * обычно есть нормальная причина. Поэтому к каждой приложено, как проверить.
 */
export function runChecks(facts: Facts): Finding[] {
  return [
    ...priceChecks(facts),
    ...paymentChecks(facts),
    ...orderChecks(facts),
    ...bookChecks(facts),
    ...staffChecks(facts),
    ...reportChecks(facts),
    ...removedChecks(facts),
    ...managerChecks(facts),
  ].sort(
    (a, b) =>
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      (b.amount ?? 0) - (a.amount ?? 0) ||
      (b.day ?? '').localeCompare(a.day ?? ''),
  );
}

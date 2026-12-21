import {
  daysBetween,
  DeletedFact,
  Facts,
  Finding,
  Level,
  NO_MANAGER,
  OrderFact,
  percent,
} from '../facts';
import { showValue } from '../labels';
import { aboutChange, BEFORE_WORK, groupBy, LIMITS, pct, sum, TOPIC } from './finding';

const DELETED_TITLE: Partial<Record<DeletedFact['type'], string>> = {
  ORDER: 'Удалён заказ',
  PAYMENT: 'Удалён платёж',
  FINANCE: 'Удалена запись книги',
  REPORT: 'Удалена ведомость',
  BONUS: 'Удалена премия',
};

function deletedLevel(d: DeletedFact): Level {
  switch (d.type) {
    case 'ORDER': {
      const worked = d.stage === 'IN_PROGRESS' || d.stage === 'DONE' || d.stage === 'PAID';
      return worked || (d.paid ?? 0) > 0 ? 'HIGH' : 'LOW';
    }
    case 'PAYMENT':
      return 'HIGH';
    case 'FINANCE':
      return d.title.startsWith('Доход') ? 'HIGH' : 'MEDIUM';
    case 'REPORT':
      return d.reportStatus === 'ACCEPTED' ? 'HIGH' : 'LOW';
    default:
      return 'LOW';
  }
}

/** Поля сотрудника, от которых зависят права */
const ACCESS_FIELDS = [
  'role',
  'login',
  'canManageOps',
  'canManageTasks',
  'canSeeTrash',
  'noFinance',
  'canSeeReports',
  'passwordHash',
];

/** Что удалили и кому открыли доступ */
export function removedChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];

  for (const d of facts.deleted) {
    const title = DELETED_TITLE[d.type];
    // то, что ушло в корзину вместе с заказом, уже видно по самому заказу
    if (!title || d.automatic) continue;
    result.push({
      level: deletedLevel(d),
      topic: TOPIC.removed,
      title,
      details:
        d.title +
        (d.paid ? `. Было оплачено: ${d.paid}` : '') +
        `. Причина: ${d.reason ?? 'не указана'}`,
      amount: d.amount,
      who: d.byName,
      day: d.day,
      subject: d.clientName ?? d.title,
      phone: d.phone,
      orderId: null,
      howTo:
        d.type === 'ORDER' || d.type === 'PAYMENT'
          ? 'Позвоните клиенту: была ли уборка и сколько он заплатил. Запись можно вернуть из корзины.'
          : 'Спросите, почему удалили запись. Её можно вернуть из корзины.',
    });
  }

  for (const a of facts.audit) {
    if (a.action === 'PURGE' && a.actorId) {
      result.push(
        aboutChange(facts, a, {
          level: 'HIGH',
          topic: TOPIC.removed,
          title: 'Удалено навсегда',
          details: `${a.title}. Вернуть из корзины уже нельзя`,
          amount: null,
          howTo: 'Спросите, почему запись удалили навсегда, а не оставили в корзине.',
        }),
      );
    }

    if (a.entity !== 'USER') continue;
    const changed = a.changes.filter(
      (c) =>
        // доступы со страницы «Роли и доступы» пишутся как access.<раздел>
        (ACCESS_FIELDS.includes(c.field) || c.field.startsWith('access.')) &&
        // свой пароль меняют все, подозрителен только чужой
        !(c.field === 'passwordHash' && a.actorId === a.entityId),
    );
    if (!changed.length) continue;
    result.push(
      aboutChange(facts, a, {
        level: 'MEDIUM',
        topic: TOPIC.removed,
        title: 'Изменили права или пароль',
        details: changed
          .map((c) =>
            c.field === 'passwordHash'
              ? 'пароль изменён'
              : `${c.label}: ${showValue(c.field, c.before)} → ${showValue(c.field, c.after)}`,
          )
          .join('; '),
        amount: null,
        howTo: 'Проверьте, согласовано ли это с вами, и посмотрите права сотрудника в его карточке.',
      }),
    );
  }

  return result;
}

/**
 * Заявка без движения: к ней не прикасались неделю, и следующий шаг не
 * назначен. Запланированный звонок, осмотр или уборка означают, что с
 * заявкой работают, — её потерянной не считаем.
 */
export function isStale(o: OrderFact, today: string): boolean {
  return (
    BEFORE_WORK.includes(o.stage) &&
    daysBetween(o.lastTouchDay, today) >= LIMITS.staleDays &&
    !(o.nextStepDay && o.nextStepDay >= today)
  );
}

const managerKey = (o: OrderFact) => o.managerId ?? '';

/** Работа менеджеров: только сравнение, без выводов о человеке */
export function managerChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];
  const about = (
    name: string | null,
    f: Omit<Finding, 'topic' | 'who' | 'day' | 'subject' | 'phone' | 'orderId'>,
  ): Finding => ({
    topic: TOPIC.managers,
    who: name,
    day: null,
    subject: name ?? NO_MANAGER,
    phone: null,
    orderId: null,
    ...f,
  });

  const stale = facts.orders.filter((o) => isStale(o, facts.today));
  for (const list of groupBy(stale, managerKey)) {
    result.push(
      about(list[0].managerName, {
        level: 'MEDIUM',
        title: 'Заявки без движения',
        details: `Заявок, к которым не прикасались ${LIMITS.staleDays} дней и больше, — ${list.length}. Список — на листе «Потерянные заявки»`,
        amount: sum(list.map((o) => o.price)) || null,
        howTo:
          'Позвоните нескольким клиентам: связались ли с ними. Возможно, клиента обслужили мимо компании.',
      }),
    );
  }

  const created = facts.orders.filter((o) => o.inFunnel);
  const noReason = created.filter((o) => o.stage === 'REJECTED' && !o.rejectionReason?.trim());
  for (const list of groupBy(noReason, managerKey)) {
    result.push(
      about(list[0].managerName, {
        level: 'LOW',
        title: 'Отказы без причины',
        details: `Отказов без указанной причины: ${list.length}`,
        amount: sum(list.map((o) => o.price)) || null,
        howTo: 'Позвоните этим клиентам и спросите, почему они отказались.',
      }),
    );
  }

  const paidShare = (list: OrderFact[]) =>
    percent(list.filter((o) => o.stage === 'PAID').length, list.length);
  const common = paidShare(created);
  for (const list of groupBy(
    created.filter((o) => o.managerId),
    managerKey,
  )) {
    const own = paidShare(list);
    if (list.length < LIMITS.conversionMinOrders || own >= common / 2) continue;
    result.push(
      about(list[0].managerName, {
        level: 'MEDIUM',
        title: 'Низкая конверсия',
        details: `Оплачено ${pct(own)} заявок, по компании — ${pct(common)}. Заявок: ${list.length}`,
        amount: null,
        howTo: 'Прочитайте причины отказов и позвоните нескольким клиентам, которые отказались.',
      }),
    );
  }

  const sold = facts.orders.filter((o) => o.inRevenue);
  const discountShare = (list: OrderFact[]) =>
    percent(sum(list.map((o) => o.discount)), sum(list.map((o) => o.priceBefore)));
  for (const list of groupBy(
    sold.filter((o) => o.managerId),
    managerKey,
  )) {
    const others = sold.filter((o) => o.managerId !== list[0].managerId);
    const own = discountShare(list);
    if (
      list.length < LIMITS.discountMinOrders ||
      !others.length ||
      own < LIMITS.discountMinPercent ||
      own < discountShare(others) * 2
    ) {
      continue;
    }
    result.push(
      about(list[0].managerName, {
        level: 'MEDIUM',
        title: 'Скидок больше, чем у других',
        details: `Скидки — ${pct(own)} от цены, у остальных — ${pct(discountShare(others))}`,
        amount: sum(list.map((o) => o.discount)),
        howTo: 'Позвоните нескольким клиентам со скидкой и сверьте, сколько они заплатили.',
      }),
    );
  }

  return result;
}

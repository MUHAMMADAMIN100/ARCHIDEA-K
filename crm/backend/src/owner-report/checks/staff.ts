import { daysBetween, Facts, Finding, nameKey, ru } from '../facts';
import {
  aboutChange,
  aboutOrder,
  groupBy,
  inPeriod,
  LIMITS,
  settledDay,
  sum,
  TOPIC,
} from './finding';

/** Сумма выплат из записи истории вида «Сабо — 200; Мичгона — 183» */
function guestsTotal(text: string | null): number {
  if (!text) return 0;
  return sum(text.split('; ').map((part) => Number(/— (\d+)$/.exec(part)?.[1] ?? 0)));
}

/** Клинеры и выезды: за что и кому начислены деньги */
export function staffChecks(facts: Facts): Finding[] {
  return [...guestChecks(facts), ...visitChecks(facts), ...payrollChecks(facts)];
}

/** Разовым платят наличными, и карточки клинера у них нет — проверить сложнее всего */
function guestChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];
  const active = facts.cleaners.filter((c) => c.isActive && !c.deletedDay);
  // удалённого из штата могли позвать уже как разового — это не совпадение
  const staffNames = new Set(active.map((c) => nameKey(c.name)));
  const topRate = Math.max(0, ...active.map((c) => c.rate));
  const orders = facts.orders.filter((o) => inPeriod(o) && o.stage !== 'REJECTED');

  for (const o of orders) {
    const team = new Set(o.team.map((t) => nameKey(t.name)));
    for (const g of o.guests) {
      const key = nameKey(g.fullName);
      if (team.has(key) || staffNames.has(key)) {
        const sameOrder = team.has(key);
        result.push(
          aboutOrder(o, {
            level: sameOrder ? 'HIGH' : 'MEDIUM',
            topic: TOPIC.staff,
            title: 'Имя разового совпадает со штатным',
            details: sameOrder
              ? `${g.fullName} есть и в команде заказа, и среди разовых (${g.rate}): возможна двойная оплата`
              : `${g.fullName} есть в штате, но записан(а) разовым: ${g.rate}`,
            amount: g.rate || null,
            howTo:
              'Спросите этого человека, сколько он получил. Если это другой человек с тем же именем, всё в порядке.',
          }),
        );
      }
      const extra = g.rate - topRate * o.cleaningDays;
      if (topRate > 0 && extra > 0) {
        result.push(
          aboutOrder(o, {
            level: 'MEDIUM',
            topic: TOPIC.staff,
            title: 'Разовый получил больше штатного',
            details: `${g.fullName}: ${g.rate}, дней работы: ${o.cleaningDays}. Самая высокая ставка в штате — ${topRate} за день`,
            amount: extra,
            howTo: 'Спросите у бригады, был ли этот человек на объекте и сколько ему заплатили.',
          }),
        );
      }
    }
    if (o.inRevenue && o.guestPayMissed > 0) {
      result.push(
        aboutOrder(o, {
          level: 'MEDIUM',
          topic: TOPIC.staff,
          title: 'Выплата разовым не вошла в прибыль',
          details:
            `Разовым записано ${o.guestPayMissed}, но выезда по заказу нет. ` +
            'Аналитика эту выплату не считает, поэтому прибыль завышена',
          amount: o.guestPayMissed,
          howTo: 'Спросите, была ли уборка и кто в ней участвовал. Затем добавьте выезд.',
        }),
      );
    }
  }

  const hired = orders.flatMap((o) => o.guests.map((g) => ({ o, g })));
  for (const list of groupBy(hired, (x) => nameKey(x.g.fullName))) {
    const orderCount = new Set(list.map((x) => x.o.id)).size;
    if (orderCount < LIMITS.regularGuestOrders) continue;
    const total = sum(list.map((x) => x.g.rate));
    result.push({
      level: 'LOW',
      topic: TOPIC.staff,
      title: 'Разовый работает постоянно',
      details: `${list[0].g.fullName}: заказов ${orderCount}, выплачено ${total}`,
      amount: total,
      who: null,
      day: null,
      subject: list[0].g.fullName,
      phone: null,
      orderId: null,
      howTo:
        'Попросите познакомить вас с этим человеком. Если он работает постоянно, заведите ему карточку клинера.',
    });
  }

  for (const a of facts.audit) {
    if (a.entity !== 'ORDER' || a.action !== 'UPDATE') continue;
    const change = a.changes.find((c) => c.field === 'guestCleaners');
    const ref = facts.orderRefs.get(a.entityId);
    const end = ref?.cleaningEnd ?? null;
    const settled = settledDay(ref);
    // команду часто дописывают вечером или на следующий день — это нормально
    if (!change || !end || !settled || daysBetween(settled, a.day) < 2) continue;
    const added = guestsTotal(change.after) - guestsTotal(change.before);
    if (added <= 0) continue;
    result.push(
      aboutChange(facts, a, {
        level: 'MEDIUM',
        topic: TOPIC.staff,
        title: 'Разовых клинеров добавили после уборки',
        details: `Уборка закончилась ${ru(end)}. Было: ${change.before ?? '—'}. Стало: ${change.after ?? '—'}`,
        amount: added,
        howTo: 'Спросите у клиента и бригады, был ли этот человек на объекте.',
      }),
    );
  }

  return result;
}

function visitChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];
  const cleaners = new Map(facts.cleaners.map((c) => [c.id, c]));
  /*
   * Только выезды, за которые уже начислены деньги: закрытые или вошедшие в
   * «ЗП клинеров». Запланированный выезд неоплаченного заказа ничего не стоил,
   * и отмечать по нему честную бригаду нельзя.
   */
  const counted = facts.visits.filter((v) => v.inPay || v.status === 'CLOSED');
  const worked = counted.flatMap((v) =>
    v.people.flatMap((p) => (p.cleanerId ? [{ v, p, id: p.cleanerId }] : [])),
  );

  for (const list of groupBy(worked, (w) => `${w.id}|${w.v.day}`)) {
    const visits = new Set(list.map((w) => w.v.id));
    if (visits.size < 2) continue;
    const places = [...new Set(list.map((w) => w.v.clientName ?? w.v.address))];
    result.push({
      level: 'MEDIUM',
      topic: TOPIC.staff,
      title: 'Два выезда за один день',
      details:
        `${list[0].p.name}, ${ru(list[0].v.day)}: ${places.join('; ')}. ` +
        'В «Выплатах» у человека одна смена за день, а в аналитике ставка считается за каждый выезд',
      amount: sum(list.slice(1).map((w) => w.p.rate)),
      who: list[0].v.brigadierName ?? list[0].v.managerName,
      day: list[0].v.day,
      subject: list[0].p.name,
      phone: null,
      orderId: list[1].v.orderId,
      howTo: 'Спросите бригадира, был ли человек на обоих объектах и сколько ему заплатили.',
    });
  }

  for (const list of groupBy(worked, (w) => w.id)) {
    const cleaner = cleaners.get(list[0].id);
    if (!cleaner) continue;

    const above = list.filter((w) => w.p.rate > cleaner.rate);
    if (above.length) {
      result.push({
        level: 'MEDIUM',
        topic: TOPIC.staff,
        title: 'Ставка выше, чем в карточке',
        details: `${cleaner.name}: в карточке ${cleaner.rate}, а на выездах до ${Math.max(...above.map((w) => w.p.rate))}. Таких выездов: ${above.length}`,
        amount: sum(above.map((w) => w.p.rate - cleaner.rate)),
        who: above[0].v.managerName,
        day: above[0].v.day,
        subject: cleaner.name,
        phone: null,
        orderId: above[0].v.orderId,
        howTo:
          'Если ставку в карточке недавно снизили, всё в порядке. Если нет, спросите, кто поднял её для выезда.',
      });
    }

    for (const w of list) {
      if (!cleaner.deletedDay || w.v.day <= cleaner.deletedDay) continue;
      result.push({
        level: 'HIGH',
        topic: TOPIC.staff,
        title: 'Начисление удалённому клинеру',
        details: `${cleaner.name}: карточка удалена ${ru(cleaner.deletedDay)}, выезд был ${ru(w.v.day)}`,
        amount: w.p.rate,
        who: w.v.managerName,
        day: w.v.day,
        subject: w.v.clientName ?? w.v.address,
        phone: w.v.phone,
        orderId: w.v.orderId,
        howTo: 'Узнайте, работал ли человек в тот день и кто получил деньги.',
      });
    }
  }

  for (const v of counted) {
    const pay = sum(v.people.map((p) => p.rate));
    if (v.orderId || pay <= 0) continue;
    result.push({
      level: 'MEDIUM',
      topic: TOPIC.staff,
      title: 'Выезд без заказа',
      details: `${v.address}: ${v.people.map((p) => p.name).join(', ')}. Зарплата есть, а выручки нет`,
      amount: pay,
      who: v.managerName ?? v.brigadierName,
      day: v.day,
      subject: v.address,
      phone: null,
      orderId: null,
      howTo: 'Узнайте, чей это объект и кому заплатил клиент. Возможно, уборка прошла мимо CRM.',
    });
  }

  return result;
}

function payrollChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];

  const manual = facts.shifts.filter((s) => !s.fromVisit && !s.note?.startsWith('Ведомость:'));
  for (const list of groupBy(manual, (s) => s.cleanerId)) {
    result.push({
      level: 'MEDIUM',
      topic: TOPIC.staff,
      title: 'Смены без выезда',
      details: `${list[0].cleanerName}: смен, отмеченных вручную, — ${list.length} (${list
        .slice(0, 5)
        .map((s) => ru(s.day))
        .join(', ')}${list.length > 5 ? ' и другие' : ''}). По ним нет ни выезда, ни ведомости`,
      amount: sum(list.map((s) => s.rate)),
      who: null,
      day: list[0].day,
      subject: list[0].cleanerName,
      phone: null,
      orderId: null,
      howTo: 'В «Истории изменений» найдите, кто отметил смены, и узнайте, на каком объекте работал клинер.',
    });
  }

  for (const a of facts.audit) {
    const m = /^Штраф (\d+) сомони отменён/.exec(a.summary ?? '');
    if (a.entity !== 'CLEANER' || !m) continue;
    result.push(
      aboutChange(facts, a, {
        level: 'MEDIUM',
        topic: TOPIC.staff,
        title: 'Штраф отменили',
        details: a.summary ?? '',
        amount: Number(m[1]),
        howTo: 'Спросите, почему отменили штраф и кто это согласовал.',
      }),
    );
  }

  return result;
}

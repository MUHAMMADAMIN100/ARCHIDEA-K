import { AuditFact, daysBetween, Facts, Finding, percent, ru } from '../facts';
import {
  aboutChange,
  aboutOrder,
  BEFORE_WORK,
  cutLevel,
  groupBy,
  inPeriod,
  LIMITS,
  pct,
  settledDay,
  sum,
  TOPIC,
} from './finding';

/** Цены и скидки: где заказ стоил меньше, чем мог бы */
export function priceChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];

  for (const o of facts.orders.filter(inPeriod)) {
    if (o.stage === 'REJECTED') continue;

    if (o.discount > 0) {
      const share = percent(o.discount, o.priceBefore);
      const usual = o.clientDiscount > 0 && o.discount === o.clientDiscount;
      result.push(
        aboutOrder(o, {
          level: cutLevel(share),
          topic: TOPIC.prices,
          title: 'Скидка',
          details:
            `${o.discount} из ${o.priceBefore} (${pct(share)})` +
            (usual ? ' — это постоянная скидка клиента' : ''),
          amount: o.discount,
          howTo:
            'Позвоните клиенту: сколько он заплатил и обещали ли ему скидку. Не было скидки — спросите, где разница.',
        }),
      );
    }

    // сравнивать с сегодняшним прайсом честно, только если его с тех пор не меняли
    const tariffChanged = !!o.tariffDay && o.tariffDay > o.day;
    const tariffNote = tariffChanged
      ? `. Внимание: прайс меняли после заказа (${ru(o.tariffDay)}), разница может быть из-за этого`
      : '';

    if (o.isManualPrice && o.price < o.calcTotal) {
      const cut = o.calcTotal - o.price;
      const share = percent(cut, o.calcTotal);
      result.push(
        aboutOrder(o, {
          level: tariffChanged ? 'LOW' : cutLevel(share),
          topic: TOPIC.prices,
          title: 'Цена снижена вручную',
          details: `По расчёту CRM ${o.calcTotal}, в заказе ${o.price} (на ${pct(share)} меньше)${tariffNote}`,
          amount: cut,
          howTo:
            'Спросите, почему сумму вписали вручную, и сверьте с клиентом, сколько он заплатил.',
        }),
      );
    }

    if (
      !o.isManualPrice &&
      !o.minimumApplied &&
      o.units > 0 &&
      o.unitPrice !== null &&
      o.tariffPrice !== null &&
      o.unitPrice < o.tariffPrice
    ) {
      const share = percent(o.tariffPrice - o.unitPrice, o.tariffPrice);
      result.push(
        aboutOrder(o, {
          level: tariffChanged ? 'LOW' : cutLevel(share),
          topic: TOPIC.prices,
          title: 'Цена за единицу ниже прайса',
          details: `${o.unitPrice} вместо ${o.tariffPrice} за ${o.unit}, объём ${o.units}${tariffNote}`,
          amount: (o.tariffPrice - o.unitPrice) * o.units,
          howTo: 'Уточните, кто разрешил цену ниже прайса, и сверьте оплату с клиентом.',
        }),
      );
    }

    if (o.stage === 'PAID' && o.price <= 0) {
      result.push(
        aboutOrder(o, {
          level: 'HIGH',
          topic: TOPIC.prices,
          title: 'Заказ без суммы',
          details: 'Заказ оплачен и закрыт, но его цена — 0. В выручку он ничего не добавил',
          amount: null,
          howTo: 'Узнайте у клиента, сколько он заплатил, и проверьте, куда внесли деньги.',
        }),
      );
    }
  }

  for (const a of facts.audit) {
    if (a.entity !== 'ORDER') continue;
    const change = a.changes.find((c) => c.field === 'finalPrice');
    const ref = facts.orderRefs.get(a.entityId);
    const end = ref?.cleaningEnd ?? null;
    const settled = settledDay(ref);
    if (!change || !end || !settled || a.day <= settled) continue;
    const cut = Number(change.before) - Number(change.after);
    if (!(cut > 0)) continue;
    const others = a.changes
      .filter((c) => ['discount', 'area', 'seats', 'pricePerSqm', 'customExtras'].includes(c.field))
      .map((c) => `${c.label}: ${c.before ?? '—'} → ${c.after ?? '—'}`);
    result.push(
      aboutChange(facts, a, {
        level: 'HIGH',
        topic: TOPIC.prices,
        title: 'Сумму снизили после уборки',
        details:
          `Уборка закончилась ${ru(end)}, сумма была ${change.before}, стала ${change.after}` +
          (others.length ? `. Вместе с этим — ${others.join('; ')}` : ''),
        amount: cut,
        howTo: 'Позвоните клиенту и сравните, сколько он заплатил, с суммой до изменения.',
      }),
    );
  }

  return result;
}

/** Ход заказов: что не похоже на обычную работу */
export function orderChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];

  for (const o of facts.orders) {
    if (BEFORE_WORK.includes(o.stage) && o.cleaningEnd) {
      const late = daysBetween(o.cleaningEnd, facts.today);
      if (late >= LIMITS.missedCleaningDays) {
        result.push(
          aboutOrder(o, {
            level: late >= LIMITS.missedCleaningUrgentDays ? 'HIGH' : 'MEDIUM',
            topic: TOPIC.orders,
            title: 'День уборки прошёл, этап не сменили',
            details: `Уборка назначена на ${ru(o.cleaningEnd)}, прошло дней: ${late}`,
            amount: Math.max(0, o.price - o.paid) || null,
            howTo:
              'Позвоните клиенту: была ли уборка и кому он заплатил. Уборка могла пройти мимо CRM.',
          }),
        );
      }
    }
  }

  // кто последним менял дату оформления: история идёт от новых записей к старым
  const dateMoves = new Map<string, AuditFact>();
  for (const a of facts.audit) {
    if (a.entity !== 'ORDER' || dateMoves.has(a.entityId)) continue;
    if (a.changes.some((c) => c.field === 'createdAt')) dateMoves.set(a.entityId, a);
  }

  for (const o of facts.orders.filter(inPeriod)) {
    if (o.stage === 'REJECTED') {
      const hadTeam = o.team.length + o.guests.length > 0;
      const afterCleaning =
        !!o.cleaningStart &&
        o.cleaningStart <= facts.today &&
        o.updatedDay >= o.cleaningStart &&
        (hadTeam || o.hasClosedVisit);
      if (o.paid > 0 || afterCleaning) {
        result.push(
          aboutOrder(o, {
            level: o.paid > 0 ? 'HIGH' : 'MEDIUM',
            topic: TOPIC.orders,
            title: 'Отказ после уборки или оплаты',
            details:
              o.paid > 0
                ? `Клиент заплатил ${o.paid}, но заказ отмечен как отказ: в выручку он не вошёл`
                : `Команда была назначена на ${ru(o.cleaningStart)}, а последнее изменение отказа — ${ru(o.updatedDay)}`,
            amount: o.paid > 0 ? o.paid : o.price || null,
            howTo:
              'Позвоните клиенту и спросите, убрали ли у него и сколько он заплатил. Спросите и команду.',
          }),
        );
      }
      continue;
    }

    if (o.stage === 'PAID' && o.day.slice(0, 7) !== o.registeredDay.slice(0, 7)) {
      const moved = dateMoves.get(o.id);
      result.push(
        aboutOrder(o, {
          level: Math.abs(daysBetween(o.day, o.registeredDay)) > 3 ? 'MEDIUM' : 'LOW',
          topic: TOPIC.orders,
          title: 'Заказ отнесён к другому месяцу',
          details:
            `В CRM его внесли ${ru(o.registeredDay)}, а дата оформления — ${ru(o.day)}. ` +
            'Выручка попала в месяц даты оформления' +
            (moved ? `. Дату изменили ${ru(moved.day)}` : ''),
          amount: o.price || null,
          who: moved?.actorName ?? o.managerName,
          howTo:
            'Проверьте, когда клиент обратился на самом деле. Перенос меняет показатели и премии месяца.',
        }),
      );
    }

    if (o.stage === 'PAID' && !o.managerName) {
      result.push(
        aboutOrder(o, {
          level: 'LOW',
          topic: TOPIC.orders,
          title: 'Заказ без ответственного',
          details: 'Заказ оплачен, но не указано, кто за него отвечал',
          amount: null,
          howTo: 'Посмотрите в истории заказа, кто его вёл, и укажите ответственного.',
        }),
      );
    }

    if (!o.inRevenue || o.price <= 0) continue;
    const pay = o.staffPay + o.guestPay + o.guestPayMissed;
    if (o.profit < 0) {
      result.push(
        aboutOrder(o, {
          level: 'HIGH',
          topic: TOPIC.orders,
          title: 'Убыточный заказ',
          details: `Цена ${o.price}, зарплата клинеров ${pay}, расходы заказа ${o.expenses}`,
          amount: -o.profit,
          howTo: 'Проверьте, верно ли указаны люди, дни и ставки и не занижена ли цена.',
        }),
      );
    } else if (percent(pay, o.price) > LIMITS.payPercent) {
      result.push(
        aboutOrder(o, {
          level: 'MEDIUM',
          topic: TOPIC.orders,
          title: 'Зарплата больше половины цены',
          details: `Клинерам ${pay} из ${o.price} (${pct(percent(pay, o.price))})`,
          amount: pay,
          howTo: 'Проверьте, столько ли людей и дней было нужно и все ли они были на объекте.',
        }),
      );
    }
    if (pay === 0) {
      result.push(
        aboutOrder(o, {
          level: 'MEDIUM',
          topic: TOPIC.orders,
          title: 'Нет зарплаты клинеров',
          details: 'Заказ оплачен, но по нему никому ничего не начислено. Прибыль может быть завышена',
          amount: null,
          howTo: 'Спросите, кто делал уборку, кто им заплатил и из каких денег.',
        }),
      );
    }
  }

  result.push(...duplicateOrders(facts), ...orderHistory(facts));
  return result;
}

function duplicateOrders(facts: Facts): Finding[] {
  const live = facts.orders.filter((o) => inPeriod(o) && o.stage !== 'REJECTED');
  const groups = groupBy(live, (o) =>
    o.cleaningStart
      ? `${o.clientId}|уборка|${o.cleaningStart}`
      : `${o.clientId}|дата|${o.day}|${o.price}`,
  );
  return groups
    .filter((g) => g.length > 1)
    .map((g) =>
      aboutOrder(g[1], {
        level: g[0].cleaningStart ? 'MEDIUM' : 'LOW',
        topic: TOPIC.orders,
        title: 'Похоже на дубль заказа',
        details: g[0].cleaningStart
          ? `Заказов одного клиента с уборкой ${ru(g[0].cleaningStart)}: ${g.length}`
          : `Заказов одного клиента за ${ru(g[0].day)} с одной и той же суммой: ${g.length}`,
        amount: sum(g.slice(1).map((o) => o.price)) || null,
        howTo:
          'Откройте заказы клиента. Если это один и тот же заказ, лишний завышает показатели.',
      }),
    );
}

function orderHistory(facts: Facts): Finding[] {
  const result: Finding[] = [];
  for (const a of facts.audit) {
    if (a.entity !== 'ORDER') continue;
    const ref = facts.orderRefs.get(a.entityId);

    if (a.action === 'STAGE_CHANGE' && /^Оплачено.*→/.test(a.summary ?? '')) {
      result.push(
        aboutChange(facts, a, {
          level: 'MEDIUM',
          topic: TOPIC.orders,
          title: 'Оплаченный заказ возвращали в работу',
          details: a.summary ?? '',
          amount: ref?.price || null,
          howTo: 'Откройте историю заказа: что изменили после возврата — сумму, команду или оплату.',
        }),
      );
    }

    const manager = a.changes.find((c) => c.field === 'managerId');
    if (manager?.before && a.actorId && manager.after === a.actorId) {
      const was = facts.users.find((u) => u.id === manager.before)?.name ?? 'другого сотрудника';
      result.push(
        aboutChange(facts, a, {
          level: 'MEDIUM',
          topic: TOPIC.orders,
          title: 'Сотрудник назначил чужой заказ на себя',
          details: `Раньше за заказ отвечал(а): ${was}`,
          amount: ref?.price || null,
          howTo: 'Спросите прежнего ответственного, согласован ли перенос. Он влияет на показатели и премии.',
        }),
      );
    }
  }
  return result;
}

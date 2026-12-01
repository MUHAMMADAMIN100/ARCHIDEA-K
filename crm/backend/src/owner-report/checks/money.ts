import { daysBetween, EntryFact, Facts, Finding, nameKey, ru } from '../facts';
import {
  aboutChange,
  aboutOrder,
  groupBy,
  inPeriod,
  LIMITS,
  sum,
  TOPIC,
} from './finding';

/** Долги и оплаты: все ли деньги клиента дошли до компании */
export function paymentChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];

  for (const o of facts.orders) {
    if (o.stage === 'PAID' && o.debt > 0) {
      result.push(
        aboutOrder(o, {
          level: 'HIGH',
          topic: TOPIC.payments,
          title: 'Закрыт без полной оплаты',
          details: `Цена ${o.price}, оплачено ${o.paid}. Заказ закрыт, хотя деньги получены не все`,
          amount: o.debt,
          howTo: 'Спросите клиента, остался ли он должен. Если заплатил всё — где остаток?',
        }),
      );
    } else if ((o.stage === 'DONE' || o.stage === 'IN_PROGRESS') && o.debt > 0) {
      // у выполненного заказа без даты уборки считаем от даты оформления
      const since = o.cleaningEnd ?? (o.stage === 'DONE' ? o.day : null);
      const days = since ? daysBetween(since, facts.today) : 0;
      if (since && days >= LIMITS.debtDays) {
        result.push(
          aboutOrder(o, {
            level: days >= LIMITS.oldDebtDays ? 'HIGH' : 'MEDIUM',
            topic: TOPIC.payments,
            title: 'Долг после уборки',
            details:
              `Оплачено ${o.paid} из ${o.price}. ` +
              (o.cleaningEnd
                ? `Уборка закончилась ${ru(since)}, прошло дней: ${days}`
                : `Заказ выполнен, дата уборки не указана. Оформлен ${ru(since)}, прошло дней: ${days}`),
            amount: o.debt,
            howTo:
              'Позвоните клиенту и спросите, платил ли он. Если да — кому и когда отдал деньги.',
          }),
        );
      }
    }
  }

  for (const o of facts.orders.filter(inPeriod)) {
    if (o.paid !== o.paymentsSum) {
      result.push(
        aboutOrder(o, {
          level: 'HIGH',
          topic: TOPIC.payments,
          title: 'Оплата не сходится с платежами',
          details: `В карточке оплачено ${o.paid}, а сумма платежей — ${o.paymentsSum}`,
          amount: Math.abs(o.paid - o.paymentsSum),
          howTo: 'Сверьте платежи в карточке с тем, что заплатил клиент.',
        }),
      );
    }
    if (o.stage === 'PAID' && o.price > 0 && o.paid > o.price) {
      result.push(
        aboutOrder(o, {
          level: 'MEDIUM',
          topic: TOPIC.payments,
          title: 'Клиент переплатил',
          details: `Цена ${o.price}, оплачено ${o.paid}`,
          amount: o.paid - o.price,
          howTo: 'Узнайте, вернули ли клиенту разницу или цену снизили уже после оплаты.',
        }),
      );
    }
    if (o.inRevenue && o.price > 0 && o.bookIncome !== o.price && o.debt === 0) {
      const less = o.bookIncome < o.price;
      result.push(
        aboutOrder(o, {
          level: less ? 'HIGH' : 'MEDIUM',
          topic: TOPIC.payments,
          title: 'Доход в книге не сходится с заказом',
          details: `Цена заказа ${o.price}, доходов по нему в книге — ${o.bookIncome}`,
          amount: Math.abs(o.price - o.bookIncome),
          howTo: less
            ? 'Найдите платежи заказа в книге: запись удалили или уменьшили?'
            : 'Проверьте, не внесли ли один и тот же доход дважды.',
        }),
      );
    }
  }

  for (const p of facts.payments) {
    const days = daysBetween(p.day, p.createdDay);
    // платежи без автора перенесла система из прежнего учёта
    if (!p.createdById || days < LIMITS.lateEntryDays) continue;
    // вместе со старым заказом вносят и его старые оплаты
    const lateOrder = daysBetween(p.day, p.orderRegisteredDay) >= LIMITS.lateEntryDays;
    result.push({
      level: lateOrder ? 'LOW' : 'MEDIUM',
      topic: TOPIC.payments,
      title: 'Оплату внесли с опозданием',
      details:
        `Деньги получены ${ru(p.day)}, в CRM внесены ${ru(p.createdDay)} (${p.channel}), прошло дней: ${days}` +
        (lateOrder ? `. Сам заказ внесли в CRM только ${ru(p.orderRegisteredDay)}` : ''),
      amount: p.amount,
      who: p.createdByName,
      day: p.day,
      subject: p.clientName,
      phone: p.phone,
      orderId: p.orderId,
      howTo: 'Спросите, где были деньги всё это время. Если оплата банком — сверьте с выпиской.',
    });
  }

  for (const a of facts.audit) {
    const m = /^Платёж изменён:(?:\s*(\d+) → (\d+) сомони)?/.exec(a.summary ?? '');
    if (a.entity !== 'ORDER' || !m) continue;
    const cut = Number(m[1] ?? 0) - Number(m[2] ?? 0);
    result.push(
      aboutChange(facts, a, {
        level: cut > 0 ? 'HIGH' : 'MEDIUM',
        topic: TOPIC.payments,
        title: 'Платёж изменили',
        details: a.summary ?? '',
        amount: cut !== 0 ? Math.abs(cut) : null,
        howTo: 'Спросите клиента, сколько, когда и как он заплатил, и сверьте с карточкой.',
      }),
    );
  }

  return result;
}

const isExpense = (e: EntryFact) => e.kind === 'EXPENSE';

/** Книга доходов и расходов */
export function bookChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];
  const expenses = facts.entries.filter(isExpense);

  const entry = (
    e: EntryFact,
    f: Omit<Finding, 'topic' | 'who' | 'day' | 'subject' | 'phone' | 'orderId'>,
  ): Finding => ({
    topic: TOPIC.book,
    who: e.createdByName,
    day: e.day,
    subject: e.clientName ?? e.title,
    phone: null,
    orderId: e.orderId,
    ...f,
  });

  // записи системы повторяться не могут: у каждой свой ключ
  const byHand = expenses.filter((e) => !e.hasAutoKey);
  for (const g of groupBy(
    byHand,
    (e) => `${e.day}|${e.category}|${e.amount}|${nameKey(e.title)}`,
  )) {
    if (g.length < 2) continue;
    result.push(
      entry(g[1], {
        level: 'MEDIUM',
        title: 'Похоже на двойной расход',
        details: `«${g[0].title.trim()}» по ${g[0].amount} за ${ru(g[0].day)}, записей: ${g.length}`,
        amount: sum(g.slice(1).map((e) => e.amount)),
        howTo: 'Попросите чек на каждую запись. Если трата была одна, удалите лишнюю.',
      }),
    );
  }

  for (const g of groupBy(expenses, (e) => e.category)) {
    if (g.length <= LIMITS.bigExpenseSample) continue;
    const total = sum(g.map((e) => e.amount));
    for (const e of g) {
      // среднее по остальным: сам крупный расход не должен его завышать
      const average = (total - e.amount) / (g.length - 1);
      if (average <= 0 || e.amount < average * LIMITS.bigExpenseTimes) continue;
      result.push(
        entry(e, {
          level: 'MEDIUM',
          title: 'Необычно крупный расход',
          details: `«${e.title}» — ${e.amount}. Другие расходы статьи «${e.categoryLabel}» — в среднем ${Math.round(average)}`,
          amount: e.amount,
          howTo: 'Попросите чек или договор и узнайте, кто согласовал расход.',
        }),
      );
    }
  }

  for (const e of expenses) {
    if (e.category === 'OTHER_EXPENSE' && !e.comment?.trim()) {
      result.push(
        entry(e, {
          level: 'LOW',
          title: 'Прочий расход без пояснения',
          details: `«${e.title}» — ${e.amount}, комментария нет`,
          amount: e.amount,
          howTo: 'Попросите чек и пояснение, на что потратили деньги.',
        }),
      );
    }
    const days = daysBetween(e.day, e.createdDay);
    if (!e.hasAutoKey && days >= LIMITS.lateEntryDays) {
      result.push(
        entry(e, {
          level: 'LOW',
          title: 'Расход внесли с опозданием',
          details: `«${e.title}»: дата расхода ${ru(e.day)}, внесён ${ru(e.createdDay)}, прошло дней: ${days}`,
          amount: e.amount,
          howTo: 'Попросите чек с датой. Расходы задним числом меняют итоги прошлых периодов.',
        }),
      );
    }
  }

  for (const e of facts.entries) {
    if (e.category === 'ORDER_PAYMENT' && !e.orderId) {
      result.push(
        entry(e, {
          level: 'MEDIUM',
          title: 'Оплата заказа без самого заказа',
          details: `«${e.title}» — ${e.amount}. Запись не связана ни с одним заказом`,
          amount: e.amount,
          howTo: 'Узнайте, за какой заказ эти деньги и почему его нет в CRM.',
        }),
      );
    }
  }

  const inBook = sum(
    expenses.filter((e) => e.category === 'CLEANERS_SALARY').map((e) => e.amount),
  );
  const accrued = sum(
    facts.orders.filter((o) => o.inRevenue).map((o) => o.staffPay + o.guestPay),
  );
  if (inBook > 0 && accrued > 0) {
    result.push({
      level: 'MEDIUM',
      topic: TOPIC.book,
      title: 'Возможен двойной учёт ЗП клинеров',
      details: `По выездам начислено ${accrued}, и ещё ${inBook} внесено в книгу. Из прибыли вычтены обе суммы`,
      amount: Math.min(inBook, accrued),
      who: null,
      day: null,
      subject: 'Вся компания',
      phone: null,
      orderId: null,
      howTo:
        'Узнайте, за что выплаты в книге. Если за те же выезды, прибыль на самом деле больше, чем в отчёте.',
    });
  }

  for (const b of facts.bonuses) {
    if (!b.userId || b.userId !== b.createdById) continue;
    result.push({
      level: 'HIGH',
      topic: TOPIC.book,
      title: 'Премия самому себе',
      details: `${b.amount} — «${b.reason}». Получатель и тот, кто начислил, — один человек`,
      amount: b.amount,
      who: b.createdByName,
      day: b.day,
      subject: b.recipientName,
      phone: null,
      orderId: null,
      howTo: 'Проверьте, согласовали ли с вами эту премию.',
    });
  }

  for (const a of facts.audit) {
    if (a.entity !== 'FINANCE' || a.action !== 'UPDATE') continue;
    const change = a.changes.find((c) => c.field === 'amount');
    if (!change) continue;
    const diff = Number(change.after) - Number(change.before);
    if (!diff) continue;
    const income = a.title.startsWith('Доход');
    result.push(
      aboutChange(facts, a, {
        // доход стал меньше или расход стал больше — компания потеряла
        level: (income ? diff < 0 : diff > 0) ? 'HIGH' : 'MEDIUM',
        topic: TOPIC.book,
        title: 'Запись в книге изменили',
        details: `${a.title}: было ${change.before}, стало ${change.after}`,
        amount: Math.abs(diff),
        howTo: 'Попросите чек или подтверждение оплаты на новую сумму.',
      }),
    );
  }

  return result;
}

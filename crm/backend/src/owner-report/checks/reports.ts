import { daysBetween, Facts, Finding, ReportFact, ru } from '../facts';
import { aboutChange, aboutOrder, groupBy, LIMITS, sum, TOPIC } from './finding';

/** Начислено по ставкам — без штрафов и доплат */
export const basePay = (r: ReportFact) => sum(r.workers.map((w) => w.days * w.rate));

/** Платёжные ведомости: совпадает ли бумага с заказом, выездами и книгой */
export function reportChecks(facts: Facts): Finding[] {
  const result: Finding[] = [];
  const orders = new Map(facts.orders.map((o) => [o.id, o]));

  const about = (
    r: ReportFact,
    f: Omit<Finding, 'topic' | 'who' | 'day' | 'subject' | 'phone' | 'orderId'>,
  ): Finding => ({
    topic: TOPIC.reports,
    who: r.managerName,
    day: r.day,
    subject: r.clientName,
    phone: r.phone,
    orderId: r.orderId,
    ...f,
  });

  for (const r of facts.reports) {
    const order = r.orderId ? orders.get(r.orderId) : undefined;
    const pay = basePay(r);

    if (order?.stage === 'PAID' && r.totalPrice !== order.price) {
      result.push(
        about(r, {
          level: r.totalPrice < order.price ? 'HIGH' : 'MEDIUM',
          title: 'Сумма ведомости не сходится с заказом',
          details: `В ведомости ${r.totalPrice}, в заказе ${order.price}`,
          amount: Math.abs(r.totalPrice - order.price),
          howTo: 'Узнайте у клиента, сколько он заплатил, и исправьте неверную сумму.',
        }),
      );
    }

    if (order?.stage === 'PAID' && order.visitDays.length) {
      const visits = order.staffPay + order.guestPay;
      if (pay !== visits) {
        result.push(
          about(r, {
            level: pay > visits ? 'HIGH' : 'MEDIUM',
            title: 'Зарплата в ведомости не сходится с выездами',
            details: `По ставкам в ведомости ${pay}, по выездам ${visits}`,
            amount: Math.abs(pay - visits),
            howTo: 'Сравните людей, дни и ставки в ведомости и на листе «Выезды».',
          }),
        );
      }
    }

    if (r.status === 'DRAFT') {
      const days = daysBetween(r.createdDay, facts.today);
      if (days >= LIMITS.draftReportDays) {
        result.push(
          about(r, {
            level: 'LOW',
            title: 'Ведомость не отправлена',
            details: `Черновик создан ${ru(r.createdDay)}, прошло дней: ${days}`,
            amount: pay || null,
            howTo: 'Попросите ответственного проверить и отправить ведомость.',
          }),
        );
      }
      continue;
    }

    if (!r.orderId && pay > 0) {
      result.push(
        about(r, {
          level: 'MEDIUM',
          title: 'Ведомость без заказа',
          details: `Зарплата ${pay} и сумма ${r.totalPrice} не связаны ни с одним заказом, в прибыль они не вошли`,
          amount: pay,
          howTo: 'Узнайте, какой это объект, и проверьте, есть ли в CRM его заказ и оплата.',
        }),
      );
    }

    const extras = sum(r.workers.map((w) => w.extra));
    if (extras > 0) {
      result.push(
        about(r, {
          level: 'MEDIUM',
          title: 'Доплаты из ведомости не вошли в прибыль',
          details: `Доплаты: ${r.workers
            .filter((w) => w.extra > 0)
            .map((w) => `${w.name} — ${w.extra}`)
            .join('; ')}. Аналитика считает только ставки по выездам`,
          amount: extras,
          howTo: 'Узнайте, за что доплатили и есть ли эта сумма в книге расходов.',
        }),
      );
    }

    const spent = sum(r.expenses.map((e) => e.amount));
    const missing = spent - (order?.expenses ?? 0);
    // заказ из другого периода не загружен — о его расходах судить нельзя
    const known = !r.orderId || !!order;
    if (known && spent > 0 && missing > 0) {
      result.push(
        about(r, {
          level: 'MEDIUM',
          title: 'Расходов из ведомости нет в книге',
          details: `В ведомости расходов на ${spent} (${r.expenses
            .map((e) => `${e.title} — ${e.amount}`)
            .join('; ')}), а в книге по этому заказу — ${order?.expenses ?? 0}`,
          amount: missing,
          howTo:
            'Попросите чеки. Если расход внесли в книгу без привязки к заказу, всё в порядке.',
        }),
      );
    }
  }

  const linked = facts.reports.filter((r) => r.orderId);
  for (const list of groupBy(linked, (r) => r.orderId as string)) {
    if (list.length < 2) continue;
    result.push(
      about(list[1], {
        level: 'HIGH',
        title: 'Две ведомости по одному заказу',
        details: `Ведомостей по заказу: ${list.length}. Одну и ту же работу могли оплатить дважды`,
        amount: sum(list.slice(1).map(basePay)) || null,
        howTo: 'Откройте обе ведомости, узнайте, по какой выдали деньги, и удалите лишнюю.',
      }),
    );
  }

  for (const o of facts.orders) {
    if (!o.inRevenue || o.reportsCount > 0) continue;
    result.push(
      aboutOrder(o, {
        level: 'LOW',
        topic: TOPIC.reports,
        title: 'Нет ведомости',
        details: 'Заказ оплачен, но ведомости по нему нет',
        amount: o.staffPay + o.guestPay || null,
        howTo: 'Проверьте на листе «Удалённое», не удалили ли ведомость. Если нет — создайте её.',
      }),
    );
  }

  for (const a of facts.audit) {
    if (a.entity !== 'REPORT' || a.action !== 'UPDATE') continue;
    const summary = a.summary ?? '';
    if (summary.startsWith('Ведомость ПРИНЯТА')) {
      result.push(
        aboutChange(facts, a, {
          level: 'HIGH',
          topic: TOPIC.reports,
          title: 'Принятая ведомость изменилась',
          details: summary,
          amount: null,
          howTo: 'Узнайте, почему команду заказа изменили после того, как вы приняли ведомость.',
        }),
      );
    } else if (summary.startsWith('Ведомость изменена вручную')) {
      result.push(
        aboutChange(facts, a, {
          level: 'MEDIUM',
          topic: TOPIC.reports,
          title: 'Ведомость изменили вручную',
          details: a.changes.length
            ? a.changes.map((c) => `${c.label}: ${c.before ?? '—'} → ${c.after ?? '—'}`).join('; ')
            : summary,
          amount: null,
          howTo: 'Сравните старые и новые дни, ставки и расходы. Спросите, почему их изменили.',
        }),
      );
    }
  }

  return result;
}

/**
 * С чем сравнивать выбранный период.
 *
 * Сравнение честное, только когда слева и справа одинаковые отрезки:
 *  - целый месяц, квартал или год сравнивается с предыдущим календарным, а не
 *    с «31 днём назад»;
 *  - незаконченный период сравнивается с таким же числом прошедших дней. Иначе
 *    1 декабря отчёт показал бы «выручка −97 %» против всего ноября.
 *
 * Все даты — календарные дни Душанбе в виде «ГГГГ-ММ-ДД».
 */
export interface ComparedPeriod {
  from: string;
  to: string;
  /** Выбранный период ещё идёт: сравниваются только прошедшие дни */
  partial: boolean;
}

const DAY = 24 * 60 * 60 * 1000;

const ms = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => iso(ms(day) + n * DAY);
/** Сколько дней в отрезке, оба конца включительно */
const daysIn = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY) + 1;

/** Первое число месяца, сдвинутого на n месяцев от day */
function monthStart(day: string, n = 0): string {
  const [y, m] = day.split('-').map(Number);
  return iso(Date.UTC(y, m - 1 + n, 1));
}

/** Сколько целых календарных месяцев (1, 3 или 12) занимает отрезок; 0 — произвольный */
function calendarMonths(from: string, to: string): number {
  if (from !== monthStart(from)) return 0;
  const month = Number(from.slice(5, 7));
  for (const n of [1, 3, 12]) {
    const startsRight = n === 1 || (n === 3 ? (month - 1) % 3 === 0 : month === 1);
    if (startsRight && to === addDays(monthStart(from, n), -1)) return n;
  }
  return 0;
}

export function previousPeriod(
  from: string | undefined,
  to: string | undefined,
  today: string,
): ComparedPeriod | null {
  if (!from) return null; // «всё время» сравнивать не с чем
  const end = to ?? today;
  if (from > end || from > today) return null;

  const partial = end > today;
  const elapsed = daysIn(from, partial ? today : end);
  const months = calendarMonths(from, end);
  const start = months ? monthStart(from, -months) : addDays(from, -daysIn(from, end));
  const lastDay = addDays(from, -1);
  if (!partial) return { from: start, to: lastDay, partial };

  const sameLength = addDays(start, elapsed - 1);
  return { from: start, to: sameLength < lastDay ? sameLength : lastDay, partial };
}

/**
 * День из адреса запроса: undefined — не указан, null — ошибка.
 *
 * Сверка с обратным преобразованием нужна из-за «31 февраля»: JavaScript
 * молча превращает его в 3 марта, и отчёт вышел бы не за тот период.
 */
export function parseDay(value: unknown): string | undefined | null {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = ms(value);
  return Number.isFinite(time) && iso(time) === value ? value : null;
}

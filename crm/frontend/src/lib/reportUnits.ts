import type { Report } from '../types';
import { formatPrice } from './labels';

/**
 * Площадь и цена за единицу в ведомости — двумя строками (просьба владельца).
 *
 * Раньше была одна строка «Площадь и стоимость за единицу», и в ней часто
 * стояло только «82 м²»: цену за метр при составлении ведомости не знали или
 * вписали в заказ позже. Основатель не видел, по скольку взяли заказ.
 *
 * Цифры берутся из карточки заказа (решение владельца): так уже составленные
 * ведомости показывают цену сразу. Если в заказе цифры нет, или ведомость
 * составлена без заказа, разбираем текст, который вписали руками, например
 * «180 м² по 25 с».
 */
export interface ReportUnits {
  qtyLabel: string;
  qty: string;
  priceLabel: string;
  price: string;
}

const NUM = '(\\d+(?:[.,]\\d+)?)';
/** «180 м²», «180 м2», «180 кв. м», «12 мест» — число перед единицей */
const QTY_RE = new RegExp(`${NUM}\\s*(м²|м2|кв\\.?\\s*м|мест)`, 'i');
/** «по 25 с», «по 25 сомони», «по 25с» */
const PRICE_RE = new RegExp(`по\\s*${NUM}\\s*с`, 'i');

function num(s: string): number {
  return Number(s.replace(',', '.'));
}

export function reportUnits(r: Pick<Report, 'order' | 'unitsLabel'>): ReportUnits {
  const text = (r.unitsLabel ?? '').trim();
  const order = r.order;
  const furniture = order?.cleaningType
    ? order.cleaningType === 'FURNITURE'
    : /мест/i.test(text);
  const unit = furniture ? 'мест' : 'м²';

  const fromText = text.match(QTY_RE);
  const priceFromText = text.match(PRICE_RE);

  const orderQty = furniture ? order?.seats : order?.area;
  let qty = '—';
  if (orderQty && orderQty > 0) qty = `${orderQty} ${unit}`;
  else if (fromText) qty = `${fromText[1]} ${unit}`;
  // текст без узнаваемой площади — показываем как вписали, чтобы не потерять
  else if (text) qty = text.replace(PRICE_RE, '').trim() || '—';

  let price = '—';
  if (order?.pricePerSqm && order.pricePerSqm > 0) price = formatPrice(order.pricePerSqm);
  else if (priceFromText) price = formatPrice(num(priceFromText[1]));

  return {
    qtyLabel: furniture ? 'Мест' : 'Площадь',
    qty,
    priceLabel: furniture ? 'Цена за место' : 'Цена за м²',
    price,
  };
}

import { SetMetadata } from '@nestjs/common';
import { Level, SectionKey } from '../access';

export const SECTION_KEY = 'access:section';

export interface SectionRule {
  /** Разделы, любого из которых достаточно */
  sections: SectionKey[];
  /** Какое положение нужно; по умолчанию чтение — «Смотрит», остальное — «Работает» */
  level?: Exclude<Level, 'none'>;
}

/**
 * К какому разделу «Ролей и доступов» относится запрос.
 *
 * Ставится на контроллер целиком или на отдельный метод (метод сильнее).
 * Если разделов несколько, достаточно любого: так справочники, нужные
 * нескольким экранам (клинеры, клиенты, заказ в карточке), остаются у всех,
 * кто работает хоть в одном из этих разделов.
 *
 * Положение по умолчанию — по смыслу запроса: GET только читает и требует
 * «Смотрит», всё остальное меняет данные и требует «Работает».
 */
export const Section = (
  sections: SectionKey | SectionKey[],
  level?: SectionRule['level'],
) =>
  SetMetadata(SECTION_KEY, {
    sections: Array.isArray(sections) ? sections : [sections],
    level,
  } satisfies SectionRule);

import { Role } from '@prisma/client';

/**
 * Роли и доступы (решение владельца, 21.12.2026).
 *
 * Доступ выдаётся каждому сотруднику лично: у каждого раздела CRM три
 * положения — «Нет», «Смотрит», «Работает» — и рядом несколько особых прав.
 * Роль больше ничего не решает сама: она лишь готовый набор, которым
 * основатель заполняет переключатели, а дальше меняет любой.
 *
 * Менять доступы может только основатель (isOwner). Его собственный доступ
 * полный и не закрывается — иначе вернуть права было бы некому.
 *
 * Пока основатель не сохранил человеку доступ (колонка access пустая), права
 * выводятся из роли и старых галочек ровно так, как работали до этой
 * доработки (см. legacyAccess). Поэтому в день выкладки ни у кого ничего не
 * поменялось.
 *
 * Этот файл — единственный источник правды о доступе на сервере. Список
 * разделов отдаётся сайту через GET /access, так что подписи и пояснения
 * на странице «Роли и доступы» всегда совпадают с тем, что проверяет сервер.
 */

export type Level = 'none' | 'view' | 'edit';

export const LEVEL_RANK: Record<Level, number> = { none: 0, view: 1, edit: 2 };

export type SectionKey =
  | 'funnel'
  | 'dashboard'
  | 'clients'
  | 'tasks'
  | 'calendar'
  | 'team'
  | 'shifts'
  | 'checklists'
  | 'proposals'
  | 'reminders'
  | 'analytics'
  | 'finance'
  | 'bonuses'
  | 'reports'
  | 'services'
  | 'users'
  | 'history'
  | 'trash'
  | 'security';

export type SpecialKey =
  | 'allData'
  | 'allTasks'
  | 'editSentProposals'
  | 'cleanerRates'
  | 'trashPurge'
  | 'acceptsLeads';

export interface SectionInfo {
  key: SectionKey;
  group: string;
  label: string;
  /** Раздел только для чтения: у него два положения — «Нет» и «Смотрит» */
  readOnly?: boolean;
  /** Что значит «Смотрит» */
  view: string;
  /** Что значит «Работает» (у разделов только для чтения нет) */
  edit?: string;
}

export interface SpecialInfo {
  key: SpecialKey;
  label: string;
  hint: string;
}

/**
 * Все разделы CRM — в том же порядке и с теми же группами, что в меню.
 * Порядок здесь и есть порядок строк на странице «Роли и доступы».
 */
export const SECTIONS: SectionInfo[] = [
  {
    key: 'funnel',
    group: 'Работа',
    label: 'Воронка и заказы',
    view: 'Видит заказы и открывает их карточки',
    edit: 'Создаёт и правит заказы, двигает по этапам, вносит оплаты',
  },
  {
    key: 'dashboard',
    group: 'Работа',
    label: 'Дашборд',
    readOnly: true,
    view: 'Видит сводку дня: новые заявки, задачи, план',
  },
  {
    key: 'clients',
    group: 'Работа',
    label: 'Клиенты',
    view: 'Видит базу клиентов и их карточки',
    edit: 'Добавляет, правит и удаляет клиентов',
  },
  {
    key: 'tasks',
    group: 'Работа',
    label: 'Задачи',
    view: 'Видит свои задачи',
    edit: 'Ставит, правит и закрывает задачи',
  },
  {
    key: 'calendar',
    group: 'Работа',
    label: 'Календарь',
    readOnly: true,
    view: 'Видит уборки, задачи и звонки по дням',
  },
  {
    key: 'team',
    group: 'Операции',
    label: 'Команда (клинеры и бригады)',
    view: 'Видит клинеров и бригады',
    edit: 'Добавляет, правит и увольняет клинеров, собирает бригады',
  },
  {
    key: 'shifts',
    group: 'Операции',
    label: 'Смены и выезды',
    view: 'Видит выезды и отметки смен',
    edit: 'Создаёт и закрывает выезды, отмечает смены и штрафы',
  },
  {
    key: 'checklists',
    group: 'Операции',
    label: 'Чек-листы',
    view: 'Видит шаблоны чек-листов',
    edit: 'Создаёт и правит шаблоны чек-листов',
  },
  {
    key: 'proposals',
    group: 'Продажи',
    label: 'Коммерческие предложения',
    view: 'Видит КП и их шаблоны',
    edit: 'Создаёт, правит и отправляет КП, ведёт шаблоны',
  },
  {
    key: 'reminders',
    group: 'Продажи',
    label: 'Напоминания',
    view: 'Видит свои напоминания',
    edit: 'Создаёт, отмечает и удаляет напоминания',
  },
  {
    key: 'analytics',
    group: 'Финансы',
    label: 'Аналитика',
    readOnly: true,
    view: 'Видит показатели продаж. Суммы денег — только с доступом к финансам',
  },
  {
    key: 'finance',
    group: 'Финансы',
    label: 'Финансы',
    view: 'Видит выручку, прибыль, книгу доходов и расходов, выплаты',
    edit: 'Ещё и вносит, правит и удаляет операции, возвращает оплаченный заказ',
  },
  {
    key: 'bonuses',
    group: 'Финансы',
    label: 'Премии',
    view: 'Видит премии',
    edit: 'Начисляет, выплачивает и удаляет премии',
  },
  {
    key: 'reports',
    group: 'Финансы',
    label: 'Ведомости',
    view: 'Видит ведомости',
    edit: 'Составляет, правит и отправляет ведомости',
  },
  {
    key: 'services',
    group: 'Управление',
    label: 'Услуги и цены',
    view: 'Видит услуги и цены',
    edit: 'Добавляет и правит услуги и цены',
  },
  {
    key: 'users',
    group: 'Управление',
    label: 'Сотрудники',
    view: 'Видит список сотрудников',
    edit: 'Добавляет сотрудников (набором менеджера), правит их данные, отключает',
  },
  {
    key: 'history',
    group: 'Управление',
    label: 'История изменений',
    readOnly: true,
    view: 'Видит журнал изменений: свои действия или всей компании (см. особые права)',
  },
  {
    key: 'trash',
    group: 'Управление',
    label: 'Корзина',
    view: 'Видит удалённые записи',
    edit: 'Возвращает удалённое из корзины',
  },
  {
    key: 'security',
    group: 'Управление',
    label: 'Безопасность',
    readOnly: true,
    view: 'Видит журнал входов и попыток подбора пароля',
  },
];

export const SPECIALS: SpecialInfo[] = [
  {
    key: 'allData',
    label: 'Видит работу всех сотрудников',
    hint: 'Аналитика по каждому сотруднику, вся история изменений, профили коллег, все напоминания',
  },
  {
    key: 'allTasks',
    label: 'Ведёт задачи всей компании',
    hint: 'Видит все задачи компании и ставит их любому сотруднику',
  },
  {
    key: 'editSentProposals',
    label: 'Правит уже отправленные КП',
    hint: 'Без этого КП можно править, только пока оно черновик',
  },
  {
    key: 'cleanerRates',
    label: 'Меняет ставки клинеров и назначает бригадиров',
    hint: 'Без этого состав команды править можно, а ставку и бригадира — нет',
  },
  {
    key: 'trashPurge',
    label: 'Удаляет из корзины навсегда',
    hint: 'Безвозвратно: вернуть такую запись уже нельзя',
  },
  {
    key: 'acceptsLeads',
    label: 'Получает заявки с сайта',
    hint: 'Новые заявки делятся случайно, но поровну между всеми, у кого это включено и воронка «Работает»',
  },
];

export const SECTION_KEYS = SECTIONS.map((s) => s.key);
export const SPECIAL_KEYS = SPECIALS.map((s) => s.key);

const SECTION_BY_KEY = new Map(SECTIONS.map((s) => [s.key, s]));

export function sectionLabel(key: SectionKey): string {
  return SECTION_BY_KEY.get(key)?.label ?? key;
}

export interface Access {
  sections: Record<SectionKey, Level>;
  special: Record<SpecialKey, boolean>;
}

function build(
  levels: Partial<Record<SectionKey, Level>>,
  special: Partial<Record<SpecialKey, boolean>>,
): Access {
  const sections = {} as Record<SectionKey, Level>;
  for (const s of SECTIONS) {
    const level = levels[s.key] ?? 'none';
    // у раздела только для чтения «Работает» означает то же, что «Смотрит»
    sections[s.key] = s.readOnly && level === 'edit' ? 'view' : level;
  }
  const flags = {} as Record<SpecialKey, boolean>;
  for (const k of SPECIAL_KEYS) flags[k] = special[k] === true;
  return { sections, special: flags };
}

/** Всё на «Работает» — от этого набора отнимаются закрытые разделы */
function allSections(level: Level): Partial<Record<SectionKey, Level>> {
  return Object.fromEntries(SECTION_KEYS.map((k) => [k, level]));
}

/**
 * Готовые наборы ролей.
 *
 * Повторяют то, что каждая роль получала до этой доработки, — кроме личных
 * галочек: корзины, запрета на финансы и приёма заявок. Новому сотруднику
 * приём заявок не включается сам (решение владельца): так однажды заявки
 * с сайта молча ушли Ибодат.
 */
export const ROLE_PRESETS: Record<Role, Access> = {
  [Role.DIRECTOR]: build(
    { ...allSections('edit'), trash: 'none' },
    { allData: true, allTasks: true, editSentProposals: true, cleanerRates: true },
  ),
  [Role.SUPERVISOR]: build(
    { ...allSections('edit'), users: 'none', security: 'none', trash: 'none' },
    { allData: true, allTasks: true, cleanerRates: true },
  ),
  [Role.MANAGER]: build(
    {
      ...allSections('edit'),
      finance: 'none',
      bonuses: 'none',
      reports: 'none',
      users: 'none',
      trash: 'none',
      security: 'none',
    },
    {},
  ),
};

/** Основатель: всё и всегда, кроме приёма заявок с сайта */
export const OWNER_ACCESS: Access = build(allSections('edit'), {
  allData: true,
  allTasks: true,
  editSentProposals: true,
  cleanerRates: true,
  trashPurge: true,
});

export function copyAccess(a: Access): Access {
  return { sections: { ...a.sections }, special: { ...a.special } };
}

/** Поля сотрудника, из которых считается его доступ */
export interface AccessSource {
  role: Role;
  isOwner?: boolean | null;
  access?: unknown;
  canManageOps?: boolean | null;
  canManageTasks?: boolean | null;
  canSeeTrash?: boolean | null;
  noFinance?: boolean | null;
  canSeeReports?: boolean | null;
  acceptsLeads?: boolean | null;
}

/**
 * Доступ по роли и старым галочкам — ровно так, как CRM работала до
 * страницы «Роли и доступы». Действует, пока основатель не сохранил
 * человеку доступ явно.
 */
export function legacyAccess(u: AccessSource): Access {
  const a = copyAccess(ROLE_PRESETS[u.role] ?? ROLE_PRESETS[Role.MANAGER]);

  // корзина — только руководителю и только с личным флагом
  if (u.role === Role.DIRECTOR && u.canSeeTrash) {
    a.sections.trash = 'edit';
    a.special.trashPurge = true;
  }

  // «видит базу всей компании» у менеджера — сводные данные и задачи компании
  if (u.canManageOps) {
    a.special.allData = true;
    a.special.allTasks = true;
  }
  // личный полный доступ к задачам (случай Ироды)
  if (u.canManageTasks) a.special.allTasks = true;

  // персональный запрет на финансы сильнее роли
  if (u.noFinance) {
    a.sections.finance = 'none';
    a.sections.bonuses = 'none';
  }

  // ведомости: управляющему — всегда, менеджеру — только по личной галочке,
  // руководителю — если деньги не закрыты или ведомости открыты галочкой
  if (u.role === Role.MANAGER) {
    a.sections.reports = u.canSeeReports ? 'edit' : 'none';
  } else if (u.role === Role.DIRECTOR) {
    a.sections.reports = !u.noFinance || u.canSeeReports ? 'edit' : 'none';
  } else {
    a.sections.reports = 'edit';
  }

  // заявки с сайта раздавались только менеджерам и управляющим с галочкой
  a.special.acceptsLeads =
    u.acceptsLeads !== false &&
    (u.role === Role.MANAGER || u.role === Role.SUPERVISOR);

  return a;
}

/**
 * Проверить и привести к полному виду доступ, пришедший с сайта или из базы.
 *
 * Неизвестные разделы отбрасываются, недостающие — «Нет». Возвращает null,
 * если это вообще не похоже на доступ (тогда действуют старые правила).
 */
export function normalizeAccess(raw: unknown): Access | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as { sections?: unknown; special?: unknown };
  if (!obj.sections || typeof obj.sections !== 'object' || Array.isArray(obj.sections)) {
    return null;
  }
  const rawSections = obj.sections as Record<string, unknown>;
  const rawSpecial =
    obj.special && typeof obj.special === 'object' && !Array.isArray(obj.special)
      ? (obj.special as Record<string, unknown>)
      : {};
  const levels: Partial<Record<SectionKey, Level>> = {};
  for (const key of SECTION_KEYS) {
    const v = rawSections[key];
    levels[key] = v === 'view' || v === 'edit' ? v : 'none';
  }
  const special: Partial<Record<SpecialKey, boolean>> = {};
  for (const key of SPECIAL_KEYS) special[key] = rawSpecial[key] === true;
  return build(levels, special);
}

/** Действующий доступ сотрудника */
export function computeAccess(u: AccessSource): Access {
  if (u.isOwner) return copyAccess(OWNER_ACCESS);
  return normalizeAccess(u.access) ?? legacyAccess(u);
}

/** Сохранён ли человеку доступ явно (или пока действуют старые правила) */
export function hasExplicitAccess(u: { access?: unknown }): boolean {
  return normalizeAccess(u.access) !== null;
}

export function levelIn(access: Access, key: SectionKey): Level {
  return access.sections[key] ?? 'none';
}

export function meets(level: Level, needed: Level): boolean {
  return LEVEL_RANK[level] >= LEVEL_RANK[needed];
}

/**
 * Уходят ли человеку заявки с сайта.
 *
 * Мало одной галочки «Получает заявки с сайта»: нужна ещё воронка в
 * положении «Работает». Основатель может закрыть кому-то воронку и забыть
 * про галочку — тогда заявки уходили бы тому, кто их не видит и не может
 * взять в работу, и клиенты оставались бы без звонка.
 */
export function takesSiteLeads(access: Access): boolean {
  return access.special.acceptsLeads === true && levelIn(access, 'funnel') === 'edit';
}

/**
 * Что поменялось в доступе — человеческими словами, для журнала изменений
 * и для отчёта основателя.
 */
const LEVEL_TITLE: Record<Level, string> = {
  none: 'Нет',
  view: 'Смотрит',
  edit: 'Работает',
};

export function accessChanges(
  before: Access,
  after: Access,
): { field: string; label: string; before: string; after: string }[] {
  const changes: { field: string; label: string; before: string; after: string }[] = [];
  for (const s of SECTIONS) {
    const was = before.sections[s.key];
    const now = after.sections[s.key];
    if (was !== now) {
      changes.push({
        field: `access.${s.key}`,
        label: s.label,
        before: LEVEL_TITLE[was],
        after: LEVEL_TITLE[now],
      });
    }
  }
  for (const s of SPECIALS) {
    const was = before.special[s.key];
    const now = after.special[s.key];
    if (was !== now) {
      changes.push({
        field: `access.${s.key}`,
        label: s.label,
        before: was ? 'Да' : 'Нет',
        after: now ? 'Да' : 'Нет',
      });
    }
  }
  return changes;
}

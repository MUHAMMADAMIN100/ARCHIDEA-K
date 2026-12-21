import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Inbox, Lock, RotateCcw } from 'lucide-react';
import { api } from '../api/client';
import { useFetch } from '../api/hooks';
import { ErrorState, PageHeader, SkeletonList } from '../components/ui';
import { useToast } from '../components/Toast';
import { useDialog } from '../components/Dialog';
import { ROLE_TITLE } from '../types';
import type { Access, Level, Role, SectionKey, SpecialKey } from '../types';

/*
 * «Роли и доступы» — страница основателя (решение владельца 21.12.2026).
 *
 * Основатель сам решает, кто какие разделы видит и где работает: у каждого
 * раздела три положения — «Нет», «Смотрит», «Работает». Роль — только
 * шаблон: выбрали роль, разделы заполнились её набором, дальше их можно
 * поправить лично человеку.
 *
 * Страница лишь отправляет выбор на сервер: он же проверяет, что сохраняет
 * основатель, и применяет доступ сразу — сотруднику перезаходить не нужно.
 */

interface SectionInfo {
  key: SectionKey;
  group: string;
  label: string;
  readOnly?: boolean;
  view: string;
  edit?: string;
}

interface SpecialInfo {
  key: SpecialKey;
  label: string;
  hint: string;
}

interface AccessUser {
  id: string;
  fullName: string;
  login: string;
  position: string | null;
  role: Role;
  isActive: boolean;
  isOwner: boolean;
  /** Доступ уже сохранён основателем (иначе — прежние правила роли) */
  explicit: boolean;
  access: Access;
}

interface Overview {
  sections: SectionInfo[];
  specials: SpecialInfo[];
  roles: { role: Role; label: string; access: Access }[];
  users: AccessUser[];
}

interface Draft {
  role: Role;
  access: Access;
}

const LEVELS: Level[] = ['none', 'view', 'edit'];
const LEVEL_LABEL: Record<Level, string> = {
  none: 'Нет',
  view: 'Смотрит',
  edit: 'Работает',
};

function clone(a: Access): Access {
  return { sections: { ...a.sections }, special: { ...a.special } };
}

/**
 * Уходят ли заявки с сайта: галочка И воронка «Работает» — то же правило,
 * что у сервера. Без воронки заявка ушла бы тому, кто её не видит.
 */
function takesLeads(a: Access): boolean {
  return a.special.acceptsLeads === true && a.sections.funnel === 'edit';
}

function sameDraft(a: Draft, b: Draft): boolean {
  return a.role === b.role && JSON.stringify(a.access) === JSON.stringify(b.access);
}

/** Что значит выбранное положение раздела — под названием строки */
function levelHint(s: SectionInfo, level: Level): string {
  if (level === 'none') return 'Раздел скрыт из меню и закрыт по прямой ссылке';
  if (level === 'view' || s.readOnly) return s.view;
  return s.edit ?? s.view;
}

/** Положение раздела: «Нет · Смотрит · Работает» одной кнопочной полосой */
function LevelSwitch({
  section,
  value,
  onChange,
}: {
  section: SectionInfo;
  value: Level;
  onChange: (level: Level) => void;
}) {
  const options = section.readOnly ? LEVELS.filter((l) => l !== 'edit') : LEVELS;
  return (
    <div
      role="radiogroup"
      aria-label={section.label}
      className="inline-flex shrink-0 rounded-lg border border-navy-200 bg-navy-50 p-0.5"
    >
      {options.map((level) => {
        const active = value === level;
        const tone =
          level === 'edit'
            ? 'bg-brand-500 text-white'
            : level === 'view'
              ? 'bg-white text-brand-700 ring-1 ring-brand-200'
              : 'bg-white text-navy-800 ring-1 ring-navy-200';
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(level)}
            className={`press min-w-[84px] rounded-md px-3 py-1.5 text-sm font-medium transition-[background-color,color,box-shadow] duration-120 ease-out ${
              active ? `${tone} shadow-sm` : 'text-navy-600 hover:text-navy-900'
            }`}
          >
            {LEVEL_LABEL[level]}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-120 ease-out ${
        checked ? 'bg-brand-500' : 'bg-navy-200'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-120 ease-out ${
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function AccessPage() {
  const { data, loading, error, reload, setData } = useFetch<Overview>('/access');
  const toast = useToast();
  const dialog = useDialog();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [roleNote, setRoleNote] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const users = data?.users ?? [];
  const selected = users.find((u) => u.id === selectedId) ?? null;
  const saved: Draft | null = selected
    ? { role: selected.role, access: selected.access }
    : null;
  const dirty = !!draft && !!saved && !sameDraft(draft, saved);

  // первый вход — сразу открыт первый сотрудник, а не пустой экран
  useEffect(() => {
    if (selectedId || users.length === 0) return;
    const first = users.find((u) => !u.isOwner && u.isActive) ?? users[0];
    setSelectedId(first.id);
  }, [users, selectedId]);

  // выбран другой сотрудник или его доступ обновился с сервера — черновик заново
  useEffect(() => {
    if (!selected) {
      setDraft(null);
      return;
    }
    setDraft((prev) =>
      prev && saving ? prev : { role: selected.role, access: clone(selected.access) },
    );
    setRoleNote(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, JSON.stringify(selected?.access), selected?.role]);

  // несохранённые изменения не теряются молча при закрытии вкладки
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const groups = useMemo(() => {
    const out: { title: string; items: SectionInfo[] }[] = [];
    for (const s of data?.sections ?? []) {
      const g = out.find((x) => x.title === s.group);
      if (g) g.items.push(s);
      else out.push({ title: s.group, items: [s] });
    }
    return out;
  }, [data?.sections]);

  const leadTakers = users.filter((u) => u.isActive && !u.isOwner && takesLeads(u.access));

  const choose = async (id: string) => {
    if (id === selectedId) return;
    if (dirty) {
      const ok = await dialog.confirm({
        title: 'Уйти без сохранения?',
        message: `Изменения доступа «${selected?.fullName}» не сохранены и пропадут.`,
        confirmText: 'Уйти без сохранения',
        cancelText: 'Остаться',
        danger: true,
      });
      if (!ok) return;
    }
    setSelectedId(id);
    // на телефоне список стоит над карточкой — переносим взгляд к ней
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() =>
        editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    }
  };

  const presetFor = (role: Role): Access | null =>
    data?.roles.find((r) => r.role === role)?.access ?? null;

  /** Роль — шаблон: разделы и особые права заполняются её набором */
  const fillFromRole = (role: Role) => {
    const preset = presetFor(role);
    if (!preset || !draft) return;
    const next = clone(preset);
    // раздача заявок — отдельное решение, роль её не переключает
    next.special.acceptsLeads = draft.access.special.acceptsLeads;
    setDraft({ role, access: next });
    setRoleNote(
      `Разделы заполнены по роли «${ROLE_TITLE[role]}». Поправьте, если нужно, и сохраните.`,
    );
  };

  const setLevel = (key: SectionKey, level: Level) =>
    setDraft((d) =>
      d ? { ...d, access: { ...d.access, sections: { ...d.access.sections, [key]: level } } } : d,
    );
  const setSpecial = (key: SpecialKey, value: boolean) =>
    setDraft((d) =>
      d ? { ...d, access: { ...d.access, special: { ...d.access.special, [key]: value } } } : d,
    );

  const save = async () => {
    if (!selected || !draft || saving) return;
    setSaving(true);
    try {
      const res = await api.patch<AccessUser>(`/access/${selected.id}`, {
        role: draft.role,
        access: draft.access,
      });
      setData((prev: Overview | null) =>
        prev
          ? { ...prev, users: prev.users.map((u) => (u.id === res.data.id ? res.data : u)) }
          : prev,
      );
      setDraft({ role: res.data.role, access: clone(res.data.access) });
      setRoleNote(null);
      toast.success(`Доступ «${res.data.fullName}» сохранён — уже действует`);
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Не удалось сохранить доступ. Попробуйте ещё раз');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (!saved) return;
    setDraft({ role: saved.role, access: clone(saved.access) });
    setRoleNote(null);
  };

  if (loading && !data) {
    return (
      <div>
        <PageHeader title="Роли и доступы" />
        <SkeletonList rows={6} />
      </div>
    );
  }
  if (error && !data) {
    return (
      <div>
        <PageHeader title="Роли и доступы" />
        <ErrorState text={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className={dirty ? 'pb-24' : ''}>
      <PageHeader
        title="Роли и доступы"
        subtitle="Кто какие разделы CRM видит и где работает. Изменения действуют сразу — сотруднику не нужно перезаходить."
      />

      {/* Раздача заявок с сайта — вторая половина решения владельца */}
      <div
        className={`card mb-5 flex items-start gap-3 p-4 ${
          leadTakers.length ? '' : 'accent-amber'
        }`}
      >
        <div
          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            leadTakers.length ? 'bg-brand-50 text-brand-600' : 'bg-amber-50 text-amber-600'
          }`}
        >
          {leadTakers.length ? <Inbox className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
        </div>
        <div className="min-w-0 text-sm">
          {leadTakers.length ? (
            <>
              <div className="font-semibold text-navy-900">
                Заявки с сайта получают: {leadTakers.map((u) => u.fullName).join(', ')}
              </div>
              <div className="mt-0.5 text-navy-600">
                Новые заявки делятся случайно, но поровну: никто не получит вторую, пока у
                остальных нет ни одной. Повторная заявка постоянного клиента уходит его
                менеджеру, если тот в раздаче.
              </div>
            </>
          ) : (
            <>
              <div className="font-semibold text-navy-900">Заявки с сайта сейчас никому не уходят</div>
              <div className="mt-0.5 text-navy-600">
                Включите «Получает заявки с сайта» хотя бы одному сотруднику — иначе заявки
                останутся без менеджера.
              </div>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Сотрудники */}
        <div className="card h-fit overflow-hidden lg:sticky lg:top-24">
          <div className="border-b border-navy-100 px-4 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-navy-500">
            Сотрудники · {users.length}
          </div>
          <ul className="max-h-[70vh] divide-y divide-navy-50 overflow-y-auto">
            {users.map((u) => {
              const active = u.id === selectedId;
              return (
                <li key={u.id}>
                  <button
                    type="button"
                    onClick={() => choose(u.id)}
                    aria-current={active ? 'true' : undefined}
                    className={`press flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-120 ease-out ${
                      active ? 'bg-brand-50' : 'hover:bg-navy-50'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                        u.isActive ? 'bg-navy-500 text-white' : 'bg-navy-100 text-navy-500'
                      }`}
                    >
                      {u.fullName[0] ?? '?'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-sm font-semibold ${
                          u.isActive ? 'text-navy-900' : 'text-navy-500'
                        }`}
                      >
                        {u.fullName}
                      </div>
                      <div className="truncate text-xs text-navy-600">
                        {u.isOwner ? 'Основатель' : ROLE_TITLE[u.role]}
                        {u.position ? ` · ${u.position}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {u.isOwner && <Lock className="h-3.5 w-3.5 text-navy-400" aria-label="Доступ полный" />}
                      {!u.isActive && (
                        <span className="rounded-full bg-navy-100 px-2 py-0.5 text-[10px] font-semibold text-navy-600">
                          Отключён
                        </span>
                      )}
                      {u.isActive && !u.isOwner && takesLeads(u.access) && (
                        <span
                          className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700"
                          title="Получает заявки с сайта"
                        >
                          Заявки
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Доступ выбранного сотрудника */}
        <div ref={editorRef} className="min-w-0 scroll-mt-20">
          {!selected || !draft ? null : selected.isOwner ? (
            <div className="card p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-navy-50 text-navy-600">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-lg font-semibold text-navy-900">{selected.fullName}</div>
                  <div className="text-sm text-navy-600">Основатель · @{selected.login}</div>
                </div>
              </div>
              <p className="mt-4 text-sm text-navy-700">
                У основателя доступ всегда полный: все разделы и все особые права. Его нельзя
                ограничить — иначе можно случайно закрыть CRM самому себе, а открыть обратно
                было бы некому. Заявки с сайта основателю не распределяются.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="truncate text-lg font-semibold text-navy-900">
                      {selected.fullName}
                    </div>
                    <div className="text-sm text-navy-600">
                      @{selected.login}
                      {selected.position ? ` · ${selected.position}` : ''}
                    </div>
                    {!selected.isActive && (
                      <div className="mt-1 text-xs text-amber-700">
                        Сотрудник отключён и войти не может. Доступ сохранится на случай, если
                        его снова включат.
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-navy-600">Роль</span>
                      <select
                        className="input min-w-[180px]"
                        value={draft.role}
                        onChange={(e) => fillFromRole(e.target.value as Role)}
                      >
                        {(data?.roles ?? []).map((r) => (
                          <option key={r.role} value={r.role}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => fillFromRole(draft.role)}
                      title="Поставить разделы так, как положено этой роли"
                    >
                      <RotateCcw className="h-4 w-4" /> Заполнить по роли
                    </button>
                  </div>
                </div>
                {roleNote && (
                  <div className="mt-3 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">
                    {roleNote}
                  </div>
                )}
                {!selected.explicit && !dirty && (
                  <div className="mt-3 rounded-md bg-navy-50 px-3 py-2 text-sm text-navy-700">
                    Сейчас у сотрудника доступ по прежним правилам его роли — ниже показано, что
                    ему открыто. Измените и сохраните, и доступ станет личным.
                  </div>
                )}
              </div>

              {groups.map((g) => (
                <section key={g.title} className="card overflow-hidden">
                  <h2 className="border-b border-navy-100 px-5 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-navy-500">
                    {g.title}
                  </h2>
                  <ul className="divide-y divide-navy-50">
                    {g.items.map((s) => {
                      const level = draft.access.sections[s.key] ?? 'none';
                      const changed = level !== (selected.access.sections[s.key] ?? 'none');
                      return (
                        <li
                          key={s.key}
                          className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm font-semibold text-navy-900">
                              {s.label}
                              {changed && (
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Изменено, не сохранено" />
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-navy-600">{levelHint(s, level)}</div>
                          </div>
                          <LevelSwitch section={s} value={level} onChange={(l) => setLevel(s.key, l)} />
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              <section className="card overflow-hidden">
                <h2 className="border-b border-navy-100 px-5 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-navy-500">
                  Особые права
                </h2>
                <ul className="divide-y divide-navy-50">
                  {(data?.specials ?? []).map((sp) => {
                    const on = draft.access.special[sp.key] === true;
                    const changed = on !== (selected.access.special[sp.key] === true);
                    return (
                      <li key={sp.key} className="flex items-center justify-between gap-4 px-5 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-semibold text-navy-900">
                            {sp.label}
                            {changed && (
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title="Изменено, не сохранено" />
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-navy-600">{sp.hint}</div>
                          {sp.key === 'acceptsLeads' && on && !takesLeads(draft.access) && (
                            <div className="mt-1 text-xs font-medium text-amber-700">
                              Заявки не уходят: «Воронка и заказы» не в положении «Работает» —
                              сотрудник не сможет взять заявку в работу.
                            </div>
                          )}
                        </div>
                        <Toggle checked={on} onChange={(v) => setSpecial(sp.key, v)} label={sp.label} />
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Сохранение — внизу экрана, пока есть что сохранять */}
      {dirty && selected && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-navy-100 bg-white/95 px-4 py-3 shadow-pop backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-navy-700">
              Доступ «{selected.fullName}» изменён и ещё не сохранён
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost" onClick={discard} disabled={saving}>
                Отменить
              </button>
              <button type="button" className="btn-primary" onClick={save} disabled={saving}>
                {saving ? 'Сохраняю…' : 'Сохранить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  Repeat2,
  Save,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import {
  deleteRecord,
  invalidateOrderRelated,
  removeFromCache,
  useFetch,
} from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { canEdit, userSeesWholeBase } from '../types';
import {
  Skeleton,
  PageHeader,
  Badge,
  Modal,
  ErrorState,
  EmptyState,
} from '../components/ui';
import { useToast } from '../components/Toast';
import { useBackgroundSave } from '../lib/save';
import { useDialog } from '../components/Dialog';
import { OrderModal } from '../components/OrderModal';
import { InterestPicker } from '../components/InterestPicker';
import { DatePicker } from '../components/DatePicker';
import { TimePicker } from '../components/TimePicker';
import { NameInput, PhoneInput } from '../components/ContactFields';
import { HistoryPanel } from '../components/HistoryPanel';
import { ReminderModal } from '../components/ReminderModal';
import { CleanerPicker, Tabs } from '../components/common';
import {
  TASK_TYPE_DOT,
  TASK_TYPE_LABEL,
  TASK_STATUS_COLOR,
  TASK_STATUS_LABEL,
  CALL_TYPE_COLOR,
  CALL_TYPE_LABEL,
  CALL_TYPE_ORDER,
  TAG_LABEL,
  TAG_COLOR,
  SOURCE_LABEL,
  SOURCE_ORDER,
  STAGE_LABEL,
  STAGE_COLOR,
  cleaningTypeForKey,
  TYPE_LABEL,
  ACTIVE_TYPES,
  DIRT_LABEL,
  DIRT_ORDER,
  formatPrice,
  isLargeOrder,
  orderDue,
  orderTotal,
  formatDate,
  formatVolume,
  serviceTitle,
} from '../lib/labels';
import { workTotalOf } from '../lib/pricing';
import {
  formatPhone,
  isValidPersonName,
  isValidPhone,
  normalizePhone,
  phoneHref,
} from '../lib/contact';
import { isTempId, nowISO, tempId, withRetry } from '../lib/util';
import type {
  Cleaner,
  CleaningType,
  Client,
  ClientTag,
  DirtLevel,
  LeadSource,
  Manager,
  Order,
  Tariffs,
} from '../types';

const ALL_TAGS: ClientTag[] = ['VIP', 'REGULAR', 'POTENTIAL', 'REFUSED'];

type CardTab = 'orders' | 'history';

export function ClientCard() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  /*
   * Клиента правит тот, у кого «Работает» в клиентах или в воронке (как на
   * сервере: заказ без клиента не завести). Удаляет — только «Клиенты».
   */
  const editable = canEdit(user, 'clients') || canEdit(user, 'funnel');
  const canDelete = canEdit(user, 'clients');
  const toast = useToast();
  const backgroundSave = useBackgroundSave();
  const dialog = useDialog();
  /*
   * Клиент, только что созданный, до ответа сервера живёт под временным
   * номером вида temp_1. Запрос по нему обречён на ошибку, поэтому не
   * отправляем его вовсе, а показываем понятное объяснение ниже.
   */
  const isPending = !!id && isTempId(id);
  const { data, loading, error, notFound, reload, setData } = useFetch<Client>(
    isPending ? null : `/clients/${id}`,
    { deps: [id] },
  );
  const { data: cleaners } = useFetch<Cleaner[]>('/cleaners?activeOnly=true');

  const [editInfo, setEditInfo] = useState(false);
  const [notes, setNotes] = useState<string | null>(null);
  const [tags, setTags] = useState<ClientTag[] | null>(null);
  const [preferences, setPreferences] = useState<string | null>(null);
  // адрес клиента: подставляется в новые заказы, правится здесь же
  const [address, setAddress] = useState<string | null>(null);
  const [openOrder, setOpenOrder] = useState<Order | null>(null);
  const [showAddOrder, setShowAddOrder] = useState(false);
  const [showReminder, setShowReminder] = useState(false);
  const [tab, setTab] = useState<CardTab>('orders');

  if (isPending) {
    return (
      <EmptyState text="Клиент ещё сохраняется. Вернитесь к списку и откройте карточку через секунду." />
    );
  }
  /*
   * Клиента может не быть: по уведомлению об удалённой заявке человек
   * попадал сюда и видел «Проверьте интернет». Повторять запрос за
   * удалённой записью бессмысленно, поэтому и кнопки «Повторить» нет.
   */
  if (error && !data) {
    return (
      <ErrorState
        text={error}
        onRetry={notFound ? undefined : reload}
      />
    );
  }
  /*
   * Заглушка повторяет раскладку карточки: слева столбец боксов, справа
   * широкий блок заказов. Кружок держал экран пустым, и в момент прихода
   * данных вёрстка прыгала с нуля на полную высоту.
   */
  if (loading || !data)
    return (
      <div className="animate-page-in" role="status" aria-label="Загрузка">
        <Skeleton className="mb-5 h-8 w-64 rounded-md" />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4">
            <Skeleton className="h-52 w-full rounded-md" />
            <Skeleton className="h-36 w-full rounded-md" />
            <Skeleton className="h-28 w-full rounded-md" />
          </div>
          <div className="lg:col-span-2">
            <Skeleton className="h-96 w-full rounded-md" />
          </div>
        </div>
      </div>
    );

  const curNotes = notes ?? data.notes ?? '';
  const curTags = tags ?? data.tags;
  const curPreferences = preferences ?? data.preferences ?? '';
  const curAddress = address ?? data.address ?? '';

  /*
   * Быстрая правка карточки: изменение видно сразу, запрос уходит фоном.
   * Так работают поля разговора — их отмечают, не отрываясь от звонка.
   */
  const patchClient = async (patch: Partial<Client>) => {
    setData((c) => (c ? { ...c, ...patch } : c));
    // единое правило фонового сохранения: автоповтор + плашка «Повторить»
    await backgroundSave({
      request: () => api.patch(`/clients/${id}`, patch),
      failMessage: 'Не удалось сохранить',
      onFail: () => reload(),
    });
  };

  // «2026-08-05T09:30» из даты перезвона — для календаря и списка времени
  const callback = data.callbackAt ? new Date(data.callbackAt) : null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const callbackDate = callback
    ? `${callback.getFullYear()}-${pad(callback.getMonth() + 1)}-${pad(callback.getDate())}`
    : '';
  const callbackTime = callback
    ? `${pad(callback.getHours())}:${pad(callback.getMinutes())}`
    : '';

  /** Дата без времени означает начало рабочего дня — иначе перезвон «на полночь» */
  const setCallback = (date: string, time: string) => {
    if (!date) return patchClient({ callbackAt: null });
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = (time || '09:00').split(':').map(Number);
    patchClient({ callbackAt: new Date(y, m - 1, d, hh, mm).toISOString() });
  };

  /*
   * Статус клиента ОДИН. Раньше теги включались независимо, и клиент мог
   * оказаться одновременно VIP, «Постоянным» и «Отказником» — статус
   * переставал что-либо значить. Выбор заменяет прежний, повторный клик
   * снимает статус совсем.
   */
  const toggleTag = (t: ClientTag) => {
    /*
     * Статус сохраняется сразу по нажатию.
     *
     * Раньше он ждал кнопку «Сохранить предпочтения, статус и заметки»,
     * которая стояла через блок ниже: статус выбирали, до кнопки не
     * доходили — и в воронке карточка оставалась без метки. Соседние поля
     * разговора уже так и работают.
     */
    // статус один: нажатие на новый снимает прежний (решение владельца)
    const base = tags ?? data.tags;
    const next: ClientTag[] = base.includes(t) ? [] : [t];
    setTags(null);
    patchClient({ tags: next });
  };

  // оптимистично: правки заказа отражаются в истории сразу
  const patchOrder = (orderId: string, patch: Partial<Order>) => {
    setData((c) =>
      c
        ? {
            ...c,
            orders: (c.orders ?? []).map((o) =>
              o.id === orderId ? { ...o, ...patch } : o,
            ),
          }
        : c,
    );
  };

  // оптимистично: новый заказ появляется в истории сразу
  const createOrder = (payload: {
    cleaningType: CleaningType;
    serviceKey?: string;
    additionalServices?: { key: string; qty: number }[];
    dirtLevel?: DirtLevel;
    area: number;
    seats?: number;
    estimatedPrice: number;
    address?: string;
    customExtras?: { title: string; price: number; checked: boolean }[];
    managerId?: string;
    cleanerIds?: string[];
  }) => {
    if (!data) return;
    const id = tempId();
    const assignedCleaners = (payload.cleanerIds ?? [])
      .map((cid) => (cleaners ?? []).find((c) => c.id === cid))
      .filter((c): c is Cleaner => !!c)
      .map((c) => ({ id: c.id, fullName: c.fullName }));
    const optimistic: Order = {
      id,
      clientId: data.id,
      managerId: payload.managerId,
      stage: 'NEW',
      source: 'CALL',
      cleaningType: payload.cleaningType,
      serviceKey: payload.serviceKey === '' ? null : payload.serviceKey,
      customExtras: payload.customExtras,
      dirtLevel: payload.dirtLevel ?? null,
      area: payload.area,
      seats: payload.seats ?? null,
      estimatedPrice: payload.estimatedPrice,
      address: payload.address ?? data.address ?? undefined,
      finalPrice: null,
      isLarge: isLargeOrder({
        finalPrice: null,
        estimatedPrice: payload.estimatedPrice,
      }),
      createdAt: nowISO(),
      cleaners: assignedCleaners,
    };
    setData((c) =>
      c ? { ...c, orders: [optimistic, ...(c.orders ?? [])] } : c,
    );
    api
      .post('/orders', { clientId: data.id, source: 'CALL', ...payload })
      .then(() => {
        // воронка должна показать новый заказ сразу при переходе, без обновления
        invalidateOrderRelated();
        reload();
      })
      .catch((e) => {
        toast.error(e?.response?.data?.message || 'Не удалось создать заказ');
        setData((c) =>
          c ? { ...c, orders: (c.orders ?? []).filter((o) => o.id !== id) } : c,
        );
      });
  };

  /*
   * Одна кнопка на всё: предпочтения, статус и заметки уходят одним запросом.
   * Раньше кнопок «Сохранить» было две (у предпочтений и у заметок), и
   * человек не понимал, какая из них что сохраняет.
   */
  const saveMeta = async () => {
    const nextNotes = curNotes;
    const nextPrefs = curPreferences.trim() || null;
    const nextAddress = curAddress.trim() || null;
    // оптимистично применяем изменения сразу
    setData((c) =>
      c
        ? {
            ...c,
            notes: nextNotes,
            preferences: nextPrefs,
            address: nextAddress,
          }
        : c,
    );
    setNotes(null);
    setPreferences(null);
    setAddress(null);
    /*
     * Кнопка не ждёт сервер. Изменение уже на экране, запрос уходит фоном:
     * раньше кнопка на секунду превращалась в «Сохранение…», и человек
     * сидел перед ней вместо того, чтобы работать дальше. Не прошло —
     * скажем об этом и вернём карточку к тому, что лежит на сервере.
     */
    toast.success('Сохранено');
    api
      .patch(`/clients/${id}`, {
        notes: nextNotes,
        preferences: nextPrefs,
        address: nextAddress,
      })
      .catch(() => {
        toast.error('Не удалось сохранить — изменения отменены');
        reload();
      });
  };

  // ТЗ 10.2 — постоянные предпочтения клиента (переносятся в форму заказа)
  const savePreferences = async () => {
    const next = curPreferences.trim() || null;
    setData((c) => (c ? { ...c, preferences: next } : c));
    setPreferences(null);
    toast.success('Предпочтения сохранены');
    void backgroundSave({
      request: () => api.patch(`/clients/${id}`, { preferences: next }),
      failMessage: 'Не удалось сохранить — изменения отменены',
      onFail: () => reload(),
    });
  };

  const removeClient = async () => {
    if (!data) return;
    const ordersCount = data.orders?.length ?? 0;
    const ok = await dialog.confirm({
      title: 'Удалить клиента?',
      message:
        `Клиент «${data.fullName}» будет перемещён в корзину` +
        (ordersCount > 0 ? ` вместе со всеми его заказами (${ordersCount})` : '') +
        '. Восстановить его можно в разделе «Корзина» в течение 90 дней.',
      confirmText: 'В корзину',
      danger: true,
    });
    if (!ok) return;
    // к списку уходим сразу, а «перемещён в корзину» скажем только после
    // подтверждения сервера: у клиента могут быть незакрытые заказы, и тогда
    // он останется на месте — врать об удалении в такой момент нельзя
    navigate('/clients');
    await deleteRecord({
      remove: () =>
        removeFromCache<Client[]>('/clients', (prev) =>
          prev.filter((x) => x.id !== data.id),
        ),
      request: () => withRetry(() => api.delete(`/clients/${data.id}`)),
      onDone: () => toast.success('Клиент перемещён в корзину'),
      onFail: (m) => toast.error(m),
      refresh: ['/clients', '/orders'],
    });
  };

  return (
    <div className="animate-page-in">
      {/*
        Верхняя строка: возврат слева, удаление — в правом углу. Удаление
        стояло между рабочими кнопками, и по нему легко было промахнуться.
      */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <button
          onClick={() => navigate(-1)}
          className="press inline-flex items-center gap-1.5 text-sm font-medium text-navy-600 hover:text-navy-800"
        >
          <ArrowLeft className="h-4 w-4" /> Назад
        </button>
        {canDelete && (
        <button
          onClick={removeClient}
          title="Удалить клиента"
          className="press inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50"
        >
          <Trash2 className="h-4 w-4" />
          Удалить
        </button>
        )}
      </div>

      <PageHeader
        back={false}
        title={data.fullName}
        /*
         * Позвонить и напомнить — рядом: обе про один и тот же звонок.
         *
         * Кнопки не распирают ряд. Раньше на них стоял запрет переноса: на
         * узком экране содержимое становилось шире самой кнопки, ряд
         * растягивался и страница уезжала вбок — за правым краем оставалась
         * полоса. Теперь текст укорачивается, а кнопки могут сжиматься.
         */
        action={
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
            <a
              href={`tel:${phoneHref(data.phone)}`}
              className="btn-primary min-w-0 flex-1 basis-[12rem] justify-center text-xs font-medium sm:basis-auto sm:flex-none sm:text-sm"
            >
              <Phone className="h-4 w-4 shrink-0" />
              <span className="truncate">{formatPhone(data.phone)}</span>
            </a>
            {canEdit(user, 'reminders') && (
              <button
                onClick={() => setShowReminder(true)}
                className="btn-ghost min-w-0 flex-1 basis-[12rem] justify-center text-xs font-medium sm:basis-auto sm:flex-none sm:text-sm"
              >
                <PhoneCall className="h-4 w-4 shrink-0" />
                <span className="truncate">Напомнить позвонить</span>
              </button>
            )}
          </div>
        }
      />

      {/* ТЗ 9.4 — метка «повторный клиент» заметна сразу, а не спрятана в таблице */}
      {(data.isRepeat || (data.paidOrdersCount ?? 0) > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {data.isRepeat && (
            <Badge className="bg-teal-100 text-teal-700">
              <Repeat2 className="-ml-0.5 mr-1 inline h-3.5 w-3.5" />
              Повторный клиент
            </Badge>
          )}
          {(data.paidOrdersCount ?? 0) > 0 && (
            <Badge className="bg-emerald-100 text-emerald-700">
              Оплачено заказов: {data.paidOrdersCount}
            </Badge>
          )}
          {data.lastOrderAt && (
            <span className="text-xs text-navy-600">
              Последний заказ: {formatDate(data.lastOrderAt)}
            </span>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Левая колонка — инфо + предпочтения + теги + заметки.
            «Смотрит» — всё видно, но поля и кнопки выключены разом */}
        <fieldset
          disabled={!editable}
          className="m-0 min-w-0 space-y-4 border-0 p-0 disabled:opacity-100"
        >
          <div className="card p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="font-bold text-navy-900">Информация</h3>
              {/* правка ФИО, телефонов, источника и скидки — без ухода в заявку */}
              <button
                onClick={() => setEditInfo(true)}
                title="Изменить данные клиента"
                className="press inline-flex items-center gap-1 rounded-lg border border-navy-200 px-2 py-1 text-xs font-medium text-navy-700 transition hover:bg-navy-50"
              >
                <Pencil className="h-3.5 w-3.5" />
                Изменить
              </button>
            </div>
            <dl className="space-y-2 text-sm">
              <Row label="Телефон" value={formatPhone(data.phone)} />
              {(data.extraPhones ?? []).length > 0 && (
                <Row
                  label="Доп. номера"
                  value={(data.extraPhones ?? [])
                    .map((p) => formatPhone(p))
                    .join(', ')}
                />
              )}
              <Row label="Источник" value={SOURCE_LABEL[data.source]} />
              {data.sourceDetail && (
                <Row label="От кого" value={data.sourceDetail} />
              )}
              <Row label="Менеджер" value={data.manager?.fullName ?? '—'} />
              <Row label="Последний контакт" value={formatDate(data.lastContactAt)} />
              <Row label="Всего заказов" value={String(data.orders?.length ?? 0)} />
            </dl>
          </div>

          {/*
            Встречи и звонки по клиенту. Раньше задача и клиент жили
            порознь: назначенную встречу было видно только в календаре, и в
            карточке человека о ней ничего не говорилось.
          */}
          {(data.tasks ?? []).length > 0 && (
            <div className="card p-5">
              <h3 className="mb-3 font-bold text-navy-900">Задачи по клиенту</h3>
              <div className="space-y-2">
                {(data.tasks ?? []).map((t) => (
                  <div
                    key={t.id}
                    className="flex items-start gap-2.5 rounded-xl border border-navy-100 p-2.5"
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${TASK_TYPE_DOT[t.type]}`}
                      title={TASK_TYPE_LABEL[t.type]}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-navy-900">
                        {t.title}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-navy-600">
                        {TASK_TYPE_LABEL[t.type]}
                        {t.deadline ? ` · ${formatDate(t.deadline)}` : ''}
                        {t.assignee ? ` · ${t.assignee.fullName}` : ''}
                      </span>
                    </span>
                    <Badge className={TASK_STATUS_COLOR[t.status]}>
                      {TASK_STATUS_LABEL[t.status]}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="card p-5">
            <h3 className="font-bold text-navy-900">Адрес</h3>
            <p className="mb-3 mt-0.5 text-xs text-navy-600">
              Подставляется в новые заказы клиента
            </p>
            <input
              className="input"
              value={curAddress}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Район, улица, дом, квартира"
              maxLength={300}
            />
          </div>

          <div className="card p-5">
            <h3 className="font-bold text-navy-900">Предпочтения клиента</h3>
            <p className="mb-3 mt-0.5 text-xs text-navy-600">
              Что важно учитывать при каждой уборке — видно менеджеру при оформлении нового заказа
            </p>
            <textarea
              className="input min-h-[90px] resize-none"
              value={curPreferences}
              onChange={(e) => setPreferences(e.target.value)}
              placeholder="Например: не трогать документы на столе, есть домашние животные"
            />
          </div>

          <div className="card p-5">
            <h3 className="mb-3 font-bold text-navy-900">Статус клиента</h3>
            <div className="flex flex-wrap gap-2">
              {ALL_TAGS.map((t) => (
                <button
                  key={t}
                  onClick={() => toggleTag(t)}
                  className={`press rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    curTags.includes(t)
                      ? TAG_COLOR[t] + ' ring-2 ring-navy-200'
                      : 'border border-navy-200 bg-white text-navy-600'
                  }`}
                >
                  {TAG_LABEL[t]}
                </button>
              ))}
            </div>

          </div>

          {/*
            Холодные звонки.
            Эти три поля меняются прямо во время разговора, поэтому они
            сохраняются сразу, без отдельной кнопки: менеджер отметил тип
            разговора и положил трубку.
          */}
          <div className="card p-5">
            <h3 className="mb-3 font-bold text-navy-900">Звонки</h3>

            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-navy-600">
              Тип звонка
            </h4>
            <div className="flex flex-wrap gap-2">
              {CALL_TYPE_ORDER.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() =>
                    patchClient({ callType: data.callType === t ? null : t })
                  }
                  className={`press rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    data.callType === t
                      ? `${CALL_TYPE_COLOR[t]} ring-2 ring-navy-200`
                      : 'border-navy-200 bg-white text-navy-600 hover:bg-navy-50'
                  }`}
                >
                  {CALL_TYPE_LABEL[t]}
                </button>
              ))}
            </div>

            <h4 className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-navy-600">
              Степень заинтересованности
            </h4>
            <InterestPicker
              value={data.interestLevel ?? null}
              onChange={(v) => patchClient({ interestLevel: v })}
            />

            <h4 className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-navy-600">
              Повторный звонок
            </h4>
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <DatePicker
                  clearable
                  value={callbackDate}
                  onChange={(v) => setCallback(v, callbackTime)}
                  placeholder="дд.мм.гггг"
                />
              </div>
              <TimePicker
                className="w-[7.5rem] shrink-0"
                value={callbackTime}
                onChange={(v) => setCallback(callbackDate, v)}
                ariaLabel="Время перезвона"
              />
            </div>
            <p className="mt-1.5 text-xs text-navy-600">
              В календаре на этот день и час появится оранжевая отметка
              «позвонить».
            </p>
          </div>

          <div className="card p-5">
            <h3 className="mb-3 font-bold text-navy-900">Заметки менеджера</h3>
            <textarea
              className="input min-h-[100px] resize-none"
              value={curNotes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Комментарии о клиенте…"
            />
            <button onClick={saveMeta} className="btn-primary mt-3 w-full">
              <Save className="h-4 w-4" />
              Сохранить предпочтения и заметки
            </button>
          </div>
        </fieldset>

        {/* Правая колонка — заказы и история изменений */}
        <div className="lg:col-span-2">
          <div className="card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <Tabs
                items={[
                  { value: 'orders', label: 'История заказов' },
                  { value: 'history', label: 'История изменений' },
                ]}
                value={tab}
                onChange={setTab}
              />
              {tab === 'orders' && canEdit(user, 'funnel') && (
                <button onClick={() => setShowAddOrder(true)} className="btn-ghost">
                  <Plus className="h-4 w-4" />
                  Новый заказ
                </button>
              )}
            </div>

            {tab === 'orders' ? (
              <div className="space-y-3">
                {(data.orders ?? []).map((o) => (
                  <button
                    key={o.id}
                    // временный (оптимистичный) заказ ещё не создан на сервере — не открываем
                    disabled={o.id.startsWith('temp_')}
                    onClick={() => {
                      if (!o.id.startsWith('temp_')) setOpenOrder(o);
                    }}
                    /*
                     * Строка заказа — пункт списка внутри карточки, поэтому
                     * без тени: тень означает высоту, а поднят здесь сам
                     * бокс. Нажатие подтверждает .press.
                     */
                    className="press flex w-full items-center justify-between rounded-xl border border-navy-100 p-4 text-left transition-[background-color,transform] duration-120 ease-out hover:bg-navy-50 disabled:cursor-wait disabled:opacity-60"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-navy-900">
                          {serviceTitle(o)}
                        </span>
                        {/* этап в одну строку: «В работе» разрывалось пополам */}
                        <Badge
                          className={`${STAGE_COLOR[o.stage]} whitespace-nowrap`}
                        >
                          {STAGE_LABEL[o.stage]}
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs text-navy-600">
                        {formatVolume(o)}
                        {o.dirtLevel && ` · ${DIRT_LABEL[o.dirtLevel]}`} ·{' '}
                        {formatDate(o.createdAt)}
                        {o.rejectionReason && ` · Отказ: ${o.rejectionReason}`}
                      </div>
                    </div>
                    <div className="text-right">
                      {/*
                        История покупок клиента: сумма заказа целиком —
                        столько он у нас купил. Остаток долга (если платил
                        частями) идёт отдельной строкой.
                      */}
                      <div className="font-bold text-navy-800">
                        {formatPrice(orderTotal(o))}
                      </div>
                      {(o.paidAmount ?? 0) > 0 && orderDue(o) > 0 && (
                        <div className="text-xs font-semibold text-red-700">
                          долг {orderDue(o).toLocaleString('ru-RU')}
                        </div>
                      )}
                      {o.cleaners && o.cleaners.length > 0 && (
                        <div className="text-xs text-navy-600">
                          👥 {o.cleaners.map((c) => c.fullName).join(', ')}
                        </div>
                      )}
                    </div>
                  </button>
                ))}
                {(!data.orders || data.orders.length === 0) && (
                  <div className="py-8 text-center text-sm text-navy-600">
                    Заказов пока нет — здесь появится вся история покупок клиента
                  </div>
                )}
              </div>
            ) : (
              <HistoryPanel entity="CLIENT" entityId={data.id} />
            )}
          </div>
        </div>
      </div>

      <OrderModal
        orderId={openOrder?.id ?? null}
        initial={openOrder ?? undefined}
        onClose={() => setOpenOrder(null)}
        onUpdated={reload}
        onOptimistic={patchOrder}
        onDeleted={(oid) =>
          setData((c) =>
            c ? { ...c, orders: (c.orders ?? []).filter((o) => o.id !== oid) } : c,
          )
        }
      />
      {showAddOrder && (
        <AddOrderModal
          // ответственного за заказ назначает любой сотрудник: база общая
          isDirector={userSeesWholeBase(user)}
          cleaners={cleaners ?? []}
          defaultAddress={data?.address ?? null}
          pastAddresses={(data?.orders ?? [])
            .map((o) => (o.address ?? '').trim())
            .filter(Boolean)}
          onClose={() => setShowAddOrder(false)}
          onCreate={createOrder}
        />
      )}
      {/*
        Правка данных клиента. Кнопка «Изменить» состояние взводила, а самого
        окна в разметке не было — нажатие ничем не отвечало.
      */}
      {editInfo && (
        <EditClientModal
          client={data}
          onClose={() => setEditInfo(false)}
          onSaved={(patch) => {
            setData((c) => (c ? { ...c, ...patch } : c));
            setEditInfo(false);
            reload();
          }}
        />
      )}

      <ReminderModal
        open={showReminder}
        onClose={() => setShowReminder(false)}
        clientId={data.id}
        clientName={data.fullName}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-navy-600">{label}</dt>
      <dd className="font-medium text-navy-800">{value}</dd>
    </div>
  );
}

function AddOrderModal({
  isDirector,
  cleaners,
  defaultAddress,
  pastAddresses,
  onClose,
  onCreate,
}: {
  isDirector: boolean;
  cleaners: Cleaner[];
  /** основной адрес клиента — подставляется в новый заказ */
  defaultAddress?: string | null;
  /** адреса прошлых заказов: у клиента бывает 2–3 дома (решение владельца) */
  pastAddresses?: string[];
  onClose: () => void;
  onCreate: (payload: {
    cleaningType: CleaningType;
    serviceKey?: string;
    additionalServices?: { key: string; qty: number }[];
    dirtLevel?: DirtLevel;
    area: number;
    seats?: number;
    estimatedPrice: number;
    address?: string;
    /** Свои доп. услуги строками — в счёт идут отмеченные */
    customExtras?: { title: string; price: number; checked: boolean }[];
    /** ТЗ 5 — цена за единицу и итог */
    pricePerSqm?: number;
    finalPrice?: number;
    managerId?: string;
    cleanerIds?: string[];
  }) => void;
}) {
  const [serviceKey, setServiceKey] = useState('GENERAL');
  const [orderAddress, setOrderAddress] = useState(defaultAddress ?? '');
  const [dirtLevel, setDirtLevel] = useState<DirtLevel>('LIGHT');
  const [area, setArea] = useState('');
  const [seats, setSeats] = useState('');
  const [estimatedPrice, setEstimatedPrice] = useState('');
  // ТЗ 5: цена за единицу и автоматический расчёт суммы
  const [pricePerUnit, setPricePerUnit] = useState('');
  const [manualPrice, setManualPrice] = useState(false);
  const [managerId, setManagerId] = useState('');
  const [cleanerIds, setCleanerIds] = useState<string[]>([]);
  // ещё услуги в заявке (ТЗ 1.3)
  const [moreServices, setMoreServices] = useState<
    { key: string; qty: string }[]
  >([]);
  /*
   * «Только доп. услуги» (просьба владельца): заказ без уборки по площади —
   * окна, химчистка, матрас. В этой форме такого режима не было вовсе, как и
   * самих доп. услуг: их дописывали потом, открывая созданный заказ заново.
   */
  const [extrasOnly, setExtrasOnly] = useState(false);
  const [extraRows, setExtraRows] = useState<
    { key: string; title: string; price: string; qty: string; checked: boolean }[]
  >([]);
  const addExtraRow = () =>
    setExtraRows((prev) => [
      ...prev,
      { key: `e${Date.now()}${prev.length}`, title: '', price: '', qty: '1', checked: true },
    ]);
  const { data: managers } = useFetch<Manager[]>(
    isDirector ? '/users/managers' : null,
  );
  const { data: tariffs } = useFetch<Tariffs>('/tariffs');
  // список услуг — из справочника: своя услуга директора тоже должна быть здесь
  const serviceOptions = (tariffs?.tariffs ?? []).filter(
    (t) => t.isActive !== false,
  );
  const tariff = serviceOptions.find((t) => t.key === serviceKey);
  const isFurniture = tariff
    ? tariff.unit !== 'м²'
    : serviceKey === 'FURNITURE';
  const hasLevels = tariff ? tariff.hasLevels : serviceKey !== 'FURNITURE';

  /*
   * Цена за единицу — из услуги. Степень загрязнения на неё НЕ влияет
   * (решение владельца): её ставят, чтобы бригада понимала объект.
   * Раньше цена шла за степенью и затирала вписанное вручную число.
   */
  const suggestedUnitPrice = !tariff ? 0 : tariff.priceMedium || tariff.pricePerSqm;

  useEffect(() => {
    if (!manualPrice) setPricePerUnit(String(suggestedUnitPrice || ''));
  }, [suggestedUnitPrice, manualPrice]);

  // без основной услуги объёма нет вовсе — работы в сумму не идут
  const units = extrasOnly
    ? 0
    : Math.round(Number(isFurniture ? seats : area)) || 0;
  const unitPrice = Math.round(Number(pricePerUnit)) || 0;
  const moreRows = (extrasOnly ? [] : moreServices).map((r) => {
    const t = serviceOptions.find((x) => x.key === r.key);
    const qty = Math.max(0, Math.round(Number(r.qty) || 0));
    const price = !t ? 0 : t.priceMedium || t.pricePerSqm;
    return {
      ...r,
      title: t?.title ?? r.key,
      unit: t?.unit ?? 'м²',
      pricePerUnit: price || 0,
      qtyN: qty,
      total: qty * (price || 0),
    };
  });
  const moreSum = moreRows.reduce((sum, r) => sum + r.total, 0);
  // объект меньше порога — минимальная цена услуги, как на сервере
  const mainWork = workTotalOf(units, unitPrice, tariff);
  // доп. услуга: цена × количество; в счёт идут только отмеченные
  const extraTotal = (r: { price: string; qty: string }) =>
    Math.max(0, Math.round(Number(r.price) || 0)) *
    Math.max(0, Math.round(Number(r.qty) || 0));
  const extrasSum = extraRows.reduce(
    (sum, r) => sum + (r.checked ? extraTotal(r) : 0),
    0,
  );
  const computed = mainWork.total + moreSum + extrasSum;

  useEffect(() => {
    if (!manualPrice) setEstimatedPrice(computed ? String(computed) : '');
  }, [computed, manualPrice]);

  const submit = () => {
    const toInt = (s: string) => Math.round(Number(s)) || 0; // бэкенд принимает только целые
    onCreate({
      cleaningType: cleaningTypeForKey(extrasOnly ? 'GENERAL' : serviceKey),
      // пустая строка = «без основной услуги»: сервер не считает работы по площади
      serviceKey: extrasOnly ? '' : serviceKey,
      customExtras: extraRows
        .filter((r) => r.title.trim() && extraTotal(r) > 0)
        .map((r) => {
          const qty = Math.max(0, Math.round(Number(r.qty) || 0));
          return {
            title: qty > 1 ? `${r.title.trim()} × ${qty}` : r.title.trim(),
            price: extraTotal(r),
            checked: r.checked,
          };
        }),
      additionalServices: moreRows
        .filter((r) => r.qtyN > 0)
        .map((r) => ({ key: r.key, qty: r.qtyN })),
      dirtLevel: !extrasOnly && hasLevels ? dirtLevel : undefined,
      area: extrasOnly || isFurniture ? 0 : toInt(area),
      seats: !extrasOnly && isFurniture ? toInt(seats) : undefined,
      estimatedPrice: toInt(estimatedPrice),
      pricePerSqm: extrasOnly ? undefined : unitPrice || undefined,
      /*
       * Итог НЕ отправляем: его считает сервер — только он знает про
       * постоянную скидку клиента. Своя цифра из формы съедала скидку и
       * помечала заказ «задан вручную», после чего он переставал
       * пересчитываться вовсе.
       */
      managerId: managerId || undefined,
      cleanerIds: cleanerIds.length > 0 ? cleanerIds : undefined,
      address: orderAddress.trim() || undefined,
    });
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Новый заказ" wide>
      <div className="space-y-3">
        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-navy-100 bg-navy-50/50 px-3 py-2.5">
          <input
            type="checkbox"
            checked={extrasOnly}
            onChange={(e) => {
              setExtrasOnly(e.target.checked);
              // без доп. услуг такой заказ пуст — сразу даём строку для первой
              if (e.target.checked && extraRows.length === 0) addExtraRow();
            }}
            className="h-4 w-4 accent-navy-500"
            aria-label="Только доп. услуги"
          />
          <span className="text-sm font-medium text-navy-800">
            Только доп. услуги
          </span>
        </label>
        {extrasOnly && (
          <p className="text-xs text-navy-600">
            Уборки по площади нет — сумма сложится из доп. услуг ниже
          </p>
        )}
        {!extrasOnly && (
        <div>
          <label className="label">Услуга</label>
          <select
            className="input"
            value={serviceKey}
            onChange={(e) => setServiceKey(e.target.value)}
          >
            {serviceOptions.length > 0
              ? serviceOptions.map((t) => (
                  <option key={t.key} value={t.key}>{t.title}</option>
                ))
              : ACTIVE_TYPES.map((t) => (
                  <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                ))}
          </select>

          {/* Ещё услуги в этой же заявке (ТЗ 1.3) */}
          {moreRows.map((r, i) => (
            <div key={i} className="mt-2 rounded-lg border border-navy-100 p-2">
              <select
                className="input input-sm w-full"
                value={r.key}
                onChange={(e) =>
                  setMoreServices((prev) =>
                    prev.map((x, j) =>
                      j === i ? { ...x, key: e.target.value } : x,
                    ),
                  )
                }
              >
                {serviceOptions.map((t) => (
                  <option key={t.key} value={t.key}>{t.title}</option>
                ))}
              </select>
              <div className="mt-1.5 flex items-center gap-2">
              <input
                type="number"
                min={1}
                className="input input-sm w-20"
                value={r.qty}
                onChange={(e) =>
                  setMoreServices((prev) =>
                    prev.map((x, j) =>
                      j === i ? { ...x, qty: e.target.value } : x,
                    ),
                  )
                }
                aria-label="Объём"
              />
              <span className="shrink-0 whitespace-nowrap text-xs font-medium text-navy-700">
                {r.unit} × {r.pricePerUnit.toLocaleString('ru-RU')}
              </span>
              <span className="ml-auto shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-navy-800">
                {r.total > 0 ? formatPrice(r.total) : '—'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setMoreServices((prev) => prev.filter((_, j) => j !== i))
                }
                className="press shrink-0 rounded-lg p-1 text-navy-600 hover:text-red-600"
                aria-label="Убрать услугу"
              >
                ×
              </button>
              </div>
            </div>
          ))}
          {/* Крупная кнопка по центру вместо теряющейся ссылки */}
          <button
            type="button"
            title="Добавить ещё одну услугу в эту заявку"
            onClick={() =>
              setMoreServices((prev) => [
                ...prev,
                {
                  key:
                    serviceOptions.find((t) => t.key !== serviceKey)?.key ??
                    serviceKey,
                  qty: '1',
                },
              ])
            }
            className="press mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-navy-300 py-2 text-sm font-semibold text-brand-600 transition hover:border-brand-500 hover:bg-navy-50"
          >
            <span className="text-lg leading-none">+</span>
            ещё услуга
          </button>
        </div>
        )}
        {!extrasOnly && hasLevels && (
          <div>
            <label className="label">Степень загрязнения</label>
            <div className="flex flex-wrap gap-2">
              {DIRT_ORDER.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDirtLevel(d)}
                  className={`press rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    dirtLevel === d
                      ? 'bg-brand-500 text-white ring-1 ring-brand-300'
                      : 'border border-navy-200 bg-white text-navy-600 hover:bg-navy-50'
                  }`}
                >
                  {DIRT_LABEL[d]}
                </button>
              ))}
            </div>
          </div>
        )}
        {!extrasOnly && (
        <div className="grid grid-cols-2 gap-3">
          {isFurniture ? (
            <div>
              <label className="label">Посадочных мест</label>
              <input type="number" className="input" value={seats} onChange={(e) => setSeats(e.target.value)} />
            </div>
          ) : (
            <div>
              <label className="label">Площадь, м²</label>
              <input type="number" className="input" value={area} onChange={(e) => setArea(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label">Цена за {isFurniture ? 'место' : 'м²'}</label>
            <input
              type="number"
              className="input"
              value={pricePerUnit}
              onChange={(e) => {
                setPricePerUnit(e.target.value);
                setManualPrice(false);
              }}
            />
          </div>
        </div>
        )}

        {/* Доп. услуги строками — тот же блок, что в форме нового клиента */}
        <div className="rounded-xl border border-navy-100 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-navy-800">Доп. услуги</span>
            <div className="flex items-center gap-2">
              <span className="text-xs text-navy-600">
                {extrasSum > 0 ? formatPrice(extrasSum) : 'не добавлены'}
              </span>
              <button
                type="button"
                onClick={addExtraRow}
                className="press rounded-lg border border-navy-200 bg-white p-1.5 text-navy-600 hover:bg-navy-50"
                aria-label="Добавить доп. услугу"
                title="Добавить доп. услугу"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            {extraRows.map((r, i) => (
              <div
                key={r.key}
                className={`space-y-1.5 rounded-lg border px-2.5 py-2 ${
                  r.checked ? 'border-brand-400 bg-brand-50/60' : 'border-navy-100'
                }`}
              >
                <input
                  className="input input-sm w-full"
                  value={r.title}
                  placeholder="Название услуги"
                  maxLength={120}
                  onChange={(ev) =>
                    setExtraRows((prev) =>
                      prev.map((x, j) => (j === i ? { ...x, title: ev.target.value } : x)),
                    )
                  }
                  aria-label="Название доп. услуги"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    className="input input-sm w-full min-w-0"
                    value={r.price}
                    placeholder="Цена"
                    onChange={(ev) =>
                      setExtraRows((prev) =>
                        prev.map((x, j) => (j === i ? { ...x, price: ev.target.value } : x)),
                      )
                    }
                    aria-label="Цена доп. услуги"
                  />
                  <input
                    type="number"
                    min={0}
                    className="input input-sm w-full min-w-0"
                    value={r.qty}
                    placeholder="Кол-во"
                    onChange={(ev) =>
                      setExtraRows((prev) =>
                        prev.map((x, j) => (j === i ? { ...x, qty: ev.target.value } : x)),
                      )
                    }
                    aria-label="Количество"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-semibold tabular-nums text-navy-700">
                    {extraTotal(r) > 0 ? `= ${formatPrice(extraTotal(r))}` : '—'}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs text-navy-600">
                      <input
                        type="checkbox"
                        checked={r.checked}
                        onChange={(ev) =>
                          setExtraRows((prev) =>
                            prev.map((x, j) =>
                              j === i ? { ...x, checked: ev.target.checked } : x,
                            ),
                          )
                        }
                        className="h-4 w-4 shrink-0 accent-brand-600"
                        aria-label="Включить в сумму заказа"
                      />
                      В счёт
                    </label>
                    <button
                      type="button"
                      className="shrink-0 rounded-lg p-1.5 text-navy-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Удалить услугу"
                      onClick={() => setExtraRows((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className="label">Общая сумма</label>
          <input
            type="number"
            className="input"
            value={estimatedPrice}
            onChange={(e) => {
              setEstimatedPrice(e.target.value);
              setManualPrice(true);
            }}
          />
          <div className="mt-1 flex items-center gap-2 text-xs text-navy-600">
            {manualPrice ? (
              <>
                <span>Сумма задана вручную</span>
                <button
                  type="button"
                  className="text-brand-600 underline"
                  onClick={() => setManualPrice(false)}
                >
                  вернуть расчёт
                </button>
              </>
            ) : (
              <span>
                {units > 0 && unitPrice > 0 ? (
                  /* расчёт по строкам: видно, из чего сложился итог */
                  <span className="block">
                    <span className="block">
                      {mainWork.minimumApplied
                        ? // объект меньше порога — подпись честно называет минимум
                          `Площадь: ${units} м² — меньше ${tariff?.minArea} м², минимальная цена ${mainWork.total} сомони`
                        : `${isFurniture ? 'Мест' : 'Площадь'}: ${units} × ${unitPrice} = ${mainWork.total} сомони`}
                    </span>
                    {moreRows
                      .filter((r) => r.qtyN > 0)
                      .map((r, i) => (
                        <span key={i} className="block">
                          {r.title}: {r.qtyN} × {r.pricePerUnit} = {r.total} сомони
                        </span>
                      ))}
                    {moreSum > 0 && (
                      <span className="block font-semibold text-navy-800">
                        Итого: {mainWork.total} + {moreSum} = {computed} сомони
                      </span>
                    )}
                  </span>
                ) : extrasOnly ? (
                  'Добавьте доп. услуги — из них и сложится сумма'
                ) : (
                  'Укажите объём и цену — сумма посчитается сама'
                )}
              </span>
            )}
          </div>
        </div>
        <div>
          <label className="label">Адрес уборки</label>
            <input
              className="input"
              list="адреса-клиента"
              value={orderAddress}
              onChange={(e) => setOrderAddress(e.target.value)}
              placeholder="куда выезжает бригада"
              data-testid="заказ-адрес"
            />
            <datalist id="адреса-клиента">
              {[...new Set([defaultAddress ?? '', ...(pastAddresses ?? [])])]
                .filter(Boolean)
                .map((a) => (
                  <option key={a} value={a} />
                ))}
            </datalist>
          <div className="mt-1 text-xs text-navy-600">
            Подставлен адрес из карточки; для другого дома выберите из списка
            или впишите новый
          </div>
        </div>
        {isDirector && (
          <div>
            <label className="label">Менеджер</label>
            <select className="input" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
              <option value="">— не назначен —</option>
              {(managers ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.fullName}</option>
              ))}
            </select>
          </div>
        )}

        {/* Бригаду можно назначить сразу при оформлении — не нужно повторно
            открывать заказ, чтобы добавить исполнителей (баг 3.1) */}
        <div>
          <label className="label">Команда (по желанию)</label>
          {cleaners.length === 0 ? (
            <p className="text-xs text-navy-600">Нет активных клинеров — назначьте позже, в карточке заказа</p>
          ) : (
            <CleanerPicker value={cleanerIds} onChange={setCleanerIds} />
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="btn-ghost">Отмена</button>
          <button onClick={submit} className="btn-primary">
            Создать заказ
          </button>
        </div>
      </div>
    </Modal>
  );
}


/**
 * Правка данных клиента: ФИО, телефоны, источник, «От кого» и постоянная
 * скидка. Статус, теги, предпочтения и заметки правятся прямо в карточке —
 * сюда вынесено только то, что раньше было доступно лишь через заявку.
 */
function EditClientModal({
  client,
  onClose,
  onSaved,
}: {
  client: Client;
  onClose: () => void;
  onSaved: (patch: Partial<Client>) => void;
}) {
  const toast = useToast();
  const backgroundSave = useBackgroundSave();
  const [fullName, setFullName] = useState(client.fullName);
  const [phone, setPhone] = useState(client.phone);
  const [extraPhones, setExtraPhones] = useState<string[]>(
    client.extraPhones ?? [],
  );
  const [source, setSource] = useState<LeadSource>(client.source);
  const [sourceDetail, setSourceDetail] = useState(client.sourceDetail ?? '');
  const [discount, setDiscount] = useState(String(client.discount ?? 0));

  const canSave = isValidPersonName(fullName) && isValidPhone(phone);

  const submit = () => {
    if (!canSave) return;
    const patch = {
      fullName: fullName.trim(),
      phone: normalizePhone(phone) ?? phone,
      extraPhones: extraPhones
        .map((p) => normalizePhone(p))
        .filter((p): p is string => !!p),
      source,
      sourceDetail: sourceDetail.trim() || null,
      discount: Math.max(0, Math.round(Number(discount) || 0)),
    };
    /*
     * Карточка обновляется сразу и окно закрывается — запрос идёт фоном.
     * При отказе сервера карточка перезагрузится с прежними данными, а
     * сообщение объяснит причину.
     */
    onSaved(patch as Partial<Client>);
    onClose();
    toast.success('Данные клиента обновлены');
    void backgroundSave({
      request: () => api.patch(`/clients/${client.id}`, patch),
      failMessage: 'Не удалось сохранить',
    });
  };

  return (
    <Modal open onClose={onClose} title="Данные клиента">
      <div className="space-y-3">
        {/*
          Подпись рисует сам компонент поля — своей быть не должно.
          Раньше над «ФИО *» стояло ещё одно «ФИО», а над «Телефон *» —
          «Телефон»: заголовок дублировался в каждой форме с контактами.
        */}
        <div>
          <NameInput value={fullName} onChange={setFullName} autoFocus />
        </div>

        <div>
          <PhoneInput value={phone} onChange={setPhone} required />
          {extraPhones.map((p, i) => (
            <div key={i} className="mt-2 flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <PhoneInput
                  value={p}
                  onChange={(v: string) =>
                    setExtraPhones((prev) =>
                      prev.map((x, j) => (j === i ? v : x)),
                    )
                  }
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setExtraPhones((prev) => prev.filter((_, j) => j !== i))
                }
                className="press mt-2 shrink-0 rounded-lg p-1.5 text-navy-600 hover:bg-red-50 hover:text-red-600"
                aria-label="Убрать номер"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setExtraPhones((prev) => [...prev, ''])}
            className="mt-1.5 text-sm font-medium text-brand-600 hover:underline"
          >
            + ещё номер телефона
          </button>
        </div>

        <div>
          <label className="label">Источник</label>
          <select
            className="input"
            value={source}
            onChange={(e) => setSource(e.target.value as LeadSource)}
          >
            {SOURCE_ORDER.map((x) => (
              <option key={x} value={x}>
                {SOURCE_LABEL[x]}
              </option>
            ))}
          </select>
          <input
            className="input mt-2"
            value={sourceDetail}
            maxLength={120}
            placeholder="От кого — например: От Анисы"
            onChange={(e) => setSourceDetail(e.target.value)}
          />
        </div>

        <div>
          <label className="label">Постоянная скидка, сомони</label>
          <input
            type="number"
            min={0}
            className="input"
            value={discount}
            placeholder="0 — без скидки"
            onChange={(e) => setDiscount(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 pt-2">
          <button onClick={onClose} className="btn-ghost justify-center">
            Отмена
          </button>
          <button
            onClick={submit}
            disabled={!canSave}
            className="btn-primary justify-center disabled:opacity-50"
            title={canSave ? undefined : 'Заполните ФИО и телефон правильно'}
          >
            Сохранить
          </button>
        </div>
      </div>
    </Modal>
  );
}

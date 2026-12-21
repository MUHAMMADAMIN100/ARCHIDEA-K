import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Send,
  CheckCircle2,
  XCircle,
  Trash2,
  Star,
  X,
  Pencil,
} from 'lucide-react';
import { api } from '../api/client';
import { useFetch, invalidate, deleteRecord, removeFrom } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { useToast } from '../components/Toast';
import { useBackgroundSave } from '../lib/save';
import { useDialog } from '../components/Dialog';
import { PageHeader, Modal, Badge, EmptyState, Skeleton, ErrorState } from '../components/ui';
import { ScrollArea } from '../components/ScrollArea';
import { DrillValue, DetailModal, DetailStats, DetailTable } from '../components/Drilldown';
import {
  DataTable,
  type Column,
  FilterReset,
  PeriodFilter,
  type Period,
  Tabs,
  SearchInput,
  MoneyInput,
  UserPicker,
} from '../components/common';
import {
  PROPOSAL_STATUS_LABEL,
  PROPOSAL_STATUS_COLOR,
  STAGE_LABEL,
  formatPrice,
  formatVolume,
} from '../lib/labels';
import { formatPhone } from '../lib/contact';
import { formatDateTz, formatDateTimeTz, rangeOf } from '../lib/date';
import { canEdit, userSeesWholeBase } from '../types';
import type {
  Client,
  Order,
  Proposal,
  ProposalStatus,
  ProposalTemplate,
} from '../types';

const STATUSES: ProposalStatus[] = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'];

/** Подстановки, доступные в теле шаблона КП (ТЗ 9.1) — сверено с template-render.ts бэкенда */
/**
 * Что можно подставить в шаблон.
 *
 * Названия русские и совпадают с сервером (template-render.ts): человеку,
 * который открыл шаблон впервые, «(Имя клиента)» понятно без объяснений,
 * а «(client)» — нет. Старые английские названия сервер тоже понимает,
 * поэтому шаблоны, где их не переводили, продолжают работать.
 *
 * `sample` — значение для образца готового КП: по нему сразу видно, что
 * подстановка это МЕСТО ДЛЯ ДАННЫХ, а не ошибка в тексте.
 */
const PLACEHOLDER_HINTS: { key: string; hint: string; sample: string }[] = [
  { key: 'Имя клиента', hint: 'как зовут клиента', sample: 'Курбонали' },
  { key: 'Телефон', hint: 'его номер', sample: '+992 10 222 20 02' },
  { key: 'Адрес объекта', hint: 'куда едет бригада', sample: 'Рудаки 21, кв. 5' },
  { key: 'Площадь', hint: 'сколько убирать', sample: '120 м²' },
  { key: 'Цена за единицу', hint: 'цена за м² или за место', sample: '32' },
  { key: 'Итоговая сумма', hint: 'сколько всего платит клиент', sample: '3 840' },
  { key: 'Скидка', hint: 'сколько скинули', sample: '200' },
  { key: 'Менеджер', hint: 'кто составил предложение', sample: 'Аниса Мукими' },
  { key: 'Дата составления', hint: 'когда составлено', sample: '12.08.2026' },
  { key: 'Срок действия', hint: 'до какого числа в силе', sample: '19.08.2026' },
  {
    key: 'Список работ и цен',
    hint: 'смета целиком',
    sample: '• Генеральная уборка 120 м² × 32 сомони = 3 840 сомони',
  },
  {
    key: 'Что входит',
    hint: 'что делает бригада',
    sample: '• Мытьё полов и плинтусов\n• Протирка мебели снаружи',
  },
  {
    key: 'Что не входит',
    hint: 'за что берём отдельно',
    sample: '• Вынос строительного мусора',
  },
];

/** Русское название и привычные слова → одно и то же значение образца */
const SAMPLE_BY_NAME: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  const put = (name: string, value: string) => {
    map[name.trim().toLowerCase().replace(/\s+/g, ' ')] = value;
  };
  for (const p of PLACEHOLDER_HINTS) put(p.key, p.sample);
  // старые английские названия — их сервер тоже понимает
  const old: [string, string][] = [
    ['client', 'Имя клиента'],
    ['phone', 'Телефон'],
    ['address', 'Адрес объекта'],
    ['area', 'Площадь'],
    ['pricePerSqm', 'Цена за единицу'],
    ['total', 'Итоговая сумма'],
    ['discount', 'Скидка'],
    ['manager', 'Менеджер'],
    ['date', 'Дата составления'],
    ['validUntil', 'Срок действия'],
    ['items', 'Список работ и цен'],
    ['included', 'Что входит'],
    ['excluded', 'Что не входит'],
  ];
  for (const [eng, ru] of old) {
    const hit = PLACEHOLDER_HINTS.find((p) => p.key === ru);
    if (hit) put(eng, hit.sample);
  }
  // как ещё называют то же самое
  const aliases: [string, string][] = [
    ['клиент', 'Имя клиента'],
    ['адрес', 'Адрес объекта'],
    ['объект', 'Адрес объекта'],
    ['объём', 'Площадь'],
    ['сумма', 'Итоговая сумма'],
    ['итого', 'Итоговая сумма'],
    ['дата', 'Дата составления'],
    ['смета', 'Список работ и цен'],
  ];
  for (const [word, ru] of aliases) {
    const hit = PLACEHOLDER_HINTS.find((p) => p.key === ru);
    if (hit) put(word, hit.sample);
  }
  return map;
})();

/**
 * Образец: подставляем в шаблон примерные данные.
 *
 * Незнакомое название помечаем прямо в образце. На сервере такая подстановка
 * даёт пустое место — то есть кусок текста молча пропал бы из предложения
 * клиенту. Здесь опечатку видно до отправки.
 */
function renderSample(text: string): string {
  const sub = (match: string, token: string): string => {
    const value = SAMPLE_BY_NAME[token.trim().toLowerCase().replace(/\s+/g, ' ')];
    /*
     * Незнакомое в скобках оставляем как есть — ровно так поступит и сервер.
     * Круглые скобки нужны в обычной речи: «уборка (по договорённости)»
     * должна дойти до клиента целиком, а не исчезнуть из письма.
     */
    return value ?? match;
  };
  return text
    .replace(/\{\{\s*([^{}\n]{1,60}?)\s*\}\}/g, sub)
    .replace(/\(\s*([^()\n]{1,60}?)\s*\)/g, sub);
}


interface ProposalItemPayload {
  title: string;
  volume?: number;
  unitPrice?: number;
  amount?: number;
}
interface ProposalOverridesPayload {
  items?: ProposalItemPayload[];
  discount?: number;
  total?: number;
  address?: string;
  area?: number;
  pricePerSqm?: number;
}
interface CreateProposalPayload {
  clientId: string;
  orderId?: string;
  templateId?: string;
  overrides?: ProposalOverridesPayload;
}
interface TemplatePayload {
  name: string;
  intro?: string;
  body: string;
  conditions?: string;
  validDays: number;
  isDefault: boolean;
  isActive: boolean;
}

type TabKey = 'proposals' | 'templates';

export function Offers() {
  const { user } = useAuth();
  // = право proposals:templates на бэкенде: шаблоны КП ведут все сотрудники
  const canManageTemplates = canEdit(user, 'proposals');
  const [tab, setTab] = useState<TabKey>('proposals');

  return (
    <div className="animate-page-in">
      <PageHeader
        title="Коммерческие предложения"
      />

      {canManageTemplates && (
        <Tabs<TabKey>
          items={[
            { value: 'proposals', label: 'Предложения' },
            { value: 'templates', label: 'Шаблоны' },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}

      <div className="mt-4">
        {tab === 'templates' && canManageTemplates ? (
          <TemplatesTab />
        ) : (
          <ProposalsTab />
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════
//  Вкладка «Предложения»
// ═══════════════════════════════════════════════════════════

function ProposalsTab() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  // КП идут за клиентами: база общая, значит и предложения компании видны всем
  const seesAll = userSeesWholeBase(user);
  // «Смотрит» — КП видны, но не создаются, не отмечаются и не удаляются
  const editable = canEdit(user, 'proposals');

  const [period, setPeriod] = useState<Period>(rangeOf('all'));
  const [status, setStatus] = useState<ProposalStatus | ''>('');
  const [managerId, setManagerId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  // КП, по которому раскрыт состав сметы
  const [totalFor, setTotalFor] = useState<Proposal | null>(null);

  const qs = new URLSearchParams();
  if (period.from) qs.set('from', period.from);
  if (period.to) qs.set('to', period.to);
  if (status) qs.set('status', status);
  if (seesAll && managerId) qs.set('managerId', managerId);

  const { data, loading, error, reload, setData } = useFetch<Proposal[]>(
    `/proposals?${qs.toString()}`,
    { deps: [period.from, period.to, status, managerId], pollMs: 20000 },
  );

  const rows = useMemo(() => {
    const list = data ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.clientName.toLowerCase().includes(q) ||
        (p.clientPhone ?? '').toLowerCase().includes(q),
    );
  }, [data, search]);

  const markSent = async (p: Proposal) => {
    const ok = await dialog.confirm({
      title: `Отметить КП №${p.number} отправленным?`,
      message:
        'Фиксируется, кто и когда отправил КП клиенту. Если у КП есть заказ на раннем этапе, он перейдёт на этап «Коммерческое предложение».',
      confirmText: 'Отметить отправленным',
    });
    if (!ok) return;

    const before = p;
    setData((list) =>
      list?.map((x) =>
        x.id === p.id
          ? {
              ...x,
              status: 'SENT' as ProposalStatus,
              sentByName: user?.fullName ?? null,
              sentAt: new Date().toISOString(),
            }
          : x,
      ) ?? list,
    );
    toast.success(`КП №${p.number} отмечено отправленным`);
    try {
      await api.post(`/proposals/${p.id}/send`, {});
      if (p.orderId) invalidate('/orders');
    } catch (e: any) {
      setData((list) => list?.map((x) => (x.id === p.id ? before : x)) ?? list);
      toast.error(e?.response?.data?.message || 'Не удалось отметить КП отправленным');
    }
  };

  const changeStatus = async (p: Proposal, next: 'ACCEPTED' | 'REJECTED') => {
    const before = p;
    setData((list) =>
      list?.map((x) => (x.id === p.id ? { ...x, status: next } : x)) ?? list,
    );
    toast.success(
      next === 'ACCEPTED' ? `КП №${p.number} принято клиентом` : `КП №${p.number} отклонено`,
    );
    try {
      await api.patch(`/proposals/${p.id}/status`, { status: next });
    } catch (e: any) {
      setData((list) => list?.map((x) => (x.id === p.id ? before : x)) ?? list);
      toast.error(e?.response?.data?.message || 'Не удалось изменить статус КП');
    }
  };

  const removeProposal = async (p: Proposal) => {
    const ok = await dialog.confirm({
      title: `Удалить КП №${p.number}?`,
      message: `КП для «${p.clientName}» будет перенесено в корзину. Восстановить его можно в разделе «Корзина».`,
      confirmText: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    await deleteRecord({
      remove: () =>
        removeFrom(setData, (list) => list?.filter((x) => x.id !== p.id) ?? list),
      request: () => api.delete(`/proposals/${p.id}`),
      onDone: () => toast.success('КП перенесено в корзину'),
      onFail: (m) => toast.error(m),
      refresh: ['/proposals'],
    });
  };

  const columns: Column<Proposal>[] = [
    {
      key: 'number',
      title: '№',
      render: (p) => <span className="font-medium text-navy-900">№{p.number}</span>,
    },
    {
      key: 'client',
      title: 'Клиент',
      render: (p) => (
        <div>
          <div className="font-medium text-navy-900">{p.clientName}</div>
          {p.clientPhone && <div className="text-xs text-navy-600">{p.clientPhone}</div>}
        </div>
      ),
    },
    {
      key: 'order',
      title: 'Заказ',
      hideOnMobile: true,
      render: (p) => (p.orderId ? p.address || 'без адреса' : <span className="text-navy-600">без заказа</span>),
    },
    {
      key: 'total',
      title: 'Сумма',
      numeric: true,
      // строка ведёт на само КП, а цифра — раскрывает состав сметы на месте
      render: (p) => (
        <span onClick={(e) => e.stopPropagation()}>
          <DrillValue
            align="right"
            title="Из чего сложилась сумма КП"
            onClick={() => setTotalFor(p)}
          >
            {formatPrice(p.total)}
          </DrillValue>
        </span>
      ),
    },
    {
      key: 'status',
      title: 'Статус',
      render: (p) => (
        <Badge className={PROPOSAL_STATUS_COLOR[p.status]}>
          {PROPOSAL_STATUS_LABEL[p.status]}
        </Badge>
      ),
    },
    {
      key: 'sent',
      title: 'Кто и когда отправил',
      hideOnMobile: true,
      render: (p) =>
        p.sentAt ? (
          <div>
            <div className="text-navy-700">{p.sentByName}</div>
            <div className="text-xs text-navy-600">{formatDateTimeTz(p.sentAt)}</div>
          </div>
        ) : (
          <span className="text-navy-600">не отправлено</span>
        ),
    },
    {
      key: 'validUntil',
      title: 'Действует до',
      hideOnMobile: true,
      render: (p) => (p.validUntil ? formatDateTz(p.validUntil) : '—'),
    },
    {
      key: 'actions',
      title: '',
      render: (p) =>
        !editable ? null : (
        <div className="flex items-center justify-end gap-1">
          {p.status === 'DRAFT' && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                markSent(p);
              }}
              className="press rounded-lg p-1.5 text-navy-600 transition hover:bg-sky-50 hover:text-sky-600"
              title="Отметить отправленным"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
          {p.status === 'SENT' && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeStatus(p, 'ACCEPTED');
                }}
                className="press rounded-lg p-1.5 text-navy-600 transition hover:bg-emerald-50 hover:text-emerald-700"
                title="Принято клиентом"
              >
                <CheckCircle2 className="h-4 w-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeStatus(p, 'REJECTED');
                }}
                className="press rounded-lg p-1.5 text-navy-600 transition hover:bg-rose-50 hover:text-rose-700"
                title="Отклонено клиентом"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              removeProposal(p);
            }}
            className="press rounded-lg p-1.5 text-navy-600 transition hover:bg-rose-50 hover:text-rose-700"
            title="Удалить в корзину"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3 p-3">
        <PeriodFilter value={period} onChange={setPeriod} />
        <select
          className="input max-w-[180px]"
          value={status}
          onChange={(e) => setStatus(e.target.value as ProposalStatus | '')}
        >
          <option value="">Все статусы</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROPOSAL_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {seesAll && (
          <div className="min-w-[200px]">
            <UserPicker value={managerId} onChange={setManagerId} placeholder="Все менеджеры" />
          </div>
        )}
        <div className="min-w-[200px] flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder="Поиск по клиенту или телефону" />
        </div>
        <FilterReset
          show={!!search || !!status || !!managerId}
          onReset={() => {
            setSearch('');
            setStatus('');
            setManagerId(null);
          }}
        />
        {editable && (
        <button onClick={() => setShowCreate(true)} className="btn-primary shrink-0">
          <Plus className="h-4 w-4" />
          Новое КП
        </button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        loading={loading}
        error={error}
        onRetry={reload}
        onRowClick={(p) => navigate(`/offers/${p.id}`)}
        emptyText="Коммерческих предложений пока нет. Нажмите «Новое КП», чтобы подготовить первое."
      />

      {showCreate && <CreateOfferModal onClose={() => setShowCreate(false)} />}

      {totalFor && (
        <ProposalTotalModal
          proposal={totalFor}
          onOpen={() => navigate(`/offers/${totalFor.id}`)}
          onClose={() => setTotalFor(null)}
        />
      )}
    </div>
  );
}

// ───────────── Расшифровка суммы КП ─────────────

/**
 * Состав сметы: позиции с объёмом и ценой за единицу, скидка, итог.
 * Открывается прямо из списка — сверить цифру, не уходя в само КП.
 */
function ProposalTotalModal({
  proposal,
  onOpen,
  onClose,
}: {
  proposal: Proposal;
  onOpen: () => void;
  onClose: () => void;
}) {
  const items = proposal.items ?? [];
  const amountOf = (i: (typeof items)[number]) =>
    i.amount ?? (i.volume ?? 0) * (i.unitPrice ?? 0);
  const subtotal = items.reduce((s, i) => s + amountOf(i), 0);

  return (
    <DetailModal
      title={`КП №${proposal.number}`}
      subtitle={[proposal.clientName, proposal.address, proposal.templateName]
        .filter(Boolean)
        .join(' · ')}
      onClose={onClose}
    >
      <DetailStats
        items={[
          { label: 'Позиций', value: items.length },
          { label: 'Сумма позиций', value: formatPrice(subtotal) },
          {
            label: 'Скидка',
            value: proposal.discount > 0 ? `− ${formatPrice(proposal.discount)}` : '—',
            tone: proposal.discount > 0 ? 'danger' : 'default',
          },
          { label: 'Итог', value: formatPrice(proposal.total), tone: 'success' },
        ]}
      />

      <DetailTable
        rows={items}
        rowKey={(i, idx) => `${i.title}-${idx}`}
        emptyText="Смета без позиций — сумма проставлена вручную"
        columns={[
          {
            key: 'title',
            header: 'Позиция',
            cell: (i) => <span className="font-medium text-navy-900">{i.title}</span>,
          },
          {
            key: 'calc',
            header: 'Расчёт',
            cell: (i) =>
              i.volume && i.unitPrice ? (
                <span className="text-navy-600">
                  {i.volume} × {formatPrice(i.unitPrice)}
                </span>
              ) : (
                <span className="text-navy-600">фиксированная</span>
              ),
          },
          {
            key: 'amount',
            header: 'Сумма',
            align: 'right',
            cell: (i) => (
              <span className="font-bold text-navy-900">{formatPrice(amountOf(i))}</span>
            ),
          },
        ]}
        footer={
          items.length > 0 ? (
            <tr className="border-t border-navy-100 font-bold text-navy-900">
              <td className="px-3 py-2" colSpan={2}>
                Итого{proposal.discount > 0 ? ' со скидкой' : ''}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatPrice(proposal.total)}
              </td>
            </tr>
          ) : undefined
        }
      />

      <button onClick={onOpen} className="btn-ghost mt-3 w-full">
        Открыть КП целиком
      </button>
    </DetailModal>
  );
}

/** Строка позиции сметы в форме создания — суммы вводятся строками, чтобы поле можно было очистить */
interface ItemDraft {
  title: string;
  volume: string;
  unitPrice: string;
}

const itemAmount = (i: ItemDraft) =>
  Math.round((Number(i.volume) || 0) * (Number(i.unitPrice) || 0));

function CreateOfferModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();

  const [clientQuery, setClientQuery] = useState('');
  const [clientResults, setClientResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [client, setClient] = useState<Client | null>(null);
  const [orderId, setOrderId] = useState('');

  const { data: clientDetail } = useFetch<Client>(
    client ? `/clients/${client.id}` : null,
    { deps: [client?.id] },
  );
  const { data: templates } = useFetch<ProposalTemplate[]>('/proposal-templates');
  const [templateId, setTemplateId] = useState('');

  const [address, setAddress] = useState('');
  const [area, setArea] = useState('');
  const [pricePerSqm, setPricePerSqm] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [items, setItems] = useState<ItemDraft[]>([]);
  const [manualTotal, setManualTotal] = useState(false);
  const [total, setTotal] = useState(0);
  const [saving, setSaving] = useState(false);

  // поиск клиента с задержкой — не долбим бэкенд на каждое нажатие
  useEffect(() => {
    if (!clientQuery.trim() || client) {
      setClientResults([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api
        .get<Client[]>(`/clients?search=${encodeURIComponent(clientQuery.trim())}`)
        .then((r) => setClientResults(r.data.slice(0, 8)))
        .catch(() => setClientResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [clientQuery, client]);

  // основной шаблон подставляется по умолчанию, как только список загрузился
  useEffect(() => {
    if (templates && !templateId) {
      const def = templates.find((t) => t.isDefault && t.isActive) ?? templates.find((t) => t.isActive);
      if (def) setTemplateId(def.id);
    }
  }, [templates, templateId]);

  // выбор заказа клиента — подставляет адрес, площадь и цену как отправную точку
  const selectOrder = (id: string) => {
    setOrderId(id);
    const order = clientDetail?.orders?.find((o) => o.id === id);
    if (order) {
      setAddress(order.address ?? '');
      setArea(order.area ? String(order.area) : '');
      setPricePerSqm(order.pricePerSqm ?? order.finalPrice ?? 0);
    }
  };

  const pickClient = (c: Client) => {
    setClient(c);
    setClientQuery(c.fullName);
    setClientResults([]);
    setOrderId('');
    setAddress('');
    setArea('');
    setPricePerSqm(0);
  };

  const clearClient = () => {
    setClient(null);
    setClientQuery('');
    setOrderId('');
  };

  const addItem = () => setItems((x) => [...x, { title: '', volume: '', unitPrice: '' }]);
  const updateItem = (idx: number, patch: Partial<ItemDraft>) =>
    setItems((x) => x.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  const removeItem = (idx: number) => setItems((x) => x.filter((_, i) => i !== idx));

  const itemsTotal = items.reduce((s, i) => s + itemAmount(i), 0);
  const areaTotal = (Number(area) || 0) * pricePerSqm;
  const autoTotal = items.length > 0 ? itemsTotal : areaTotal;
  const effectiveTotal = manualTotal ? total : Math.max(0, autoTotal - discount);

  const templateOptions = (templates ?? []).filter((t) => t.isActive);
  const canSubmit = !!client && !!templateId && !saving;

  const submit = async () => {
    if (!client) return;
    setSaving(true);
    const validItems = items
      .filter((i) => i.title.trim())
      .map<ProposalItemPayload>((i) => ({
        title: i.title.trim(),
        volume: i.volume ? Number(i.volume) : undefined,
        unitPrice: i.unitPrice ? Number(i.unitPrice) : undefined,
        amount: itemAmount(i) || undefined,
      }));
    const payload: CreateProposalPayload = {
      clientId: client.id,
      orderId: orderId || undefined,
      templateId: templateId || undefined,
      overrides: {
        address: address.trim() || undefined,
        area: area ? Number(area) : undefined,
        pricePerSqm: pricePerSqm || undefined,
        discount: discount || undefined,
        items: validItems.length ? validItems : undefined,
        total: manualTotal ? total : undefined,
      },
    };
    try {
      const created = (await api.post<Proposal>('/proposals', payload)).data;
      toast.success(`КП №${created.number} создано`);
      onClose();
      navigate(`/offers/${created.id}`);
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Не удалось создать КП');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Новое коммерческое предложение" wide>
      <div className="space-y-4">
        {/* Клиент */}
        <div>
          <label className="label">Клиент *</label>
          {client ? (
            <div className="flex items-center justify-between rounded-xl border border-navy-200 bg-navy-50/60 px-3 py-2.5">
              <div>
                <div className="font-medium text-navy-900">{client.fullName}</div>
                <div className="text-xs text-navy-600">{formatPhone(client.phone)}</div>
              </div>
              <button onClick={clearClient} className="press text-navy-600 hover:text-navy-700">
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                className="input"
                placeholder="Начните вводить имя или телефон клиента"
                value={clientQuery}
                onChange={(e) => setClientQuery(e.target.value)}
              />
              {(searching || clientResults.length > 0) && clientQuery.trim() && (
                <div className="absolute z-10 mt-1 w-full animate-drop-in rounded-xl border border-navy-100 bg-white shadow-pop">
                  {/* найденных может быть до восьми — растворяющийся нижний край
                      показывает, что список продолжается ниже видимой части */}
                  <ScrollArea
                    axis="y"
                    innerClassName="max-h-56 rounded-xl"
                    label="Найденные клиенты"
                  >
                    {searching && (
                      <div className="px-3 py-2 text-sm text-navy-600">Поиск…</div>
                    )}
                    {!searching && clientResults.length === 0 && (
                      <div className="px-3 py-2 text-sm text-navy-600">
                        Клиент не найден — проверьте имя в базе клиентов
                      </div>
                    )}
                    {clientResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => pickClient(c)}
                        className="press block w-full px-3 py-2 text-left text-sm hover:bg-navy-50"
                      >
                        <div className="font-medium text-navy-900">{c.fullName}</div>
                        <div className="text-xs text-navy-600">{formatPhone(c.phone)}</div>
                      </button>
                    ))}
                  </ScrollArea>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Заказ клиента (если есть) */}
        {client && (
          <div>
            <label className="label">Заказ (необязательно)</label>
            <select
              className="input"
              value={orderId}
              onChange={(e) => selectOrder(e.target.value)}
            >
              <option value="">— без привязки к заказу —</option>
              {(clientDetail?.orders ?? []).map((o: Order) => (
                <option key={o.id} value={o.id}>
                  {STAGE_LABEL[o.stage]} · {formatVolume(o)}
                  {o.address ? ` · ${o.address}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Шаблон */}
        <div>
          <label className="label">Шаблон текста *</label>
          <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">— выберите шаблон —</option>
            {templateOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.isDefault ? ' (основной)' : ''}
              </option>
            ))}
          </select>
          {templateOptions.length === 0 && (
            <p className="mt-1 text-xs text-amber-600">
              Активных шаблонов нет — создайте их на вкладке «Шаблоны».
            </p>
          )}
        </div>

        {/* Объект */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <label className="label">Адрес объекта</label>
            <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div>
            <label className="label">Площадь, м²</label>
            <input
              type="number"
              className="input"
              value={area}
              onChange={(e) => setArea(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Цена за м²</label>
            <MoneyInput value={pricePerSqm} onChange={setPricePerSqm} />
          </div>
          <div>
            <label className="label">Скидка</label>
            <MoneyInput value={discount} onChange={setDiscount} />
          </div>
        </div>

        {/* Позиции сметы */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="label !mb-0">Позиции сметы (необязательно)</label>
            <button type="button" onClick={addItem} className="btn-ghost !px-2 !py-1 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Позиция
            </button>
          </div>
          {items.length === 0 ? (
            <p className="text-xs text-navy-600">
              Без позиций сумма считается по площади и цене за м². Добавьте позиции, если нужна
              детальная смета.
            </p>
          ) : (
            <ScrollArea
              axis="x"
              className="rounded-xl border border-navy-100"
              innerClassName="rounded-xl"
              label="Позиции сметы"
            >
              <table className="w-full min-w-[520px] text-sm">
                <thead className="bg-navy-50 text-xs uppercase tracking-wide text-navy-600">
                  <tr>
                    <th className="px-2 py-2 text-left font-medium">Наименование</th>
                    <th className="px-2 py-2 text-left font-medium">Объём</th>
                    <th className="px-2 py-2 text-left font-medium">Цена за ед.</th>
                    <th className="px-2 py-2 text-right font-medium">Сумма</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx} className="border-t border-navy-50">
                      <td className="px-2 py-1.5">
                        <input
                          className="input py-1.5"
                          value={it.title}
                          onChange={(e) => updateItem(idx, { title: e.target.value })}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          className="input py-1.5"
                          inputMode="decimal"
                          value={it.volume}
                          onChange={(e) =>
                            updateItem(idx, { volume: e.target.value.replace(/[^\d.]/g, '') })
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          className="input py-1.5"
                          inputMode="numeric"
                          value={it.unitPrice}
                          onChange={(e) =>
                            updateItem(idx, { unitPrice: e.target.value.replace(/[^\d.]/g, '') })
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-navy-700">
                        {formatPrice(itemAmount(it))}
                      </td>
                      <td className="px-1">
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          className="press text-navy-600 hover:text-rose-700"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          )}
        </div>

        {/* Итог */}
        <div className="space-y-1.5 rounded-xl bg-navy-50 p-3 text-sm">
          <div className="flex justify-between text-navy-600">
            <span>Расчёт по {items.length > 0 ? 'позициям' : 'площади и цене'}</span>
            <span className="tabular-nums">{formatPrice(autoTotal)}</span>
          </div>
          {discount > 0 && (
            <div className="flex justify-between text-navy-600">
              <span>Скидка</span>
              <span className="tabular-nums">− {formatPrice(discount)}</span>
            </div>
          )}
          <label className="flex items-center gap-2 pt-1 text-navy-600">
            <input
              type="checkbox"
              className="h-4 w-4 accent-navy-500"
              checked={manualTotal}
              onChange={(e) => {
                setManualTotal(e.target.checked);
                if (e.target.checked) setTotal(Math.max(0, autoTotal - discount));
              }}
            />
            Задать итоговую сумму вручную
          </label>
          {manualTotal && <MoneyInput value={total} onChange={setTotal} />}
          <div className="flex justify-between border-t border-navy-200 pt-1.5 text-base font-bold text-navy-900">
            <span>Итого в КП</span>
            <span className="tabular-nums">{formatPrice(effectiveTotal)}</span>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className="btn-ghost">
            Отмена
          </button>
          <button onClick={submit} disabled={!canSubmit} className="btn-primary">
            {saving ? 'Создание…' : 'Создать КП'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ═══════════════════════════════════════════════════════════
//  Вкладка «Шаблоны» (право proposals:templates)
// ═══════════════════════════════════════════════════════════

function TemplatesTab() {
  const toast = useToast();
  const dialog = useDialog();
  const { data, loading, error, reload, setData } = useFetch<ProposalTemplate[]>(
    '/proposal-templates',
  );
  const [editing, setEditing] = useState<ProposalTemplate | 'new' | null>(null);

  const removeTemplate = async (t: ProposalTemplate) => {
    const ok = await dialog.confirm({
      title: `Удалить шаблон «${t.name}»?`,
      message:
        'Шаблон будет перенесён в корзину. Уже созданные по нему КП не изменятся — в них сохранён снимок текста.',
      confirmText: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    await deleteRecord({
      remove: () =>
        removeFrom(setData, (list) => list?.filter((x) => x.id !== t.id) ?? list),
      request: () => api.delete(`/proposal-templates/${t.id}`),
      onDone: () => toast.success('Шаблон перенесён в корзину'),
      onFail: (m) => toast.error(m),
      refresh: ['/proposal-templates'],
    });
  };

  if (error && !data) return <ErrorState text={error ?? undefined} onRetry={reload} />;
  // заглушка повторяет сетку шаблонов один в один — когда данные придут,
  // карточки встанут на те же места, и экран не прыгнет
  if (loading && !data) {
    return (
      <div
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        role="status"
        aria-label="Загрузка"
      >
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-40 rounded-md" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button onClick={() => setEditing('new')} className="btn-primary">
          <Plus className="h-4 w-4" />
          Новый шаблон
        </button>
      </div>

      {(data ?? []).length === 0 ? (
        <EmptyState text="Шаблонов КП пока нет. Создайте первый — без него менеджеры не смогут отправлять коммерческие предложения." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(data ?? []).map((t) => (
            <div key={t.id} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-bold leading-tight text-navy-900">{t.name}</h4>
                {t.isDefault && (
                  <Badge className="border border-amber-200 bg-amber-50 text-amber-700">
                    <Star className="mr-1 h-3 w-3" /> Основной
                  </Badge>
                )}
              </div>
              {!t.isActive && (
                <Badge className="mt-1.5 w-fit border border-slate-200 bg-slate-100 text-slate-600">
                  Неактивен
                </Badge>
              )}
              {t.intro && (
                <p className="mt-2 line-clamp-3 text-sm text-navy-600">{t.intro}</p>
              )}
              <p className="mt-2 text-xs text-navy-600">
                Действует {t.validDays} {t.validDays === 1 ? 'день' : 'дней'} с даты составления
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  onClick={() => setEditing(t)}
                  className="btn-ghost !px-2.5 !py-1.5 text-xs"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Изменить
                </button>
                <button
                  onClick={() => removeTemplate(t)}
                  className="press inline-flex items-center gap-1 rounded-xl border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <TemplateModal
          template={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function TemplateModal({
  template,
  onClose,
  onSaved,
}: {
  template: ProposalTemplate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(template?.name ?? '');
  const [intro, setIntro] = useState(template?.intro ?? '');
  const [body, setBody] = useState(template?.body ?? '');
  const [conditions, setConditions] = useState(template?.conditions ?? '');
  const [validDays, setValidDays] = useState(template?.validDays ?? 7);
  const [isDefault, setIsDefault] = useState(template?.isDefault ?? false);
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const [saving, setSaving] = useState(false);
  const backgroundSave = useBackgroundSave();

  const submit = async () => {
    if (!name.trim() || !body.trim()) return;
    setSaving(true);
    const payload: TemplatePayload = {
      name: name.trim(),
      intro: intro.trim() || undefined,
      body,
      conditions: conditions.trim() || undefined,
      validDays,
      isDefault,
      isActive,
    };
    // окно закрывается сразу, запрос уходит фоном — по единому правилу
    // (lib/save.ts): автоповтор для правки, плашка «Повторить» при отказе
    toast.success(template ? 'Шаблон обновлён' : 'Шаблон создан');
    onSaved();
    void backgroundSave({
      request: () =>
        template
          ? api.patch(`/proposal-templates/${template.id}`, payload)
          : api.post('/proposal-templates', payload),
      retries: template ? 2 : 0,
      failMessage: 'Не удалось сохранить шаблон',
      onDone: () => onSaved(),
      onFail: () => onSaved(),
    });
  };

  /*
   * Куда вставлять метку. Держим ссылки на три поля и запоминаем последнее,
   * где стоял курсор: человек пишет в «Основном тексте», тянется к кнопке —
   * фокус уходит на неё, и без этой памяти метка падала бы неизвестно куда.
   */
  const introRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const condRef = useRef<HTMLTextAreaElement>(null);
  type MarkField = 'intro' | 'body' | 'conditions';
  const lastField = useRef<MarkField>('body');

  const insertMark = (name: string) => {
    const mark = `(${name})`;
    const map: Record<
      MarkField,
      {
        ref: React.RefObject<HTMLTextAreaElement>;
        value: string;
        set: (v: string) => void;
      }
    > = {
      intro: { ref: introRef, value: intro, set: setIntro },
      body: { ref: bodyRef, value: body, set: setBody },
      conditions: { ref: condRef, value: conditions, set: setConditions },
    };
    const target = map[lastField.current];
    const el = target.ref.current;
    const at = el ? (el.selectionStart ?? target.value.length) : target.value.length;
    const next = target.value.slice(0, at) + mark + target.value.slice(at);
    target.set(next);
    // возвращаем курсор сразу за вставленной меткой — можно писать дальше
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(at + mark.length, at + mark.length);
    });
  };

  return (
    <Modal open onClose={onClose} title={template ? 'Правка шаблона КП' : 'Новый шаблон КП'} wide>
      <div className="space-y-3">
        <div>
          <label className="label">Название шаблона *</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        {/*
          Подстановки вставляются КНОПКАМИ.
          Раньше здесь был перечень с двойными фигурными скобками —
          «{{client}} — имя клиента».
          Человек, открывший шаблон впервые, не понимал, что это за знаки,
          можно ли их стирать и почему по-английски. Теперь скобки печатать
          не нужно и в объяснении их нет: ставишь курсор в текст, жмёшь
          нужную кнопку — метка встаёт сама.
        */}
        <div className="rounded-xl border border-navy-100 bg-navy-50/60 p-3 text-sm text-navy-700">
          <div className="font-semibold text-navy-800">
            Шаблон пишется один раз — данные подставятся сами
          </div>
          <p className="mt-1 text-xs leading-relaxed text-navy-600">
            Пишите как обычное письмо. Там, где должно встать имя клиента,
            адрес или сумма, поставьте курсор и нажмите нужную кнопку ниже —
            система подставит туда данные заказа, когда вы будете создавать
            КП. Внизу окна показан образец: там сразу видно, что получится.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PLACEHOLDER_HINTS.map((p) => (
              <button
                key={p.key}
                type="button"
                title={`Подставится: ${p.hint}`}
                onClick={() => insertMark(p.key)}
                className="press rounded-lg border border-navy-200 bg-white px-2 py-1 text-xs font-medium text-navy-700 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
              >
                {p.key}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-navy-600">
            Кнопка ставит метку туда, где стоял курсор. Если поле ещё не
            выбрано — метка встанет в конец основного текста. Обычные скобки
            в тексте писать можно: «уборка (по договорённости)» дойдёт до
            клиента как есть — подставляются только названия из списка.
          </p>
        </div>

        <div>
          <label className="label">Вступление (необязательно)</label>
          <textarea
            ref={introRef}
            onFocus={() => (lastField.current = 'intro')}
            className="input min-h-[70px]"
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
            placeholder="Уважаемый(ая) (Имя клиента)! Благодарим за интерес к нашим услугам…"
          />
        </div>

        <div>
          <label className="label">Основной текст *</label>
          <textarea
            ref={bodyRef}
            onFocus={() => (lastField.current = 'body')}
            className="input min-h-[140px]"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              'Адрес объекта: (Адрес объекта)\nОбъём работ: (Площадь)\nЦена за единицу: (Цена за единицу) сомони\n\n(Список работ и цен)\n\nИтоговая стоимость: (Итоговая сумма) сомони'
            }
          />
        </div>

        <div>
          <label className="label">Условия (необязательно)</label>
          <textarea
            ref={condRef}
            onFocus={() => (lastField.current = 'conditions')}
            className="input min-h-[70px]"
            value={conditions}
            onChange={(e) => setConditions(e.target.value)}
            placeholder="Предложение действительно до (Срок действия). Подготовил: (Менеджер), (Дата составления)."
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Срок действия КП, дней</label>
            <input
              type="number"
              min={0}
              max={365}
              className="input"
              value={validDays}
              onChange={(e) => setValidDays(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <label className="flex items-center gap-2 text-sm text-navy-700">
              <input
                type="checkbox"
                className="h-4 w-4 accent-navy-500"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
              />
              Сделать основным (используется по умолчанию)
            </label>
            <label className="flex items-center gap-2 text-sm text-navy-700">
              <input
                type="checkbox"
                className="h-4 w-4 accent-navy-500"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Активен (доступен для выбора в новых КП)
            </label>
          </div>
        </div>

        {/*
          Образец готового предложения. Самое доходчивое объяснение
          подстановок — увидеть, во что они превращаются.
        */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <div className="text-sm font-semibold text-navy-800">
            Так это увидит клиент
          </div>
          <div className="mt-0.5 text-xs text-navy-600">
            Данные здесь взяты для примера — в настоящем КП встанут данные заказа.
          </div>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-xs leading-relaxed text-navy-800">
            {renderSample([intro, body, conditions]
              .map((part) => (part ?? '').trim())
              .filter(Boolean)
              .join('\n\n')) || 'Пока пусто — напишите основной текст выше.'}
          </pre>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="btn-ghost">
            Отмена
          </button>
          <button
            onClick={submit}
            disabled={!name.trim() || !body.trim() || saving}
            className="btn-primary"
          >
            {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

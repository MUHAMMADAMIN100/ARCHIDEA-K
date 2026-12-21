import { Suspense, useEffect, useRef } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { useLiveUpdates } from './api/live';
import { Spinner } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { canEdit, canViewAny, userManagesAccess } from './types';
import type { AuthUser, SectionKey } from './types';
import { Lock } from 'lucide-react';

// Разделы грузятся по требованию (code-splitting) — тяжёлые библиотеки
// (recharts, dnd) не попадают в стартовый бандл и на страницу логина.
// lazyWithRetry — устойчивая загрузка чанков на мобильном/после деплоя.
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Funnel = lazyWithRetry(() => import('./pages/Funnel').then((m) => ({ default: m.Funnel })));
const Clients = lazyWithRetry(() => import('./pages/Clients').then((m) => ({ default: m.Clients })));
const ClientCard = lazyWithRetry(() => import('./pages/ClientCard').then((m) => ({ default: m.ClientCard })));
const Tasks = lazyWithRetry(() => import('./pages/Tasks').then((m) => ({ default: m.Tasks })));
const Calendar = lazyWithRetry(() => import('./pages/Calendar').then((m) => ({ default: m.Calendar })));
const Team = lazyWithRetry(() => import('./pages/Team').then((m) => ({ default: m.Team })));
const Shifts = lazyWithRetry(() => import('./pages/Shifts').then((m) => ({ default: m.Shifts })));
const Reports = lazyWithRetry(() => import('./pages/Reports').then((m) => ({ default: m.Reports })));
const ReportEdit = lazyWithRetry(() => import('./pages/ReportEdit').then((m) => ({ default: m.ReportEdit })));
const ReportView = lazyWithRetry(() => import('./pages/ReportView').then((m) => ({ default: m.ReportView })));
const Tariffs = lazyWithRetry(() => import('./pages/Tariffs').then((m) => ({ default: m.Tariffs })));
const UsersPage = lazyWithRetry(() => import('./pages/Users').then((m) => ({ default: m.UsersPage })));
const UserDetail = lazyWithRetry(() => import('./pages/UserDetail').then((m) => ({ default: m.UserDetail })));
const Security = lazyWithRetry(() => import('./pages/Security').then((m) => ({ default: m.Security })));
// ── Разделы, добавленные по ТЗ ──
const Trash = lazyWithRetry(() => import('./pages/Trash').then((m) => ({ default: m.Trash })));
const Finance = lazyWithRetry(() => import('./pages/Finance').then((m) => ({ default: m.Finance })));
const History = lazyWithRetry(() => import('./pages/History').then((m) => ({ default: m.History })));
const Checklists = lazyWithRetry(() => import('./pages/Checklists').then((m) => ({ default: m.Checklists })));
const Offers = lazyWithRetry(() => import('./pages/Offers').then((m) => ({ default: m.Offers })));
const OfferView = lazyWithRetry(() => import('./pages/OfferView').then((m) => ({ default: m.OfferView })));
const Reminders = lazyWithRetry(() => import('./pages/Reminders').then((m) => ({ default: m.Reminders })));
const AccessPage = lazyWithRetry(() => import('./pages/Access').then((m) => ({ default: m.AccessPage })));

function Protected({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

/**
 * Куда вести сотрудника «на главную»: воронка, а если она ему закрыта —
 * первый открытый раздел в порядке меню. Без этого человек без воронки
 * после входа упирался бы в «Нет доступа».
 */
const HOME_ORDER: [string, SectionKey[]][] = [
  ['/', ['funnel']],
  ['/dashboard', ['dashboard']],
  ['/clients', ['clients']],
  ['/tasks', ['tasks']],
  ['/calendar', ['calendar']],
  ['/team', ['team']],
  ['/shifts', ['shifts']],
  ['/checklists', ['checklists']],
  ['/offers', ['proposals']],
  ['/reminders', ['reminders']],
  ['/finance', ['analytics', 'finance', 'bonuses']],
  ['/reports', ['reports']],
  ['/tariffs', ['services']],
  ['/users', ['users']],
  ['/history', ['history']],
  ['/trash', ['trash']],
  ['/security', ['security']],
];

export function homePath(user: AuthUser | null): string | null {
  if (!user) return null;
  const found = HOME_ORDER.find(([, keys]) => canViewAny(user, keys));
  return found ? found[0] : null;
}

/** Экран вместо закрытого раздела — понятный текст, а не пустая страница */
function NoAccess({ editOnly = false }: { editOnly?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const home = homePath(user);
  return (
    <div className="mx-auto mt-16 max-w-md rounded-2xl border border-navy-100 bg-white p-8 text-center shadow-card">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-navy-50 text-navy-600">
        <Lock className="h-5 w-5" />
      </div>
      <h1 className="mt-4 text-lg font-semibold text-navy-900">
        {editOnly ? 'Раздел открыт только для просмотра' : 'Нет доступа к разделу'}
      </h1>
      <p className="mt-2 text-sm text-navy-600">
        {home
          ? 'Доступ к разделам выдаёт основатель на странице «Роли и доступы».'
          : 'Вам пока не открыт ни один раздел. Доступ выдаёт основатель на странице «Роли и доступы».'}
      </p>
      {home && home !== pathname && (
        <button
          type="button"
          onClick={() => navigate(home, { replace: true })}
          className="btn-primary mt-6"
        >
          Перейти к своим разделам
        </button>
      )}
    </div>
  );
}

/**
 * Раздел открыт по адресу только тем, кому он открыт в «Ролях и доступах»:
 * спрятать пункт меню мало — раздел открывался бы прямой ссылкой. Сам
 * запрет стоит на сервере; здесь — понятный экран вместо пустой страницы.
 *
 * any — раздел открыт, если открыт любой из перечисленных (карточка
 * клиента нужна и в «Клиентах», и в воронке). edit — страница, где только
 * работают (новая ведомость): «Смотрит» её не открывает.
 */
function Gate({
  any,
  edit = false,
  children,
}: {
  any: SectionKey[];
  edit?: boolean;
  children: JSX.Element;
}) {
  const { user } = useAuth();
  if (!user) return children;
  if (!canViewAny(user, any)) return <NoAccess />;
  if (edit && !any.some((k) => canEdit(user, k))) return <NoAccess editOnly />;
  return children;
}

/** Корень CRM — воронка; кому она закрыта, тот попадает в первый открытый раздел */
function Home() {
  const { user } = useAuth();
  const home = homePath(user);
  if (home && home !== '/') return <Navigate to={home} replace />;
  if (!home) return <NoAccess />;
  return <Funnel />;
}

function OwnerOnly({ children }: { children: JSX.Element }) {
  const { user } = useAuth();
  if (user && !userManagesAccess(user)) return <NoAccess />;
  return children;
}

/** Карточка клиента открывается отовсюду, где видны клиенты (как на сервере) */
const CLIENT_CARD: SectionKey[] = [
  'clients',
  'funnel',
  'calendar',
  'dashboard',
  'proposals',
  'reminders',
  'tasks',
  'finance',
  'analytics',
];

/**
 * Начальный экран — всегда воронка.
 *
 * Браузер восстанавливает вчерашнюю вкладку: сотрудник открывал CRM и
 * попадал на «Аналитику», где закрыл её накануне, хотя работа начинается
 * с воронки. Один раз за загрузку страницы уводим на неё — но только с
 * «случайного» адреса: ссылки из уведомлений и Телеграма (карточка заказа,
 * задача, ведомость) должны открываться там, куда ведут.
 */
/**
 * Как страница оказалась открыта — об этом сообщает сам браузер.
 *
 * «reload» — человек нажал F5 или кнопку обновления.
 * «back_forward» — вернулся стрелками браузера.
 * «navigate» — открыл заново: с закладки, ярлыка, новой вкладкой,
 *   а также когда браузер восстанавливает вчерашнюю сессию.
 *
 * Различать это важно: обновление страницы означает «покажи мне то же
 * самое ещё раз», и уводить человека с календаря на воронку в такой
 * момент — грубость.
 */
function isFreshOpen(): boolean {
  try {
    const nav = performance.getEntriesByType(
      'navigation',
    )[0] as PerformanceNavigationTiming | undefined;
    // тип неизвестен (старый браузер) — считаем новым открытием, как раньше
    return !nav || nav.type === 'navigate';
  } catch {
    return true;
  }
}

function StartOnFunnel({ ready }: { ready: boolean }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const done = useRef(false);

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    /*
     * Обновление страницы и «назад» оставляют человека там же (решение
     * владельца). Раньше правило считало новым заходом любую загрузку —
     * и F5 на календаре выбрасывал на воронку.
     */
    if (!isFreshOpen()) return;
    // адрес с параметрами — это переход по ссылке, его не трогаем
    if (search) return;
    // вложенный адрес (карточка клиента, заказа) — тоже осознанная ссылка
    const deepLink = pathname.split('/').filter(Boolean).length > 1;
    if (deepLink || pathname === '/') return;
    navigate('/', { replace: true });
  }, [ready, pathname, search, navigate]);

  return null;
}

export default function App() {
  const { user, loading } = useAuth();
  /*
   * Живой канал изменений держим одним соединением на вкладку и только
   * для вошедшего сотрудника: до входа обновлять нечего, а соединение
   * без авторизации сервер всё равно не примет.
   */
  useLiveUpdates(!!user, user?.id);

  return (
    <ErrorBoundary>
      <StartOnFunnel ready={!loading && !!user} />
      <Suspense fallback={<Spinner />}>
        <Routes>
        <Route
          path="/login"
          element={
            loading ? (
              <Spinner />
            ) : user ? (
              <Navigate to="/" replace />
            ) : (
              <Login />
            )
          }
        />

        <Route
          element={
            <Protected>
              <Layout />
            </Protected>
          }
        >
          {/*
            Корень CRM — ВОРОНКА (решение владельца): с неё начинается работа
            у всех ролей, и открывать её лишним нажатием после каждого входа
            бессмысленно. Дашборд никуда не делся — он живёт по своему адресу
            и открывается из меню.

            Прежний адрес дашборда («/») уводит на воронку сам собой: старые
            закладки и ссылки из уведомлений не ломаются, просто открывают
            рабочий экран.
          */}
          <Route path="/" element={<Home />} />
          {/*
            Прежний адрес воронки остаётся рабочим и открывает её же. Не
            перенаправляем на корень: с воронкой ходят метки вида «?order=…»
            и «?stage=…» из дашборда и уведомлений, а перенаправление их
            отбросило бы — нужная карточка не открылась бы.
          */}
          <Route path="/funnel" element={<Gate any={['funnel']}><Funnel /></Gate>} />
          <Route path="/dashboard" element={<Gate any={['dashboard']}><Dashboard /></Gate>} />
          <Route path="/clients" element={<Gate any={['clients']}><Clients /></Gate>} />
          <Route path="/clients/:id" element={<Gate any={CLIENT_CARD}><ClientCard /></Gate>} />
          <Route path="/tasks" element={<Gate any={['tasks']}><Tasks /></Gate>} />
          {/* Календарь открыт всем: сотрудник ведёт в нём свои звонки и выезды.
              Чужие задачи в него попадают только у тех, кто ведёт задачи
              компании — это решает бэкенд, а не маршрут. */}
          <Route path="/calendar" element={<Gate any={['calendar']}><Calendar /></Gate>} />
          <Route path="/team" element={<Gate any={['team']}><Team /></Gate>} />
          {/* Смены и выезды — операционный раздел: адрес, состав группы,
              кто куда ездил. Суммы внутри вырезает бэкенд (ТЗ 4). */}
          <Route path="/shifts" element={<Gate any={['shifts']}><Shifts /></Gate>} />
          {/* Ведомости: сотрудник видит и составляет только свои — область
              данных ограничивает сервер. Закрыты они лишь тому, кому владелец
              снял доступ к деньгам: в ведомости и цена заказа, и выплаты. */}
          <Route
            path="/reports"
            element={
              <Gate any={['reports']}>
                <Reports />
              </Gate>
            }
          />
          <Route
            path="/reports/new"
            element={
              <Gate any={['reports']} edit>
                <ReportEdit />
              </Gate>
            }
          />
          <Route
            path="/reports/:id"
            element={
              <Gate any={['reports']}>
                <ReportView />
              </Gate>
            }
          />
          <Route
            path="/reports/:id/edit"
            element={
              <Gate any={['reports']} edit>
                <ReportEdit />
              </Gate>
            }
          />
          {/* Аналитика живёт вкладкой внутри «Финансов»; старый адрес ведёт туда же */}
          <Route path="/analytics" element={<Navigate to="/finance" replace />} />
          {/* Услуги и цены — рабочий справочник компании, открыт всем сотрудникам */}
          <Route path="/tariffs" element={<Gate any={['services']}><Tariffs /></Gate>} />
          <Route path="/users" element={<Gate any={['users']}><UsersPage /></Gate>} />
          <Route path="/security" element={<Gate any={['security']}><Security /></Gate>} />
          {/* «Роли и доступы» — только основатель (решение владельца) */}
          <Route path="/access" element={<OwnerOnly><AccessPage /></OwnerOnly>} />
          {/* ── Разделы, добавленные по ТЗ ── */}
          {/* Корзина — по личному праву сотрудника; очистка внутри — только руководителю */}
          <Route
            path="/trash"
            element={
              <Gate any={['trash']}>
                <Trash />
              </Gate>
            }
          />
          {/* «Финансы»: аналитика — всем сотрудникам, книга и премии —
              только тем, кому открыты деньги; страница сама прячет вкладки
              с деньгами, а сервер отвечает 403 на прямые запросы. */}
          <Route
            path="/finance"
            element={<Gate any={['analytics', 'finance', 'bonuses']}><Finance /></Gate>}
          />
          {/* История изменений: сотруднику показываются его собственные
              действия, руководству — вся лента. Отбор делает бэкенд. */}
          <Route path="/history" element={<Gate any={['history']}><History /></Gate>} />
          <Route path="/checklists" element={<Gate any={['checklists']}><Checklists /></Gate>} />
          <Route path="/offers" element={<Gate any={['proposals']}><Offers /></Gate>} />
          <Route path="/offers/:id" element={<Gate any={['proposals']}><OfferView /></Gate>} />
          <Route path="/reminders" element={<Gate any={['reminders']}><Reminders /></Gate>} />

          {/* Профиль/детали сотрудника — доступ контролирует бэкенд (руководитель или сам) */}
          <Route path="/profile/:id" element={<UserDetail />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

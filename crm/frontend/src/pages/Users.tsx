import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ShieldCheck, UserRound, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { useFetch, deleteRecord, removeFrom } from '../api/hooks';
import {
  SkeletonCards,
  PageHeader,
  Badge,
  Modal,
  PasswordInput,
} from '../components/ui';
import { useToast } from '../components/Toast';
import { useBackgroundSave } from '../lib/save';
import { useDialog } from '../components/Dialog';
import { useAuth } from '../auth/AuthContext';
import { tempId, withRetry } from '../lib/util';
import { ROLE_TITLE, canEdit, userCanEditAccount, userManagesAccess } from '../types';
import type { Manager, Role } from '../types';

export function UsersPage() {
  const toast = useToast();
  const backgroundSave = useBackgroundSave();
  const dialog = useDialog();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, reload, setData } = useFetch<Manager[]>('/users');
  const [showAdd, setShowAdd] = useState(false);
  // «Смотрит» — список виден, но добавлять и отключать нельзя
  const editable = canEdit(user, 'users');

  const removeUser = async (u: Manager) => {
    const ok = await dialog.confirm({
      title: 'Удалить сотрудника?',
      message: `${u.fullName} (@${u.login}) будет удалён. Его клиенты и заказы останутся, но без назначенного менеджера.`,
      confirmText: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    await deleteRecord({
      remove: () =>
        removeFrom(setData, (list) =>
          list ? list.filter((x) => x.id !== u.id) : list,
        ),
      request: () => withRetry(() => api.delete(`/users/${u.id}`)),
      onDone: () => toast.success('Сотрудник удалён'),
      onFail: (m) => toast.error(m),
      refresh: ['/users'],
    });
  };

  const toggleActive = async (id: string, isActive: boolean) => {
    setData((u) =>
      u ? u.map((x) => (x.id === id ? { ...x, isActive } : x)) : u,
    );
    await backgroundSave({
      request: () => api.patch(`/users/${id}/active`, { isActive }),
      failMessage: 'Не удалось изменить статус сотрудника',
      onFail: () => reload(),
    });
  };

  // оптимистично: сотрудник появляется сразу
  const createUser = (payload: {
    fullName: string;
    login: string;
    password: string;
    role: Role;
  }) => {
    const id = tempId();
    const optimistic: Manager = {
      id,
      login: payload.login,
      fullName: payload.fullName,
      role: payload.role,
      isActive: true,
    };
    setData((u) => (u ? [...u, optimistic] : [optimistic]));
    // создание — без автоповтора (иначе дубль), но с плашкой «Повторить»
    void backgroundSave({
      request: () => api.post('/users', payload),
      retries: 0,
      failMessage: 'Не удалось создать сотрудника',
      onDone: () => reload(),
      onFail: () => setData((u) => (u ? u.filter((x) => x.id !== id) : u)),
    });
  };

  return (
    <div className="animate-page-in">
      <PageHeader
        title="Сотрудники"
        action={
          editable ? (
            <button onClick={() => setShowAdd(true)} className="btn-primary">
              <Plus className="h-4 w-4" />
              Добавить сотрудника
            </button>
          ) : undefined
        }
      />

      {loading || !data ? (
        // «!» — заглушка обязана лечь в ту же сетку, что и настоящие карточки,
        // иначе при загрузке экран перестроится; у SkeletonCards свои колонки
        <SkeletonCards count={6} className="lg:!grid-cols-3" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((u) => (
            <div
              key={u.id}
              onClick={() => navigate(`/profile/${u.id}`)}
              className="card-interactive press p-5"
            >
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                    u.role === 'DIRECTOR'
                      ? 'bg-brand-500 text-white'
                      : u.role === 'SUPERVISOR'
                        ? 'bg-indigo-500 text-white'
                        : 'bg-navy-100 text-navy-700'
                  }`}
                >
                  {u.role === 'MANAGER' ? (
                    <UserRound className="h-5 w-5" />
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-navy-900">{u.fullName}</div>
                  <div className="text-xs text-navy-600">@{u.login}</div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Badge
                  className={
                    u.role === 'DIRECTOR'
                      ? 'bg-navy-100 text-navy-700'
                      : u.role === 'SUPERVISOR'
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-blue-100 text-blue-700'
                  }
                >
                  {u.isOwner ? 'Основатель' : ROLE_TITLE[u.role]}
                </Badge>
                <div className="flex items-center gap-1">
                  {editable && userCanEditAccount(user, u) ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleActive(u.id, !u.isActive);
                      }}
                      className={`press text-xs font-semibold ${
                        u.isActive ? 'text-green-600' : 'text-navy-600'
                      }`}
                    >
                      {u.isActive ? '● Активен' : '○ Отключён'}
                    </button>
                  ) : (
                    // аккаунт основателя отключить может только он сам
                    <span
                      title={
                        editable
                          ? 'Аккаунт основателя может менять только сам основатель'
                          : undefined
                      }
                      className={`text-xs font-semibold ${
                        u.isActive ? 'text-green-600' : 'text-navy-600'
                      }`}
                    >
                      {u.isActive ? '● Активен' : '○ Отключён'}
                    </span>
                  )}
                  {/*
                    Удалять сотрудников может только владелец (решение
                    владельца). Остальным руководителям остаётся «отключить» —
                    доступ пропадает, история остаётся. Тот же запрет стоит на
                    сервере.
                  */}
                  {u.id !== user?.id && user?.isOwner && !u.isOwner && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeUser(u);
                      }}
                      className="press rounded-lg p-1.5 text-navy-600 hover:bg-red-50 hover:text-red-600"
                      title="Удалить сотрудника"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {showAdd && (
        <AddUserModal
          onClose={() => setShowAdd(false)}
          onCreate={createUser}
          canPickRole={userManagesAccess(user)}
        />
      )}
    </div>
  );
}

function AddUserModal({
  onClose,
  onCreate,
  canPickRole,
}: {
  onClose: () => void;
  /** Роль выбирает только основатель; остальные добавляют менеджера */
  canPickRole: boolean;
  onCreate: (payload: {
    fullName: string;
    login: string;
    password: string;
    role: Role;
  }) => void;
}) {
  const [fullName, setFullName] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('MANAGER');

  const submit = () => {
    onCreate({ fullName, login, password, role });
    onClose();
  };

  return (
    <Modal open onClose={onClose} title="Новый сотрудник">
      <div className="space-y-3">
        <div>
          <label className="label">ФИО *</label>
          <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div>
          <label className="label">Логин *</label>
          <input className="input" value={login} onChange={(e) => setLogin(e.target.value)} placeholder="например, manager3" />
        </div>
        <div>
          <label className="label">Пароль * (мин. 8 символов)</label>
          <PasswordInput value={password} onChange={setPassword} placeholder="••••••••" />
        </div>
        {canPickRole ? (
          <div>
            <label className="label">Роль</label>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="MANAGER">Менеджер</option>
              <option value="SUPERVISOR">Управляющий</option>
              <option value="DIRECTOR">Руководитель</option>
            </select>
          </div>
        ) : null}
        {/*
          Новичок получает разделы своей роли, но заявки с сайта ему не
          распределяются, пока основатель не включит это сам: иначе только что
          заведённая учётка сразу попадала бы в раздачу.
        */}
        <p className="rounded-xl bg-navy-50 px-3 py-2.5 text-xs text-navy-600">
          {canPickRole
            ? 'Сотрудник получит разделы выбранной роли. Заявки с сайта ему не распределяются, пока вы не включите это на странице «Роли и доступы».'
            : 'Сотрудник будет добавлен менеджером. Роль, доступ к разделам и заявки с сайта настраивает основатель на странице «Роли и доступы».'}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="btn-ghost">Отмена</button>
          <button
            onClick={submit}
            disabled={!fullName || !login || password.length < 8}
            className="btn-primary"
          >
            Создать
          </button>
        </div>
      </div>
    </Modal>
  );
}

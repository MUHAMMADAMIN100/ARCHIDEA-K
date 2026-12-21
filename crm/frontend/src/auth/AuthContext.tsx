import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api/client';
import { clearFetchCache, subscribeLive } from '../api/hooks';
import type { AuthUser } from '../types';

interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (login: string, password: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  /** Выйти со всех устройств — гасит все выданные сессии */
  logoutEverywhere: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<AuthUser>('/auth/me')
      .then((res) => setUser(res.data))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  /*
   * Доступ меняется на лету (решение владельца): основатель открыл или
   * закрыл раздел на странице «Роли и доступы» — меню сотрудника обновляется
   * само, без перезахода. Сервер применяет изменение сразу; здесь только
   * перечитываем, что открыто, когда меняются сотрудники и когда вкладка
   * снова становится активной (живой канал мог быть оборван).
   */
  const signedIn = !!user;
  useEffect(() => {
    if (!signedIn) return;
    let busy = false;
    const refresh = () => {
      if (busy) return;
      busy = true;
      api
        .get<AuthUser>('/auth/me')
        .then((res) =>
          setUser((prev) =>
            prev && JSON.stringify(prev) === JSON.stringify(res.data) ? prev : res.data,
          ),
        )
        // сессия закончилась — выход обработает перехватчик запросов;
        // сетевой сбой не повод выкидывать человека из CRM
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    };
    const unsubscribe = subscribeLive('/users', refresh);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [signedIn]);

  const login = async (login: string, password: string, remember = false) => {
    const res = await api.post<{ user: AuthUser }>('/auth/login', {
      login,
      password,
      remember,
    });
    clearFetchCache(); // чистим возможный кэш прошлой сессии
    setUser(res.data.user);
  };

  const logout = async () => {
    // мгновенный выход; запрос на сервер — в фоне
    clearFetchCache();
    setUser(null);
    api.post('/auth/logout').catch(() => {});
  };

  /** Выход со всех устройств: ждём сервер — важно, чтобы сессии реально погасли */
  const logoutEverywhere = async () => {
    try {
      await api.post('/auth/logout-all');
    } finally {
      clearFetchCache();
      setUser(null);
    }
  };

  return (
    <Ctx.Provider
      value={{ user, loading, login, logout, logoutEverywhere }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);

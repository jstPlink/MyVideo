import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, getToken, isNative, setToken } from './api';

export interface User { id: number; email: string; role: 'admin' | 'user'; status: string }
interface Ctx {
  user: User | null;
  ready: boolean;
  /** App Android senza server raggiungibile: si entra con l'ultimo utente noto (solo contenuti scaricati). */
  offline: boolean;
  signIn: (token: string, user: User) => void;
  signOut: () => void;
}

const USER_KEY = 'mv_user';
const AuthCtx = createContext<Ctx>(null as never);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);

  const signOut = useCallback(() => {
    setToken(null);
    localStorage.removeItem(USER_KEY);
    setUser(null);
    setOffline(false);
  }, []);

  useEffect(() => {
    const onLogout = () => signOut();
    window.addEventListener('mv-logout', onLogout);
    if (!getToken()) {
      setReady(true);
    } else {
      api<{ user: User }>('/auth/me')
        .then((r) => { setUser(r.user); setOffline(false); localStorage.setItem(USER_KEY, JSON.stringify(r.user)); })
        .catch((e) => {
          // server non raggiungibile: nell'app Android si resta dentro per guardare i video scaricati
          if (isNative && e instanceof ApiError && e.status === 0) {
            try { const u = JSON.parse(localStorage.getItem(USER_KEY) || 'null'); if (u) { setUser(u); setOffline(true); } } catch { /* nessun utente salvato */ }
          }
        })
        .finally(() => setReady(true));
    }
    return () => window.removeEventListener('mv-logout', onLogout);
  }, [signOut]);

  const signIn = (token: string, u: User) => {
    setToken(token);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setUser(u);
    setOffline(false);
  };

  // offline: ogni tanto si riprova a raggiungere il server per tornare alla modalita' normale
  useEffect(() => {
    if (!offline) return;
    const retry = () => api<{ user: User }>('/auth/me', { timeout: 5000 })
      .then((r) => { setUser(r.user); setOffline(false); localStorage.setItem(USER_KEY, JSON.stringify(r.user)); })
      .catch(() => {});
    const t = window.setInterval(retry, 20000);
    window.addEventListener('online', retry);
    return () => { window.clearInterval(t); window.removeEventListener('online', retry); };
  }, [offline]);

  return <AuthCtx.Provider value={{ user, ready, offline, signIn, signOut }}>{children}</AuthCtx.Provider>;
}

'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api-client';
import type { AuthUser } from '@/lib/schemas';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  token: string | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (input: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  reloadUser: () => Promise<void>;
  hasRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function normalizeError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  throw new ApiError('UNEXPECTED_ERROR', 'The request could not be completed', 0);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const bootstrapped = useRef(false);

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;

    api
      .refresh()
      .then(({ data }) => {
        setToken(data.accessToken);
        setUser(data.user);
        setStatus('authenticated');
      })
      .catch(() => {
        setToken(null);
        setUser(null);
        setStatus('anonymous');
      });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    try {
      const { data } = await api.login({ email, password });
      setToken(data.accessToken);
      setUser(data.user);
      setStatus('authenticated');
      queryClient.clear();
      return data.user;
    } catch (error) {
      normalizeError(error);
    }
  }, [queryClient]);

  const register = useCallback(
    async (input: { email: string; password: string; fullName: string; phone?: string }) => {
      try {
        const { data } = await api.register(input);
        setToken(data.accessToken);
        setUser(data.user);
        setStatus('authenticated');
        queryClient.clear();
        return data.user;
      } catch (error) {
        normalizeError(error);
      }
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Local session is cleared even when the server session already expired.
    }
    setToken(null);
    setUser(null);
    setStatus('anonymous');
    queryClient.clear();
  }, [queryClient]);

  const reloadUser = useCallback(async () => {
    if (!token) return;
    const { data } = await api.me(token);
    setUser(data);
  }, [token]);

  const hasRole = useCallback(
    (...roles: string[]) => Boolean(user?.roles.some((role) => roles.includes(role))),
    [user],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, token, login, register, logout, reloadUser, hasRole }),
    [status, user, token, login, register, logout, reloadUser, hasRole],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export function useRequireAuth(): AuthContextValue & { token: string } {
  const auth = useAuth();
  if (!auth.token) throw new Error('Authenticated token is required for this view');
  return auth as AuthContextValue & { token: string };
}

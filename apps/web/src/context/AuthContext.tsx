import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  api,
  getOAuthLoginUrl,
  VaaniApiError,
  type AuthProvidersResponse,
  type MeResponse,
  type SubscriptionDto,
  type UsageBalanceDto,
  type UserProfileDto,
} from "../lib/api";

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  status: AuthStatus;
  user: UserProfileDto | null;
  subscription: SubscriptionDto | null;
  usage: UsageBalanceDto | null;
  authMode: MeResponse["authMode"] | null;
  providers: AuthProvidersResponse | null;
  providersLoading: boolean;
  error: string | null;
  clearError: () => void;
  refreshSession: () => Promise<MeResponse | null>;
  devLogin: (email: string) => Promise<MeResponse>;
  logout: () => Promise<void>;
  startOAuth: (provider: "google" | "github", returnTo?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<MeResponse | null>(null);
  const [providers, setProviders] = useState<AuthProvidersResponse | null>(null);
  const [providersLoading, setProvidersLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const clearError = useCallback(() => setError(null), []);

  const refreshSession = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const me = await api.getMe();
      setSession(me);
      setStatus("authenticated");
      setError(null);
      return me;
    } catch (err) {
      if (err instanceof VaaniApiError && err.status === 401) {
        setSession(null);
        setStatus("unauthenticated");
        return null;
      }
      setSession(null);
      setStatus("unauthenticated");
      setError(
        err instanceof Error ? err.message : "Failed to verify active session.",
      );
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      let resolvedProviders: AuthProvidersResponse | null = null;
      try {
        resolvedProviders = await api.getAuthProviders();
      } catch {
        resolvedProviders = {
          google: false,
          github: false,
          devSandboxEnabled: false,
          devSandboxAccounts: [],
          authenticated: false,
        };
      }

      if (cancelled) return;

      setProviders(resolvedProviders);
      setProvidersLoading(false);

      if (resolvedProviders.authenticated === false) {
        setSession(null);
        setStatus("unauthenticated");
        return;
      }

      try {
        const me = await api.getMe();
        if (cancelled) return;
        setSession(me);
        setStatus("authenticated");
      } catch {
        if (cancelled) return;
        setSession(null);
        setStatus("unauthenticated");
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const devLogin = useCallback(async (email: string): Promise<MeResponse> => {
    setError(null);
    try {
      const me = await api.devLogin({ email });
      setSession(me);
      setStatus("authenticated");
      return me;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Sandbox authentication failed.";
      setError(msg);
      throw err;
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setStatus("unauthenticated");
      setError(null);
    }
  }, []);

  const startOAuth = useCallback(
    (provider: "google" | "github", returnTo = "/studio") => {
      const targetUrl = getOAuthLoginUrl(provider, returnTo);
      window.location.assign(targetUrl);
    },
    [],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user: session?.user ?? null,
      subscription: session?.subscription ?? null,
      usage: session?.usage ?? null,
      authMode: session?.authMode ?? null,
      providers,
      providersLoading,
      error,
      clearError,
      refreshSession,
      devLogin,
      logout,
      startOAuth,
    }),
    [
      status,
      session,
      providers,
      providersLoading,
      error,
      clearError,
      refreshSession,
      devLogin,
      logout,
      startOAuth,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}

import type { User } from "@price-tracker/shared";
import { createContext, use, useCallback, useEffect, useState, type ReactNode } from "react";
import { api, messageOf, RequestError, setUnauthorizedHandler } from "./api";

interface Auth {
  /** undefined while the session is being looked up, null when signed out. */
  user: User | null | undefined;
  error: string | null;
  setUser: (user: User | null) => void;
  retry: () => void;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState<string | null>(null);

  const retry = useCallback(() => {
    setError(null);
    api.me().then(
      (res) => setUser(res.user),
      (e: unknown) => {
        if (!(e instanceof RequestError && e.status === 401)) setError(messageOf(e));
      },
    );
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    retry();
  }, [retry]);

  return <AuthContext value={{ user, error, setUser, retry }}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error("useAuth needs AuthProvider");
  return auth;
}

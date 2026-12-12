import type { Session, User } from "@supabase/supabase-js";
import type { ReactElement, ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { createSupabaseAttendBackend } from "./attend-repository";
import type { Profile } from "./domain";
import { clearOcrDraft } from "./ocr-draft";
import { getSupabaseBrowserClient } from "./supabase/client";
import { isSupabaseConfigured } from "./supabase/config";

export type AuthContextValue = {
  readonly configured: boolean;
  readonly loading: boolean;
  readonly session: Session | null;
  readonly user: User | null;
  readonly profile: Profile | null;
  readonly profileError: string | null;
  readonly refreshProfile: () => Promise<Profile | null>;
  readonly setProfileState: (nextProfile: Profile | null) => void;
  readonly signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const configured = isSupabaseConfigured();
  const [loading, setLoading] = useState<boolean>(configured);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const profileRequestId = useRef(0);

  const loadProfileForUser = useCallback(async (userId: string): Promise<Profile | null> => {
    const requestId = ++profileRequestId.current;
    const client = getSupabaseBrowserClient();
    if (client === null) {
      return null;
    }
    try {
      setProfileError(null);
      const backend = createSupabaseAttendBackend(client);
      const loaded = await backend.getProfile(userId);
      if (requestId !== profileRequestId.current) {
        return null;
      }
      setProfile(loaded);
      return loaded;
    } catch (error) {
      if (requestId !== profileRequestId.current) {
        return null;
      }
      const message = error instanceof Error ? error.message : "Could not load profile.";
      setProfileError(message);
      return null;
    }
  }, []);

  const refreshProfile = useCallback((): Promise<Profile | null> => {
    const userId = session?.user.id;
    if (userId === undefined) {
      setProfile(null);
      return Promise.resolve(null);
    }
    return loadProfileForUser(userId);
  }, [loadProfileForUser, session]);

  useEffect(() => {
    const client = getSupabaseBrowserClient();
    if (client === null) {
      setLoading(false);
      return () => {};
    }

    let active = true;

    const initialize = async (): Promise<void> => {
      const { data, error } = await client.auth.getSession();
      if (!active) {
        return;
      }
      if (error !== null) {
        setProfileError(error.message);
        setLoading(false);
        return;
      }
      if (data.session === null) {
        profileRequestId.current += 1;
        clearOcrDraft();
        setSession(null);
        setProfile(null);
      } else {
        setSession(data.session);
        await loadProfileForUser(data.session.user.id);
      }
      if (active) {
        setLoading(false);
      }
    };

    void initialize();

    const { data: subscriptionData } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) {
        return;
      }
      setSession(nextSession);
      if (nextSession === null) {
        profileRequestId.current += 1;
        clearOcrDraft();
        setProfile(null);
        setProfileError(null);
        setLoading(false);
        return;
      }
      void loadProfileForUser(nextSession.user.id).finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    });

    return () => {
      active = false;
      subscriptionData.subscription.unsubscribe();
    };
  }, [loadProfileForUser]);

  const signOut = useCallback(async (): Promise<void> => {
    profileRequestId.current += 1;
    clearOcrDraft();
    const client = getSupabaseBrowserClient();
    if (client !== null) {
      await client.auth.signOut();
    }
    setSession(null);
    setProfile(null);
    setProfileError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured,
      loading,
      session,
      user: session?.user ?? null,
      profile,
      profileError,
      refreshProfile,
      setProfileState: setProfile,
      signOut,
    }),
    [configured, loading, profile, profileError, refreshProfile, session, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}

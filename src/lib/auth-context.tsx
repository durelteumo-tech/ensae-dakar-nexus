"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import type { UserSession } from "@/types";

interface AuthContextValue {
  user: UserSession | null;
  loading: boolean;
  isCloudMode: boolean;
  isPasswordRecovery: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (params: {
    email: string;
    password: string;
    name: string;
    promo: UserSession["promo"];
  }) => Promise<{ error?: string; notice?: string }>;
  resetPassword: (email: string) => Promise<{ error?: string; notice?: string }>;
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  updateProfile: (
    updates: Partial<Omit<UserSession, "id" | "email" | "provider">>
  ) => Promise<{ error?: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_STORAGE_KEY = "ensae_nexus_active_account_v2";

const DEFAULT_FALLBACK_USER: UserSession = {
  id: "stu-demo",
  email: "m.diop@ensae.sn",
  name: "Moussa Diop",
  promo: "ISE2",
  specialty: "Économétrie & Data Science",
  skills: ["Python", "R", "Économétrie"],
  lookingFor: ["Deep Learning", "Frontend"],
  projectIdea: "Tableau de bord prédictif sur les séries macroéconomiques UEMOA.",
  whatsappHandle: "221770001122",
  discordHandle: "moussa.diop#2026",
  availability: "Disponible",
  provider: "server-demo",
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const isCloudMode = isSupabaseConfigured();

  const loadSupabaseProfile = useCallback(
    async (
      userId: string,
      email: string,
      meta?: { full_name?: string; promo?: string }
    ) => {
      const fallbackName =
        meta?.full_name?.trim() || email.split("@")[0] || "Étudiant";
      const fallbackPromo =
        (meta?.promo as UserSession["promo"]) || "ISE2";

      const supabase = getSupabaseClient();
      if (!supabase) return;

      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      const nextUser: UserSession = data
        ? {
            id: userId,
            email: String(data.email ?? email),
            name: String(data.full_name || fallbackName),
            promo: (data.promo as UserSession["promo"]) || fallbackPromo,
            specialty: String(data.specialty ?? "Statistique & Data Science"),
            skills: Array.isArray(data.skills) ? data.skills : ["Python", "R"],
            lookingFor: Array.isArray(data.looking_for)
              ? data.looking_for
              : ["Économétrie"],
            projectIdea: String(data.project_idea ?? ""),
            whatsappHandle: String(data.whatsapp_handle ?? ""),
            discordHandle: String(data.discord_handle ?? ""),
            availability:
              (data.availability as UserSession["availability"]) ??
              "Disponible",
            provider: "supabase",
          }
        : {
            id: userId,
            email,
            name: fallbackName,
            promo: fallbackPromo,
            specialty: "Statistique & Data Science",
            skills: ["Python", "R"],
            lookingFor: ["Économétrie"],
            projectIdea: "",
            whatsappHandle: "",
            discordHandle: "",
            availability: "Disponible",
            provider: "supabase",
          };

      if (!data) {
        try {
          await supabase.from("profiles").upsert(
            {
              id: userId,
              email,
              full_name: fallbackName,
              promo: fallbackPromo,
            },
            { onConflict: "id" }
          );
        } catch {
          // Ignore RLS/table errors so login never blocks
        }
      }

      setUser(nextUser);
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextUser));
      } catch {
        // ignore
      }
    },
    []
  );

  useEffect(() => {
    let active = true;

    async function init() {
      const supabase = getSupabaseClient();
      if (supabase) {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.user && active) {
          await loadSupabaseProfile(
            session.user.id,
            session.user.email ?? "etudiant@gmail.com",
            session.user.user_metadata as { full_name?: string; promo?: string }
          );
        } else if (active) {
          try {
            const saved = localStorage.getItem(SESSION_STORAGE_KEY);
            if (saved) setUser(JSON.parse(saved) as UserSession);
          } catch {
            // ignore
          }
        }

        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange(async (event, newSession) => {
          if (event === "PASSWORD_RECOVERY" && active) {
            setIsPasswordRecovery(true);
          }
          if (newSession?.user) {
            await loadSupabaseProfile(
              newSession.user.id,
              newSession.user.email ?? "etudiant@gmail.com",
              newSession.user.user_metadata as {
                full_name?: string;
                promo?: string;
              }
            );
          } else if (event === "SIGNED_OUT") {
            setUser(null);
            try {
              localStorage.removeItem(SESSION_STORAGE_KEY);
            } catch {
              // ignore
            }
          }
        });

        if (active) setLoading(false);
        return () => {
          subscription.unsubscribe();
        };
      }

      // Aucune session par défaut : l'utilisateur doit se connecter ou créer un compte
      try {
        const saved = localStorage.getItem(SESSION_STORAGE_KEY);
        if (saved && active) {
          setUser(JSON.parse(saved) as UserSession);
        } else if (active) {
          setUser(null);
        }
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [loadSupabaseProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes("@") || !cleanEmail.includes(".")) {
      return { error: "Veuillez saisir une adresse email valide (ex: prenom.nom@gmail.com)." };
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) return { error: error.message };
      if (data?.user) {
        await loadSupabaseProfile(
          data.user.id,
          cleanEmail,
          data.user.user_metadata as { full_name?: string; promo?: string }
        );
      }
      return {};
    }

    // Fallback serveur via /api/students
    const res = await fetch("/api/students", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail }),
    });
    const payload = await res.json();
    if (!res.ok) return { error: payload.error || "Échec de connexion." };

    const sessionUser: UserSession = {
      ...payload.student,
      email: cleanEmail,
      provider: "server-demo",
    };
    setUser(sessionUser);
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessionUser));
    } catch {
      // ignore
    }
    return {};
  }, []);

  const signUp = useCallback(
    async (params: {
      email: string;
      password: string;
      name: string;
      promo: UserSession["promo"];
    }) => {
      const cleanEmail = params.email.trim().toLowerCase();
      if (!cleanEmail.includes("@") || !cleanEmail.includes(".")) {
        return { error: "Veuillez saisir une adresse email valide (ex: prenom.nom@gmail.com)." };
      }

      const supabase = getSupabaseClient();
      if (supabase) {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password: params.password,
          options: {
            data: {
              full_name: params.name.trim(),
              promo: params.promo,
            },
          },
        });
        if (error) {
          if (error.message.toLowerCase().includes("rate limit")) {
            return {
              error:
                "Limite d'envoi d'emails Supabase atteinte (2/heure sur le plan gratuit). Désactivez « Confirm email » dans Supabase → Authentication → Providers → Email pour activer l'inscription instantanée.",
            };
          }
          return { error: error.message };
        }
        if (!data.session) {
          // Tenter une connexion directe si la confirmation email est désactivée
          const { data: signInData } = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password: params.password,
          });
          if (signInData?.user) {
            await loadSupabaseProfile(signInData.user.id, cleanEmail, {
              full_name: params.name.trim(),
              promo: params.promo,
            });
            return {};
          }
          // Même si Confirm email est encore actif dans Supabase, on ouvre la session locale immédiatement
          // pour ne jamais bloquer l'étudiant sur la page de création de compte.
          const immediateUser: UserSession = {
            id: data.user?.id || `stu-${Date.now()}`,
            email: cleanEmail,
            name: params.name.trim(),
            promo: params.promo,
            specialty: "Statistique & Data Science",
            skills: ["Python", "R"],
            lookingFor: ["Économétrie"],
            projectIdea: "",
            whatsappHandle: "",
            discordHandle: "",
            availability: "Disponible",
            provider: "supabase",
          };
          setUser(immediateUser);
          try {
            localStorage.setItem(
              SESSION_STORAGE_KEY,
              JSON.stringify(immediateUser)
            );
          } catch {
            // ignore
          }
          return {};
        }

        if (data.user) {
          await loadSupabaseProfile(data.user.id, cleanEmail, {
            full_name: params.name.trim(),
            promo: params.promo,
          });
        }
        return {};
      }

      const res = await fetch("/api/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          name: params.name.trim(),
          promo: params.promo,
        }),
      });
      const payload = await res.json();
      if (!res.ok) return { error: payload.error || "Erreur d'inscription." };

      const sessionUser: UserSession = {
        ...payload.student,
        email: cleanEmail,
        provider: "server-demo",
      };
      setUser(sessionUser);
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessionUser));
      } catch {
        // ignore
      }
      return {};
    },
    []
  );

  const signOut = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const updateProfile = useCallback(
    async (
      updates: Partial<Omit<UserSession, "id" | "email" | "provider">>
    ) => {
      if (!user) return { error: "Aucune session active." };

      const merged: UserSession = { ...user, ...updates };
      const supabase = getSupabaseClient();

      if (supabase && user.provider === "supabase") {
        const { error } = await supabase
          .from("profiles")
          .upsert(
            {
              id: user.id,
              email: user.email,
              full_name: merged.name,
              promo: merged.promo,
              specialty: merged.specialty,
              skills: merged.skills,
              looking_for: merged.lookingFor,
              project_idea: merged.projectIdea,
              whatsapp_handle: merged.whatsappHandle,
              discord_handle: merged.discordHandle,
              availability: merged.availability,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" }
          );

        setUser(merged);
        try {
          localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }

        if (error) {
          return {
            error: `${error.message} — Exécutez le script supabase/fix_permissions_and_tables.sql dans Supabase SQL Editor.`,
          };
        }
        return {};
      }

      const res = await fetch("/api/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(merged),
      });
      if (!res.ok) {
        return { error: "Erreur lors de la sauvegarde du profil." };
      }
      setUser(merged);
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // ignore
      }
      return {};
    },
    [user]
  );

  const resetPassword = useCallback(async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes("@") || !cleanEmail.includes(".")) {
      return {
        error: "Veuillez saisir une adresse email valide (ex: prenom.nom@gmail.com).",
      };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        notice:
          "Mode démo local : utilisez « Accès démo rapide » ou créez un nouveau compte.",
      };
    }

    const redirectTo =
      typeof window !== "undefined"
        ? `${window.location.origin}/login?mode=reset`
        : undefined;

    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo,
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("rate limit")) {
        return {
          error:
            "Trop de demandes d'email en peu de temps. Réessayez dans quelques minutes.",
        };
      }
      return { error: error.message };
    }

    return {
      notice: `Un lien de réinitialisation a été envoyé à ${cleanEmail}. Vérifiez votre boîte mail (et vos spams).`,
    };
  }, []);

  const updatePassword = useCallback(async (newPassword: string) => {
    if (newPassword.length < 6) {
      return {
        error: "Le nouveau mot de passe doit contenir au moins 6 caractères.",
      };
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      return { error: "Disponible uniquement avec Supabase Auth." };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return { error: error.message };
    }
    setIsPasswordRecovery(false);
    return {};
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isCloudMode,
        isPasswordRecovery,
        signIn,
        signUp,
        resetPassword,
        updatePassword,
        signOut,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth doit être utilisé dans un AuthProvider");
  }
  return ctx;
}

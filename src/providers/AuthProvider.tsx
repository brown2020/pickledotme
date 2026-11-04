"use client";

import {
  useEffect,
  useCallback,
  useMemo,
  useReducer,
  useRef,
  type Dispatch,
  type ReactNode,
} from "react";
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  GoogleAuthProvider,
} from "firebase/auth";
import {
  shouldLeaveAuthPage,
  shouldPreserveAuthError,
  type AuthFlow,
} from "@/lib/authFlow";
import { auth } from "@/lib/firebaseConfig";
import { mapFirebaseAuthError } from "@/lib/firebaseAuthErrors";
import { safeInternalPath } from "@/lib/safeRedirect";
import { AuthContext, type AuthContextType } from "./authContext";

const googleProvider = new GoogleAuthProvider();

type AuthState = {
  user: User | null;
  isLoading: boolean;
  authError: string | null;
};

type AuthAction =
  | { type: "sync-start"; user: User | null }
  | { type: "sync-success"; user: User | null; preserveError?: boolean }
  | { type: "sync-failure"; message: string }
  | { type: "set-error"; message: string | null };

function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case "sync-start":
      return { user: action.user, isLoading: true, authError: null };
    case "sync-success":
      return {
        user: action.user,
        isLoading: false,
        authError: action.preserveError ? state.authError : null,
      };
    case "sync-failure":
      return { ...state, isLoading: false, authError: action.message };
    case "set-error":
      return { ...state, authError: action.message };
    default:
      return state;
  }
}

async function syncSessionCookie(
  user: User | null,
  controller: AbortController
) {
  if (!user) {
    const response = await fetch("/api/auth/session", {
      method: "DELETE",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error("Failed to clear session cookie");
    }
    return;
  }
  const idToken = await user.getIdToken(true);
  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
    signal: controller.signal,
  });
  if (!response.ok) {
    throw new Error("Failed to create session cookie");
  }
}

function readSafeRedirectPath(): string | null {
  if (typeof window === "undefined") return null;
  return safeInternalPath(
    new URLSearchParams(window.location.search).get("redirect")
  );
}

function navigateAfterSession(path: string) {
  // Full page load so the proxy observes the new httpOnly session cookie.
  window.location.assign(path);
}

function dispatchMappedError(
  dispatch: Dispatch<AuthAction>,
  error: unknown,
  fallback: string
) {
  dispatch({
    type: "set-error",
    message: mapFirebaseAuthError(error, fallback),
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(authReducer, {
    user: null,
    isLoading: true,
    authError: null,
  });
  // Failed Google (and email) attempts must not be treated as a restored
  // session. The auth listener otherwise mints a cookie and leaves /login,
  // which unloads the error before it can be read.
  const authFlowRef = useRef<AuthFlow>("idle");

  // Refresh the server session whenever Firebase restores a user. The cookie
  // lasts 7 days; the Firebase user lasts longer, so a visit must mint a new cookie.
  useEffect(() => {
    const controller = new AbortController();
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      void (async () => {
        if (controller.signal.aborted) return;
        if (shouldPreserveAuthError(authFlowRef.current)) {
          dispatch({
            type: "sync-success",
            user: currentUser,
            preserveError: true,
          });
          return;
        }
        if (!currentUser) {
          dispatch({ type: "sync-success", user: null });
          return;
        }
        try {
          const idToken = await currentUser.getIdToken(true);
          if (controller.signal.aborted) return;
          const response = await fetch("/api/auth/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idToken }),
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error("Failed to create session cookie");
          }
          if (controller.signal.aborted) return;
          const flow = authFlowRef.current;
          if (shouldPreserveAuthError(flow)) {
            dispatch({
              type: "sync-success",
              user: currentUser,
              preserveError: true,
            });
            return;
          }
          dispatch({ type: "sync-success", user: currentUser });
          if (shouldLeaveAuthPage(window.location.pathname, flow, true)) {
            navigateAfterSession(readSafeRedirectPath() ?? "/");
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          dispatch({
            type: "sync-failure",
            message: mapFirebaseAuthError(
              error,
              "Failed to refresh your session. Please sign in again."
            ),
          });
        }
      })();
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, []);

  const clearAuthError = useCallback(() => {
    dispatch({ type: "set-error", message: null });
  }, []);

  const finishAuthenticatedSession = useCallback(async (user: User) => {
    await syncSessionCookie(user, new AbortController());
    dispatch({ type: "sync-success", user });
    const redirectPath = readSafeRedirectPath();
    if (redirectPath) {
      navigateAfterSession(redirectPath);
      return;
    }
    // Leave dedicated auth pages after a successful sign-in / sign-up.
    const path = window.location.pathname;
    if (
      path === "/login" ||
      path === "/signup" ||
      path === "/forgot-password"
    ) {
      navigateAfterSession("/");
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    authFlowRef.current = "pending";
    try {
      dispatch({ type: "set-error", message: null });
      const credential = await signInWithPopup(auth, googleProvider);
      await finishAuthenticatedSession(credential.user);
      authFlowRef.current = "idle";
    } catch (error) {
      // Stay on /login. Handled via authError — do not rethrow
      // (avoids the Next.js FirebaseError overlay).
      authFlowRef.current = "failed";
      dispatchMappedError(
        dispatch,
        error,
        "Failed to sign in. Please try again."
      );
    }
  }, [finishAuthenticatedSession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      authFlowRef.current = "pending";
      try {
        dispatch({ type: "set-error", message: null });
        const credential = await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        await finishAuthenticatedSession(credential.user);
        authFlowRef.current = "idle";
      } catch (error) {
        authFlowRef.current = "failed";
        dispatchMappedError(
          dispatch,
          error,
          "Email sign-in failed. Check your email and password."
        );
      }
    },
    [finishAuthenticatedSession]
  );

  const signUpWithEmail = useCallback(
    async (email: string, password: string) => {
      authFlowRef.current = "pending";
      try {
        dispatch({ type: "set-error", message: null });
        const credential = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        try {
          await sendEmailVerification(credential.user);
        } catch (verificationError) {
          console.error("Failed to send verification email:", verificationError);
        }
        await finishAuthenticatedSession(credential.user);
        authFlowRef.current = "idle";
      } catch (error) {
        authFlowRef.current = "failed";
        dispatchMappedError(
          dispatch,
          error,
          "Could not create account. Please try again."
        );
      }
    },
    [finishAuthenticatedSession]
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    try {
      dispatch({ type: "set-error", message: null });
      await sendPasswordResetEmail(auth, email.trim());
      return true;
    } catch (error) {
      dispatchMappedError(
        dispatch,
        error,
        "Could not send reset email. Check the address and try again."
      );
      return false;
    }
  }, []);

  const sendVerificationEmail = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return false;
    try {
      dispatch({ type: "set-error", message: null });
      await sendEmailVerification(current);
      return true;
    } catch (error) {
      dispatchMappedError(
        dispatch,
        error,
        "Could not send verification email. Try again."
      );
      return false;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      dispatch({ type: "set-error", message: null });
      await signOut(auth);
      await syncSessionCookie(null, new AbortController());
    } catch (error) {
      dispatchMappedError(
        dispatch,
        error,
        "Failed to sign out. Please try again."
      );
    }
  }, []);

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user: state.user,
      isLoading: state.isLoading,
      isAuthenticated: Boolean(state.user),
      authError: state.authError,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      sendPasswordReset,
      sendVerificationEmail,
      logout,
      clearAuthError,
    }),
    [
      state.user,
      state.isLoading,
      state.authError,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      sendPasswordReset,
      sendVerificationEmail,
      logout,
      clearAuthError,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>
  );
}

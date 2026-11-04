"use client";

import Image from "next/image";
import { User } from "lucide-react";
import type { User as FirebaseUser } from "firebase/auth";
import { EMAIL_VERIFICATION_REQUIRED } from "@/lib/adviceAccess";

interface AdviceAccountBannerProps {
  user: FirebaseUser;
  verificationSent: boolean;
  onResendVerification: () => void;
}

export function AdviceAccountBanner({
  user,
  verificationSent,
  onResendVerification,
}: AdviceAccountBannerProps) {
  return (
    <>
      <div className="mb-8 flex items-center gap-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50">
        {user.photoURL ? (
          <Image
            src={user.photoURL}
            alt={user.displayName || "User"}
            width={48}
            height={48}
            className="rounded-full ring-2 ring-emerald-500/20"
          />
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/50">
            <User className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
          </div>
        )}
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Getting advice as
          </p>
          <p className="font-semibold text-slate-900 dark:text-white">
            {user.displayName || "Player"}
          </p>
        </div>
      </div>
      {!user.emailVerified ? (
        <div
          role="status"
          className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <p>
            {EMAIL_VERIFICATION_REQUIRED} Check your inbox, then reload this page.
          </p>
          <button
            type="button"
            className="mt-3 font-semibold underline"
            onClick={onResendVerification}
          >
            {verificationSent
              ? "Verification email sent"
              : "Resend verification email"}
          </button>
        </div>
      ) : null}
    </>
  );
}

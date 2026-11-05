"use client";

import { ReactNode, Suspense } from "react";
import { AuthProvider } from "./AuthProvider";
import { ThemeProvider } from "./ThemeProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SWRConfig } from "swr";
import { domAnimation, LazyMotion, MotionConfig } from "framer-motion";

interface ProvidersProps {
  children: ReactNode;
  /**
   * Request nonce from the CSP proxy. Framer Motion stamps it on the
   * `<style>` elements AnimatePresence injects for pop-layout exits.
   */
  nonce?: string;
}

/**
 * SWR configuration for data fetching
 */
const swrConfig = {
  revalidateOnFocus: false,
  shouldRetryOnError: false,
  errorRetryCount: 2,
};

/**
 * Root providers wrapper - add all providers here
 * Suspense boundary is needed for useSearchParams in AuthProvider
 */
export function Providers({ children, nonce }: ProvidersProps) {
  return (
    <ErrorBoundary>
      <SWRConfig value={swrConfig}>
        <MotionConfig reducedMotion="user" nonce={nonce}>
          <LazyMotion features={domAnimation} strict>
            <ThemeProvider>
              <Suspense fallback={null}>
                <AuthProvider>{children}</AuthProvider>
              </Suspense>
            </ThemeProvider>
          </LazyMotion>
        </MotionConfig>
      </SWRConfig>
    </ErrorBoundary>
  );
}

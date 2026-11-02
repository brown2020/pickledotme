import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import {
  DEV_SESSION_COOKIE_VALUE,
  SESSION_COOKIE_NAME_INSECURE,
  SESSION_COOKIE_NAME_SECURE,
} from "@/lib/sessionCookieNames";

vi.mock("server-only", () => ({}));

const hasFirebaseAdminConfig = vi.fn(() => false);
const createSessionCookie = vi.fn(async () => "admin-session-cookie");

vi.mock("@/lib/firebaseAdmin", () => ({
  hasFirebaseAdminConfig: () => hasFirebaseAdminConfig(),
  getFirebaseAdminAuth: () => ({
    createSessionCookie,
  }),
}));

function asRequest(
  body: unknown,
  protocol = "http:",
  jsonError?: Error
): NextRequest {
  return {
    json: jsonError
      ? async () => {
          throw jsonError;
        }
      : async () => body,
    nextUrl: { protocol },
  } as NextRequest;
}

describe("POST /api/auth/session", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowInsecure = process.env.ALLOW_INSECURE_DEV_AUTH;

  beforeEach(() => {
    hasFirebaseAdminConfig.mockReset();
    hasFirebaseAdminConfig.mockReturnValue(false);
    createSessionCookie.mockClear();
    vi.resetModules();
    process.env.NODE_ENV = "test";
    delete process.env.ALLOW_INSECURE_DEV_AUTH;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalAllowInsecure === undefined) {
      delete process.env.ALLOW_INSECURE_DEV_AUTH;
    } else {
      process.env.ALLOW_INSECURE_DEV_AUTH = originalAllowInsecure;
    }
  });

  it("rejects a missing id token", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(asRequest({}));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      ok: false,
      error: "Failed to create session",
    });
    expect(createSessionCookie).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(asRequest(undefined, "http:", new Error("bad json")));
    expect(response.status).toBe(400);
    expect(createSessionCookie).not.toHaveBeenCalled();
  });

  it("does not mint a dev cookie unless insecure local auth is explicitly enabled", async () => {
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(asRequest({ idToken: "client-token" }));
    expect(response.status).toBe(400);
    expect(createSessionCookie).not.toHaveBeenCalled();
    expect(response.cookies.get(SESSION_COOKIE_NAME_INSECURE)?.value).toBeUndefined();
  });

  it("sets the httpOnly dev cookie on http when insecure local auth is enabled", async () => {
    process.env.ALLOW_INSECURE_DEV_AUTH = "true";
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(asRequest({ idToken: "client-token" }, "http:"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(createSessionCookie).not.toHaveBeenCalled();
    const cookie = response.cookies.get(SESSION_COOKIE_NAME_INSECURE);
    expect(cookie?.value).toBe(DEV_SESSION_COOKIE_VALUE);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("strict");
    expect(cookie?.path).toBe("/");
    expect(response.cookies.get(SESSION_COOKIE_NAME_SECURE)?.value).toBe("");
  });

  it("keeps the dev fallback off in production even if the flag is set", async () => {
    process.env.NODE_ENV = "production";
    process.env.ALLOW_INSECURE_DEV_AUTH = "true";
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(asRequest({ idToken: "client-token" }));
    expect(response.status).toBe(400);
    expect(createSessionCookie).not.toHaveBeenCalled();
  });

  it("stores the Admin session cookie on https and does not keep the insecure name", async () => {
    hasFirebaseAdminConfig.mockReturnValue(true);
    const { POST } = await import("@/app/api/auth/session/route");
    const response = await POST(
      asRequest({ idToken: "client-token" }, "https:")
    );
    expect(response.status).toBe(200);
    expect(createSessionCookie).toHaveBeenCalledWith("client-token", {
      expiresIn: 60 * 60 * 24 * 7 * 1000,
    });
    const cookie = response.cookies.get(SESSION_COOKIE_NAME_SECURE);
    expect(cookie?.value).toBe("admin-session-cookie");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.secure).toBe(true);
    expect(response.cookies.get(SESSION_COOKIE_NAME_INSECURE)?.value).toBe("");
  });
});

describe("DELETE /api/auth/session", () => {
  it("clears both session cookie names", async () => {
    const { DELETE } = await import("@/app/api/auth/session/route");
    const response = await DELETE(asRequest(undefined, "https:"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.cookies.get(SESSION_COOKIE_NAME_SECURE)?.value).toBe("");
    expect(response.cookies.get(SESSION_COOKIE_NAME_INSECURE)?.value).toBe("");
    expect(response.cookies.get(SESSION_COOKIE_NAME_SECURE)?.httpOnly).toBe(true);
    expect(response.cookies.get(SESSION_COOKIE_NAME_SECURE)?.secure).toBe(true);
  });
});

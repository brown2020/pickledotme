#!/usr/bin/env node
/* global process, console, URL, document, fetch, AbortSignal */
// Signed-in UI smoke test against a deployed Vercel preview. Signs in through
// the real /login form (Firebase Auth + /api/auth/session), then checks
// signed-in-only content and the server-action reads behind three protected
// pages, the signed-out redirect, a forged session cookie, and sign-out.
// Read-only: never submits advice or saves scores. It never skips: missing
// E2E_* credentials, a failed sign-in, any 5xx from the preview, or zero
// signed-in checks fail the run. Secrets are never printed.
//
// Usage: PREVIEW_URL=https://... node scripts/preview-ui-smoke.mjs
// Needs: npx playwright-core install --with-deps chromium
import { appendFileSync } from "node:fs";
import { chromium } from "playwright-core";

const base = (process.env.PREVIEW_URL || "").replace(/\/$/, "");
const email = process.env.E2E_EMAIL?.trim() || "";
const password = process.env.E2E_PASSWORD || "";
const missing = ["E2E_EMAIL", "E2E_PASSWORD"].filter((k) => !process.env[k]?.trim());
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
const SESSION_COOKIE = "__Host-pickle-session";
const FORGED = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJwcmV2aWV3LXNtb2tlIn0.forged-signature-preview-smoke";
const TIMEOUT = 30000;
const results = [];
const serverErrors = [];
let failed = false;

const redact = (s) => [email, password, bypass].filter(Boolean).reduce((t, v) => t.split(v).join("[redacted]"), String(s));
function fail(msg) { failed = true; console.error(`FAIL ${redact(msg)}`); }
function finish() {
  for (const e of serverErrors) results.push({ kind: "server", name: "5xx from preview", ok: false, detail: e });
  if (serverErrors.length) fail(`${serverErrors.length} 5xx response(s) from the preview`);
  const signedIn = results.filter((r) => r.kind === "signed-in" && r.ok).length;
  if (signedIn === 0) fail("no signed-in UI checks passed");
  const lines = results.map((r) => redact(`${r.ok ? "PASS" : "FAIL"} ${r.kind} ${r.name}: ${r.detail}`));
  const summary = ["## Preview UI smoke (signed in, real browser)", `Target: ${base || "(none)"}`, `Signed-in UI checks passed: ${signedIn}`, "", ...lines.map((l) => `- ${l}`)].join("\n");
  console.log(summary);
  console.log(`SIGNED_IN_UI_CHECKS_PASSED=${signedIn}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `signed_in=${signedIn}\nresult=${failed ? "failure" : "success"}\n`);
  process.exit(failed ? 1 : 0);
}

async function check(kind, name, fn) {
  try {
    results.push({ kind, name, ok: true, detail: await fn() });
    return true;
  } catch (e) {
    const detail = redact(e?.message || e).split("\n")[0];
    results.push({ kind, name, ok: false, detail });
    fail(`${kind} ${name}: ${detail}`);
    return false;
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }
const pathOf = (u) => { const x = new URL(u, base); return x.pathname + x.search; };

const actions = [];
function watch(page) {
  page.on("response", (r) => {
    if (r.status() >= 500 && r.url().startsWith(base)) serverErrors.push(`${r.request().method()} ${pathOf(r.url())} HTTP ${r.status()}`);
    if (r.request().headers()["next-action"]) actions.push(r);
  });
}

/** Resolves with the next server-action response posted to `pathname`. */
function nextAction(page, pathname) {
  const p = page.waitForResponse((r) => Boolean(r.request().headers()["next-action"]) && new URL(r.url()).pathname === pathname, { timeout: TIMEOUT });
  // Awaited later inside check(); keep an early failure from crashing the run unreported.
  p.catch(() => {});
  return p;
}

/** Every server action the page has posted to `pathname` so far succeeded. */
function assertActionsOk(pathname) {
  const mine = actions.filter((r) => new URL(r.url()).pathname === pathname);
  assert(mine.length > 0, `no server action posted to ${pathname}`);
  for (const r of mine) {
    const type = r.headers()["content-type"] || "";
    assert(r.status() === 200, `server action on ${pathname} returned HTTP ${r.status()}`);
    assert(type.includes("text/x-component"), `server action on ${pathname} returned ${type || "no content-type"}`);
  }
  return `${mine.length} server action(s) HTTP 200`;
}

/** The text is rendered on the page, without ever echoing it in a failure. */
async function bodyHasText(page, text) {
  return page.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), text, { timeout: TIMEOUT }).then(() => true, () => false);
}

if (!base) { fail("PREVIEW_URL is not set"); finish(); }
if (missing.length) { fail(`missing required secrets: ${missing.join(", ")} (set them as GitHub Actions repo secrets)`); finish(); }

const headers = bypass ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "true" } : {};
let browser;
try {
  browser = await chromium.launch();
  const newContext = () => browser.newContext({ baseURL: base, extraHTTPHeaders: headers, viewport: { width: 1280, height: 900 } });

  const anon = await newContext();
  const anonPage = await anon.newPage();
  watch(anonPage);
  await check("signed-out", "/profile redirects to sign-in", async () => {
    await anonPage.goto("/profile");
    await anonPage.waitForURL((u) => u.pathname === "/login", { timeout: TIMEOUT });
    assert(pathOf(anonPage.url()) === "/login?redirect=%2Fprofile", `landed on ${pathOf(anonPage.url())}`);
    await anonPage.getByRole("heading", { name: "Welcome back" }).waitFor({ timeout: TIMEOUT });
    return `-> ${pathOf(anonPage.url())}`;
  });
  await anon.close();

  const ctx = await newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(TIMEOUT);
  watch(page);

  await page.goto("/login?redirect=%2Fprofile");
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  const session = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/session" && r.request().method() === "POST", { timeout: TIMEOUT });
  const scoresAction = nextAction(page, "/profile");
  await page.locator("form button[type=submit]").click();
  const signedIn = await check("setup", "UI sign-in through /login", async () => {
    const res = await session.catch(async () => {
      const alert = await page.getByRole("alert").first().textContent({ timeout: 1000 }).catch(() => null);
      throw new Error(alert ? `sign-in error shown: ${alert}` : "no POST /api/auth/session after submitting the form");
    });
    assert(res.status() === 200, `POST /api/auth/session HTTP ${res.status()}`);
    await page.waitForURL((u) => u.pathname === "/profile", { timeout: TIMEOUT });
    const cookie = (await ctx.cookies()).find((c) => c.name === SESSION_COOKIE);
    assert(cookie?.httpOnly && cookie.secure, `${SESSION_COOKIE} was not set as a secure httpOnly cookie`);
    return `session HTTP ${res.status()}, httpOnly ${SESSION_COOKIE} set, -> /profile`;
  });
  if (!signedIn) finish();

  let captured;
  await check("signed-in", "/profile shows the account and loads its scores", async () => {
    const res = await scoresAction;
    captured = { url: res.url(), headers: res.request().headers(), body: res.request().postData() ?? "" };
    await page.getByText("Game Statistics", { exact: true }).waitFor();
    await page.getByText("Recent Activity", { exact: true }).waitFor();
    const detail = assertActionsOk("/profile");
    assert(await bodyHasText(page, email), "profile does not show the signed-in account email");
    assert(await bodyHasText(page, "Member since"), "profile header is missing");
    await page.getByRole("button", { name: "Sign Out" }).first().waitFor();
    return `${detail} (score history read), account email and Sign Out shown`;
  });

  await check("signed-in", "/games/sequence-pickle loads the leaderboard", async () => {
    const action = nextAction(page, "/games/sequence-pickle");
    await page.goto("/games/sequence-pickle");
    assert(pathOf(page.url()) === "/games/sequence-pickle", `landed on ${pathOf(page.url())}`);
    await action;
    await page.getByText("Leaderboard", { exact: true }).first().waitFor();
    await page.locator("table").or(page.getByText("No scores yet. Be the first to play!")).first().waitFor();
    assert(await page.getByText("Failed to load leaderboard").count() === 0, "leaderboard shows 'Failed to load leaderboard'");
    return `${assertActionsOk("/games/sequence-pickle")} (leaderboard + best-score reads), leaderboard rendered`;
  });

  await check("signed-in", "/pickle shows the advice account and loads history", async () => {
    const action = nextAction(page, "/pickle");
    await page.goto("/pickle");
    assert(pathOf(page.url()) === "/pickle", `landed on ${pathOf(page.url())}`);
    await action;
    await page.getByText("Getting advice as", { exact: true }).waitFor();
    await page.getByRole("navigation", { name: "Advice history" }).waitFor();
    return `${assertActionsOk("/pickle")} (advice history read), advice account banner and history shown`;
  });

  if (captured) {
    // Replay the captured profile scores action outside the browser.
    const actionPath = pathOf(captured.url);
    const replayHeaders = Object.fromEntries(
      ["next-action", "next-router-state-tree", "content-type", "accept"].filter((h) => captured.headers[h]).map((h) => [h, captured.headers[h]]),
    );
    const replay = (cookie) => anonFetch(actionPath, replayHeaders, captured.body, cookie);
    await check("signed-out", `POST ${actionPath} scores action without a session`, async () => {
      const res = await replay();
      assert(res.status === 307 && redirectOf(res) === "/login?redirect=%2Fprofile", `HTTP ${res.status} -> ${redirectOf(res)}`);
      return `HTTP ${res.status} -> ${redirectOf(res)}`;
    });
    await check("signed-out", `POST ${actionPath} scores action with forged ${SESSION_COOKIE}`, async () => {
      const res = await replay(`${SESSION_COOKIE}=${FORGED}`);
      const cleared = res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=;`) && /max-age=0/i.test(c));
      assert(res.status === 307 && redirectOf(res) === "/login?redirect=%2Fprofile", `HTTP ${res.status} -> ${redirectOf(res)}`);
      assert(cleared, "forged session cookie was not cleared");
      return `HTTP ${res.status} -> ${redirectOf(res)}, cookie cleared`;
    });
  }

  await check("signed-out", "Sign Out ends the session and /profile redirects", async () => {
    const del = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/session" && r.request().method() === "DELETE", { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Sign Out" }).first().click();
    const res = await del;
    assert(res.status() === 200, `DELETE /api/auth/session HTTP ${res.status()}`);
    assert(!(await ctx.cookies()).some((c) => c.name === SESSION_COOKIE && c.value), "session cookie still present");
    await page.goto("/profile");
    await page.waitForURL((u) => u.pathname === "/login", { timeout: TIMEOUT });
    return `session HTTP ${res.status()}, -> ${pathOf(page.url())}`;
  });
} catch (e) {
  fail(`error: ${e?.message || e}`);
} finally {
  await browser?.close().catch(() => {});
}
finish();

function redirectOf(res) {
  const l = res.headers.get("location");
  return l ? pathOf(l) : null;
}

function anonFetch(path, extra, body, cookie) {
  const h = { origin: base, referer: `${base}/`, ...headers, ...extra };
  if (cookie) h.cookie = cookie;
  return fetch(base + path, { method: "POST", headers: h, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
}

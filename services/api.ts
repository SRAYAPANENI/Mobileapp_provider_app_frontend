/**
 * Dodorez Pro — API Client
 *
 * Real HTTP calls to the FastAPI backend.
 * - Tokens stored securely via expo-secure-store
 * - Bearer token auto-attached to every authenticated request
 * - Auto-refreshes access token on 401
 * - Consistent error format matches backend: { success, error_code, message }
 *
 * BASE_URL:
 *   Local dev on emulator  → http://10.0.2.2:8000/v1   (Android emulator localhost)
 *   Local dev on simulator → http://localhost:8000/v1   (iOS simulator)
 *   Physical device        → http://<YOUR_LAN_IP>:8000/v1  ← update DEV_LAN_IP below
 *   Production             → https://api.skofy.com/v1
 */

import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { checkNow, reportReachable, setHealthCheck } from '@/services/server-status';
import { queryClient } from '@/services/query-client';
import { isOnlineNow } from '@/services/connection';
import { afterWrite } from '@/services/queries/invalidate';
import { File, Paths } from 'expo-file-system';
import { API_BASE_URL } from './api-config';

// ─── CONFIG ─────────────────────────────────────────────────────────────────
// URL is defined once in api-config.ts — background-location.ts imports the
// same constant so both always stay in sync.
const BASE_URL = API_BASE_URL;

/** A provider's All Jobs feed (jobs they can still apply to), counted. */
export interface InboundSkillCounts {
  total: number;
  skills: { skill_id: string; name: string; count: number }[];
}

// ─── TOKEN STORAGE ───────────────────────────────────────────────────────────
// This app's own names. Both apps used the same ones ('skofy_access_token'
// and so on): where both run inside one host app — an iPhone development
// build or Expo Go — that's a single slot, so signing in to one app replaced
// the other's login. The other app then sent this one's token, was refused
// (403) on every screen, and stayed broken until logging out and in — which
// broke the first app in turn.
const APP_ROLE = 'provider';
const TOKEN_KEY = 'dodorez_provider_access_token';
const REFRESH_KEY = 'dodorez_provider_refresh_token';
const USER_KEY = 'dodorez_provider_user';
// Register verified the number but Create Account hasn't finished yet.
const REGISTERING_KEY = 'dodorez_provider_registering';
// The names both apps shared before: a login there is moved to this app's
// own names once, if it's this app's (adoptSharedLogin).
const SHARED = {
  token: 'skofy_access_token', refresh: 'skofy_refresh_token', user: 'skofy_user', registering: 'skofy_registering',
} as const;

/** "You'll keep $X": this month's figure, and the usual one (a month with no fees yet). */
export interface FeePreview {
  amount: number;
  fee: number;
  you_keep: number;
  standard_fee?: number;
  standard_keep?: number;
}

// iOS keeps a keychain entry shut while the phone is locked unless it says
// otherwise — and this app is woken with the phone locked (a call's VoIP
// push, a notification). Every token read then failed, and a renewal in that
// moment was taken for "signed out". Readable once the phone has been
// unlocked after a restart; never copied to another phone by a backup.
const KEYCHAIN: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// The keychain couldn't be read (iOS: the phone hasn't been unlocked since
// it restarted). Says nothing about the login — it's still there.
const KEYCHAIN_LOCKED: ApiError = {
  success: false,
  error_code: 'KEYCHAIN_LOCKED',
  message: 'Unlock your phone and try again.',
  details: {},
};

async function readSecure(key: string): Promise<string | null> {
  // Start-up may be moving the login to this app's own names
  // (adoptSharedLogin): read in that instant it isn't there, and the app
  // would sign itself out.
  await staleSessionCleared;
  try {
    // Not moved yet (the keychain was shut at start-up): moved now, or this
    // read counts as "can't read yet" — never as signed out.
    await ensureSharedLoginAdopted();
    return await SecureStore.getItemAsync(key);
  } catch {
    throw KEYCHAIN_LOCKED;
  }
}

// Whatever holds this account's data in memory or on the phone registers how
// to forget it; it's forgotten whenever the session is cleared (sign-out,
// deleted account, an ended session), so the next account never sees it.
const signOutForgets = new Set<() => void>();
/** Something Rez is about to do unless stopped (app/domain/countdowns.py). */
export interface Countdown {
  key: string;
  kind: 'OWN_PICK' | 'TEAM_PICK' | 'QUOTE' | 'SWAP' | 'TEAM_JOIN' | 'TEAM_HOURS' | 'HIRE_UNDO';
  ref: string;
  title: string;
  body: string;
  act_at: string;
  route: string;
  button: 'Stop' | 'Undo';
  token: string;
}

export function forgetOnSignOut(forget: () => void): () => void {
  signOutForgets.add(forget);
  return () => { signOutForgets.delete(forget); };
}

export const TokenStore = {
  async setTokens(access: string, refresh: string) {
    signedOutOnPurpose = false;          // a new login (endSession)
    loginGeneration += 1;                // refusals of older logins can't end this one
    await SecureStore.setItemAsync(TOKEN_KEY, access, KEYCHAIN);
    await SecureStore.setItemAsync(REFRESH_KEY, refresh, KEYCHAIN);
  },
  async getAccessToken(): Promise<string | null> {
    return readSecure(TOKEN_KEY);
  },
  async getRefreshToken(): Promise<string | null> {
    return readSecure(REFRESH_KEY);
  },
  async setUser(user: AuthUser) {
    await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user), KEYCHAIN);
  },
  async getUser(): Promise<AuthUser | null> {
    const raw = await readSecure(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  },
  // Verifying the number on Register creates a blank account and signs it in.
  // Until Create Account finishes it isn't a real account — the server's
  // sign-in check agrees — so a launch in between starts over at Login
  // instead of opening the app as a nameless "New User".
  async markRegistering() {
    await SecureStore.setItemAsync(REGISTERING_KEY, '1');
  },
  async finishRegistering() {
    await SecureStore.deleteItemAsync(REGISTERING_KEY);
  },
  async clear() {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    await SecureStore.deleteItemAsync(REFRESH_KEY);
    await SecureStore.deleteItemAsync(USER_KEY);
    await SecureStore.deleteItemAsync(REGISTERING_KEY);
    // Signed out (or a session ended): nothing cached for this account may
    // show to the next one on this phone.
    queryClient.clear();
    signOutForgets.forEach((forget) => { try { forget(); } catch { /* best effort */ } });
  },
};

// ─── STALE SESSION ON REINSTALL ──────────────────────────────────────────────
// iOS Keychain (what SecureStore is backed by) is explicitly NOT cleared when
// an app is deleted — standard platform behavior, not a bug here. Android's
// auto-backup can similarly restore SecureStore's encrypted prefs across a
// reinstall. Either way, a token issued to a before-uninstall install can
// still be sitting in SecureStore after a fresh install, read back by the
// splash screen as "logged in", and then rejected by the backend a moment
// later (session_version mismatch / revoked refresh token) as a "Signed Out"
// the user never actually triggered. The document directory, unlike
// SecureStore/Keychain, IS wiped on uninstall on both platforms, so the
// absence of this marker file is a reliable "this is a fresh install" signal
// regardless of platform-specific token-persistence quirks.
let installMarkerFile: File | null | undefined;
function getInstallMarkerFile(): File | null {
  if (installMarkerFile === undefined) {
    try {
      installMarkerFile = new File(Paths.document, 'install_marker.txt');
    } catch {
      installMarkerFile = null;
    }
  }
  return installMarkerFile;
}

async function clearStaleSessionAfterReinstall(): Promise<void> {
  // First, so an unfinished registration carried over is seen just below.
  // The keychain shut right now: moved on the first read instead (readSecure).
  await ensureSharedLoginAdopted().catch(() => {});
  try {
    // A registration left unfinished last time (see TokenStore.markRegistering).
    if (await SecureStore.getItemAsync(REGISTERING_KEY)) await TokenStore.clear();
    const marker = getInstallMarkerFile();
    if (marker && !marker.exists) {
      await TokenStore.clear();
      marker.write('1');
    }
  } catch {
    // Best-effort — worst case a stale session survives one extra launch
    // and gets caught by the normal "Signed Out" rejection instead.
  }
}

// Kicked off the instant this module is first evaluated — well before any
// component mounts, let alone runs a useEffect — so every independent piece
// of start-up code (the app-config socket, FCM registration, the splash
// screen's own routing decision) can `await` the SAME promise instead of
// each calling the function above on its own timing. They used to:
// whichever one happened to read the stored token first raced this cleanup,
// and on a reinstalled app with a dead pre-uninstall token still sitting in
// Keychain, that race was sometimes lost, surfacing an unprompted
// "Signed Out" right as someone opened Register.
export const staleSessionCleared: Promise<void> = clearStaleSessionAfterReinstall();

// The role a token was issued for, from its payload — not checked here (the
// server does that); only to tell the two apps' logins apart.
function roleOf(token: string | null): string | null {
  try {
    const part = token?.split('.')[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')))?.role ?? null;
  } catch {
    return null;
  }
}

/** A login saved under the names both apps used to share, moved to this
 * app's own — only if it was issued to this app. The customer app's is left
 * where it is, for that app to take; this one then opens at Login, once.
 * Written before the old copy is removed, so nothing is lost if it stops
 * half way. Throws while the keychain is shut. */
async function adoptSharedLogin(): Promise<void> {
  if (await SecureStore.getItemAsync(REFRESH_KEY)) return;
  const refresh = await SecureStore.getItemAsync(SHARED.refresh);
  if (!refresh) return;
  const access = await SecureStore.getItemAsync(SHARED.token);
  const user = await SecureStore.getItemAsync(SHARED.user);
  let role = roleOf(access);
  if (!role && user) {
    try { role = JSON.parse(user)?.role ?? null; } catch { role = null; }
  }
  if (role !== APP_ROLE) return;
  const registering = await SecureStore.getItemAsync(SHARED.registering);
  if (access) await SecureStore.setItemAsync(TOKEN_KEY, access, KEYCHAIN);
  if (user) await SecureStore.setItemAsync(USER_KEY, user, KEYCHAIN);
  if (registering) await SecureStore.setItemAsync(REGISTERING_KEY, '1');
  // Last: its presence is what says "moved" (the check at the top).
  await SecureStore.setItemAsync(REFRESH_KEY, refresh, KEYCHAIN);
  for (const key of Object.values(SHARED)) await SecureStore.deleteItemAsync(key);
}

// Once per run: requests starting together share the one move in progress;
// a keychain still shut (it threw) is tried again on the next read.
let sharedLoginChecked = false;
let sharedLoginMove: Promise<void> | null = null;
async function ensureSharedLoginAdopted(): Promise<void> {
  if (sharedLoginChecked) return;
  sharedLoginMove ??= adoptSharedLogin()
    .then(() => { sharedLoginChecked = true; })
    .finally(() => { sharedLoginMove = null; });
  await sharedLoginMove;
}

// The stored login, for deciding where the app opens. Woken with the phone
// locked after a restart, the keychain can't be read yet: this waits until
// the app is in front and asks again, instead of failing — which left the
// splash screen standing for good.
export async function storedAccessToken(): Promise<string | null> {
  await staleSessionCleared;
  for (;;) {
    try {
      return await TokenStore.getAccessToken();
    } catch {
      await new Promise<void>(resolve => {
        const retry = setTimeout(done, 2_000);
        const sub = AppState.addEventListener('change', state => { if (state === 'active') done(); });
        function done() { clearTimeout(retry); sub.remove(); resolve(); }
      });
    }
  }
}

// ─── TYPES ───────────────────────────────────────────────────────────────────
export interface AuthUser {
  user_id: string;
  role: 'provider';
  is_new_user: boolean;
  // True whenever this phone's Provider profile was just created — true for
  // a brand-new account, but ALSO true for an existing account (registered
  // as a Customer) that's now getting a Provider profile added for the
  // first time (dual-role support, same identity/phone). Screens deciding
  // whether to route into profile-completion should key off this, not
  // is_new_user — is_new_user alone can't distinguish those two cases.
  is_new_role: boolean;
  profile_complete: boolean;
  /** Logging in just cancelled a deletion they'd asked for. */
  account_restored?: boolean;
}

/** What to tell the person when a call failed: the server's own words when
 * it gave a reason (an ApiError — "You have a booked job with this skill"),
 * else `fallback`. Screens show this, not a fixed "Something went wrong",
 * so the reason isn't lost (docs/ERROR_HANDLING.md). */
export function errorText(err: unknown, fallback: string): string {
  const e = err as { error_code?: unknown; message?: unknown } | null;
  return e && typeof e === 'object' && typeof e.error_code === 'string' && typeof e.message === 'string' && e.message
    ? e.message : fallback;
}

export interface ApiError {
  success: false;
  error_code: string;
  message: string;
  details: Record<string, any>;
  /** Which request it was, for support to find in the server's logs. */
  request_id?: string;
}

export interface HCIScore {
  overall: number;
  confidence: number;
  dimensions: {
    trust: number;
    skill: number;
    reliability: number;
    efficiency: number;
    emotional_intelligence: number;
    adaptability: number;
    network_capital: number;
    learning_velocity: number;
    civic_signal: number;
  };
  band: 'LEGENDARY' | 'MASTER' | 'EXPERT' | 'PROFICIENT' | 'DEVELOPING';
}

// ─── CORE REQUEST ────────────────────────────────────────────────────────────
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;
let _onSessionExpired: (() => void) | null = null;
// A screen that fires several parallel fetches on mount can 401 all of them
// at once — _refreshAccessToken() itself is deduped (isRefreshing/
// refreshPromise), but every one of those callers still independently hits
// this same fallback once the shared refresh comes back empty, each firing
// _onSessionExpired?.() again. Harmless when that was just a silent
// router.replace(), but it now also shows an Alert — and Alert.alert() calls
// stack instead of no-op, so a burst of these could show the "Signed Out"
// message 2-3 times in a row. Reset the moment any request next succeeds
// (the user logged back in and is making happy-path calls again), so a
// later, genuinely new session-death still surfaces the alert.
let sessionExpiredNotified = false;

export function setSessionExpiredHandler(fn: () => void): void {
  _onSessionExpired = fn;
  if (sessionEndPending) {
    sessionEndPending = false;
    fn();
  }
}

// The session is over (the server refused to renew it): forget the tokens and
// tell the app once — the "Signed Out" message, then the login screen. Every
// path that finds a dead session ends here, so none leaves the app looking
// signed in with nothing loading. Ended before the app registered its handler
// (during start-up): told as soon as it does.
let sessionEndPending = false;
// Set by logout, cleared by the next login (TokenStore.setTokens).
let signedOutOnPurpose = false;
// Which login this is: one more on every sign-in (TokenStore.setTokens). A
// request remembers the login it was sent under, and a refusal ends that
// login only. A screen that asked a moment before the person signed in got
// its refusal a moment after — and, where the keychain is slow, that refusal
// wiped the brand-new login ("Signed out" right after signing in).
let loginGeneration = 0;

/** Ends the session if the login a refusal was about is still the current one. */
async function endSessionFor(generation: number): Promise<boolean> {
  if (generation !== loginGeneration) return false;
  await endSession();
  return true;
}

/**
 * A 401 for a request sent as login `generation` with `sentToken`: ask again
 * as a newer login if they've signed in since, renew this one, or end it.
 * A request sent signed out is refused for that, with no session to end.
 */
async function afterRefusal<T>(
  generation: number,
  sentToken: string | null,
  again: (token: string, ofLogin: number) => Promise<T>,
): Promise<T> {
  const signedInSince = async (): Promise<string | null> =>
    generation !== loginGeneration ? TokenStore.getAccessToken() : null;
  const newer = await signedInSince();
  if (newer) return again(newer, loginGeneration);
  if (!sentToken) throw NOT_SIGNED_IN;
  const newToken = await _refreshAccessToken();
  if (newToken) return again(newToken, generation);
  // Refresh refused → signed out (unless they've signed in again since)
  if (await endSessionFor(generation)) {
    throw { success: false, error_code: 'SESSION_EXPIRED', message: 'Please log in again.' } as ApiError;
  }
  const current = await signedInSince();
  if (current) return again(current, loginGeneration);
  throw NOT_SIGNED_IN;
}

async function endSession(): Promise<void> {
  await TokenStore.clear();
  // They logged out themselves: a request still in flight then being refused
  // is expected — never a "Signed out" message on the login screen.
  if (signedOutOnPurpose) return;
  if (sessionExpiredNotified) return;
  sessionExpiredNotified = true;
  if (_onSessionExpired) _onSessionExpired();
  else sessionEndPending = true;
}


// fetch has no timeout of its own: on a dead connection a call can hang for
// minutes with the button spinning. Every call gets a limit; uploads (photos,
// videos) get a longer one.
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;

// The server (or the proxy in front of it) answering that the server is down.
const GATEWAY_DOWN = new Set([502, 503, 504]);

// While unreachable, services/server-status.ts asks /health every few seconds.
setHealthCheck(async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${BASE_URL}/health`, { signal: controller.signal, headers: { 'ngrok-skip-browser-warning': 'true' } });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
});

// A read that got no answer is asked once more after a moment before the app
// says "Can't reach Dodorez": a short drop on the phone's connection, or the
// server restarting, used to show the banner at once. Only reads: a write
// that got no answer may still have reached the server, so it's never repeated
// here. A timeout isn't repeated either — it has already waited long enough.
const RETRY_READ_AFTER_MS = 2_000;

type Attempt =
  | { response: Response; down: boolean }
  | { error: ApiError; timedOut: boolean };

async function attempt(url: string, init: RequestInit, ms: number): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    // Any answer means the server is there; a proxy's gateway error means it
    // isn't (services/server-status.ts — the "Can't reach Dodorez" banner).
    // Our API's own 502/503 (payments, the assistant or SMS unavailable)
    // come as JSON, from a server that's up, so they don't count.
    const fromApi = (response.headers.get('content-type') ?? '').includes('application/json');
    // A tunnel to a local backend (ngrok) answers with its own error when the
    // backend behind it is down or the tunnel is over its limit.
    const tunnelDown = !!response.headers.get('ngrok-error-code');
    return { response, down: tunnelDown || (!fromApi && GATEWAY_DOWN.has(response.status)) };
  } catch {
    const timedOut = controller.signal.aborted;
    return {
      timedOut,
      error: {
        success: false,
        error_code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: timedOut
          ? 'This is taking too long. Please check your connection and try again.'
          : "Couldn't reach the server. Please check your connection and try again.",
      } as ApiError,
    };
  } finally {
    clearTimeout(timer);
  }
}

function worthRetrying(result: Attempt, init: RequestInit): boolean {
  const read = !init.method || init.method.toUpperCase() === 'GET';
  if (!read) return false;
  return 'response' in result ? result.down : !result.timedOut;
}

async function timedFetch(url: string, init: RequestInit, ms = REQUEST_TIMEOUT_MS): Promise<Response> {
  let result = await attempt(url, init, ms);
  if (worthRetrying(result, init)) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_READ_AFTER_MS));
    result = await attempt(url, init, ms);
  }
  if ('response' in result) {
    reportReachable(!result.down);
    return result.response;
  }
  // Offline: the phone's fault, not the server's — the banner says offline.
  // Online: one request that got no answer (slow, or the signal dropped) isn't
  // proof the server is down — ask /health before saying "Can't reach Dodorez".
  if (isOnlineNow()) void checkNow();
  throw result.error;
}

/** A local time with its UTC offset ("2026-12-14T00:00:00-06:00"): the server
 * reads the start of the provider's own day, not UTC's. */
function localIso(d: Date): string {
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
    + `${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`;
}

async function request<T = any>(
  endpoint: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const { skipAuth = false, ...fetchOptions } = options;
  if (pendingServerLogout && endpoint.startsWith('/auth/')) await pendingServerLogout;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': 'true',
    ...((fetchOptions.headers as Record<string, string>) || {}),
  };

  const generation = loginGeneration;
  let sentToken: string | null = null;
  if (!skipAuth) {
    sentToken = await TokenStore.getAccessToken();
    if (sentToken) {
      headers['Authorization'] = `Bearer ${sentToken}`;
    }
  }

  // A photo sent inside the JSON (ID proof, profile picture) is an upload too.
  const limit = typeof fetchOptions.body === 'string' && fetchOptions.body.length > 200_000
    ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
  const response = await timedFetch(`${BASE_URL}${endpoint}`, {
    ...fetchOptions,
    headers,
  }, limit);

  // Auto-refresh on 401
  if (response.status === 401 && !skipAuth) {
    return afterRefusal<T>(generation, sentToken, async (token, ofLogin) => {
      headers['Authorization'] = `Bearer ${token}`;
      const retried = await timedFetch(`${BASE_URL}${endpoint}`, { ...fetchOptions, headers }, limit);
      await endSessionIfRefused(retried, ofLogin);
      const retriedResult = await _parseResponse<T>(retried);
      afterWrite(endpoint, fetchOptions.method);
      return retriedResult;
    });
  }

  if (response.ok) {
    sessionExpiredNotified = false;
  }

  const result = await _parseResponse<T>(response);
  // A write refreshes the cached reads it changes (services/queries/invalidate.ts).
  afterWrite(endpoint, fetchOptions.method);
  return result;
}

// A token renewed a moment ago and still refused: the login is over. Left
// alone, the app looked signed in while every screen failed to load, and only
// logging out and in again got out of it. Only the token's own refusals
// count — a wrong password is a 401 too.
const SESSION_REFUSED = new Set(['INVALID_TOKEN', 'TOKEN_REVOKED']);
async function endSessionIfRefused(response: Response, generation: number): Promise<void> {
  if (response.status !== 401) return;
  const body = await response.clone().json().catch(() => null);
  if (!SESSION_REFUSED.has(body?.error_code)) return;
  if (await endSessionFor(generation)) {
    throw { success: false, error_code: 'SESSION_EXPIRED', message: 'Please log in again.' } as ApiError;
  }
}

/** Not signed in any more, or never was: stop retrying and leave it to the login screen. */
export function isSignedOutError(err: any): boolean {
  return err?.error_code === 'SESSION_EXPIRED' || err?.error_code === 'NOT_SIGNED_IN';
}

// Asked while signed out (a screen still open behind the login screen): not
// "Signed out" — there was no session to end.
const NOT_SIGNED_IN: ApiError = {
  success: false,
  error_code: 'NOT_SIGNED_IN',
  message: 'Please log in.',
  details: {},
};

async function _parseResponse<T>(response: Response): Promise<T> {
  let json: any;
  try {
    json = await response.json();
  } catch {
    // The server didn't return valid JSON at all — most often a proxy/
    // tunnel's own error page (e.g. ngrok's branded HTML page when the
    // tunnel is down or over its bandwidth cap) instead of our API's JSON
    // error shape. Unguarded, response.json() throws a raw SyntaxError
    // ("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON") straight
    // into whatever alert the caller shows — exactly the kind of internals
    // leaking into the UI this was meant to stop.
    throw {
      success: false,
      error_code: 'INVALID_RESPONSE',
      message: "Couldn't reach the server. Please check your connection and try again.",
    } as ApiError;
  }
  if (!response.ok) {
    // Our side broke (a 500): the message says so, with a short reference
    // the person can quote to support — the server's logs carry the full ID.
    if (json?.error_code === 'INTERNAL_ERROR' && typeof json.request_id === 'string') {
      json.message = `${json.message} (Ref: ${json.request_id.slice(0, 8)})`;
    }
    throw json as ApiError;
  }
  // Backend wraps all responses in { success: true, data: ... }
  return json.data !== undefined ? json.data : json;
}

/**
 * Multipart file upload — used for video proofs, which are too large to
 * practically send as base64-encoded JSON. Do NOT set Content-Type manually;
 * fetch sets the multipart boundary automatically when given a FormData body.
 */
async function requestMultipart<T = any>(endpoint: string, formData: FormData): Promise<T> {
  const headers: Record<string, string> = {};
  const generation = loginGeneration;
  const token = await TokenStore.getAccessToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await timedFetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers,
    body: formData,
  }, UPLOAD_TIMEOUT_MS);

  if (response.status === 401) {
    return afterRefusal<T>(generation, token, async (fresh, ofLogin) => {
      headers['Authorization'] = `Bearer ${fresh}`;
      const retried = await timedFetch(`${BASE_URL}${endpoint}`, { method: 'POST', headers, body: formData }, UPLOAD_TIMEOUT_MS);
      await endSessionIfRefused(retried, ofLogin);
      return _parseResponse<T>(retried);
    });
  }

  return _parseResponse<T>(response);
}

async function _refreshAccessToken(): Promise<string | null> {
  if (isRefreshing) return refreshPromise;
  isRefreshing = true;
  refreshPromise = (async () => {
    try {
      const refreshToken = await TokenStore.getRefreshToken();
      if (!refreshToken) return null;
      const response = await timedFetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      // Only a refusal ends the session. A server error (a 502 mid-deploy)
      // says nothing about the token, so it's thrown as "couldn't reach the
      // server" and the user stays signed in.
      if (response.status >= 500) {
        throw {
          success: false,
          error_code: 'NETWORK_ERROR',
          message: "Couldn't reach the server. Please check your connection and try again.",
        } as ApiError;
      }
      if (!response.ok) return null;
      const json = await response.json();
      const newToken: string = json.data?.access_token;
      // The backend now rotates the refresh token on every use (consumes
      // the one just presented, issues a fresh one) — this MUST be stored
      // in place of the old one, or the next refresh attempt replays an
      // already-rotated-away token, which the backend now treats as a
      // stolen-token signal and revokes every session for this role.
      const newRefreshToken: string | undefined = json.data?.refresh_token;
      if (newToken) {
        await SecureStore.setItemAsync(TOKEN_KEY, newToken, KEYCHAIN);
      }
      if (newRefreshToken) {
        await SecureStore.setItemAsync(REFRESH_KEY, newRefreshToken, KEYCHAIN);
      }
      return newToken ?? null;
    } catch (err: any) {
      // No answer (offline, timed out) isn't a refusal either: keep the
      // tokens. Nor is a keychain that's shut, or one that wouldn't take the
      // renewed pair: the server hands it over again when the old refresh
      // token comes back (app/domain/refresh_reuse.py).
      if (['TIMEOUT', 'NETWORK_ERROR', 'KEYCHAIN_LOCKED'].includes(err?.error_code)) throw err;
      if (!err?.error_code) throw KEYCHAIN_LOCKED;
      return null;
    } finally {
      isRefreshing = false;
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

// ─── LOGOUT ON THE SERVER ────────────────────────────────────────────────────
// After this phone has signed out: the server revokes the login and forgets
// this phone's push tokens. With the tokens captured before they were
// cleared, so nothing here can sign anyone in again or show "Signed out".
// An access token past its 15 minutes is renewed first, or the server would
// refuse the logout and the login would live on there. Best effort: offline,
// the phone is signed out all the same, and it deleted its own push token.
// The server's logout revokes every login for the role, so one still on its
// way could end a login made after it: signing in (any /auth/ call) waits
// for it first — normally well under a second, at most its two timeouts.
let pendingServerLogout: Promise<void> | null = null;

async function _logoutOnServer(access: string | null, refresh: string | null, body: object): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' };
  try {
    let token = access;
    if ((!token || _expiresWithin(token, 30)) && refresh) {
      const renewed = await timedFetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST', headers, body: JSON.stringify({ refresh_token: refresh }),
      }, 10_000);
      if (renewed.ok) token = (await renewed.json())?.data?.access_token ?? token;
    }
    if (!token) return;
    await timedFetch(`${BASE_URL}/auth/logout`, {
      method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    }, 10_000);
  } catch {
    // Offline or refused: signed out on this phone regardless.
  }
}

// ─── TOKEN FOR LIVE CONNECTIONS ──────────────────────────────────────────────
// request() refreshes on a 401, but a WebSocket gets no 401 — the server just
// closes it (4401) when the token in the auth message has expired (access
// tokens live 15 minutes). Screens that opened their socket with the stored,
// expired token silently lost live chat and calls: offers were never
// delivered and nothing rang. Every socket gets its token from here.
export async function getFreshAccessToken(): Promise<string | null> {
  const generation = loginGeneration;
  const token = await TokenStore.getAccessToken();
  if (token && !_expiresWithin(token, 60)) return token;
  // Never signed in on this phone at all (a fresh install, or signed out):
  // no refresh token to try, and nothing to call "Signed out" on — a socket
  // started unconditionally at root mount (app-config, calls) used to reach
  // this with literally no session and still trigger the session-expired
  // alert, which read as a lie to someone who'd never logged in.
  if (!(await TokenStore.getRefreshToken())) return null;
  try {
    const fresh = await _refreshAccessToken();
    if (fresh) return fresh;
    // Refused: the session is over — signed out, not left half-working
    // (unless they signed in again meanwhile: then that login is the answer).
    if (await endSessionFor(generation)) return null;
    return TokenStore.getAccessToken();
  } catch {
    // Offline: hand back the stored token; the socket just retries later.
    return token;
  }
}

function _expiresWithin(token: string, seconds: number): boolean {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof exp !== 'number' || exp * 1000 - Date.now() < seconds * 1000;
  } catch {
    return true;
  }
}

// ─── API SURFACE ─────────────────────────────────────────────────────────────
/** A voice call on a support ticket (backend: app/services/support_call_service.py). */
/** A customer who wants you on a schedule (§13). */
export interface Series {
  id: string; title: string; customer_name: string | null; provider_name: string | null;
  cadence: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'; next_at: string;
  status: 'PROPOSED' | 'ACTIVE' | 'PAUSED' | 'ENDED' | 'DECLINED';
}

/** A customer's guarantee claim on your work (§12). */
export interface GuaranteeClaim {
  id: string; job_id: string; job_title: string; description: string; photo_urls: string[];
  status: 'OPEN' | 'FIX_OFFERED' | 'FIXED' | 'REFUNDED' | 'DECLINED';
  provider_responded_at: string | null; decision_note: string | null;
}

/** Your prices per hour / day / night, and hosting at your place
 * (docs/JOB_SHAPE_DESIGN.md phase 4). */
/** TRIP_BASE / TRIP_MILE: a Pickup & Delivery fare — base + per mile × the trip's miles. */
/** TRUNK_MILE / VAN_MILE: a big load's own price per mile (optional, never below TRIP_MILE). */
export interface ProviderRate { skill_id: string; skill_name: string; unit: 'HOUR' | 'DAY' | 'NIGHT' | 'WEEK' | 'MONTH' | 'VISIT' | 'FIXED' | 'TRIP_BASE' | 'TRIP_MILE' | 'TRIP_BOX' | 'TRIP_TRUNK' | 'TRIP_VAN' | 'TRUNK_MILE' | 'VAN_MILE' | 'TRIP_WAIT' | 'TRIP_BUY'; amount: number }
export type PetKind = 'DOG' | 'CAT' | 'BIRD' | 'SMALL_PET' | 'REPTILE' | 'FISH' | 'OTHER';
export type DogSize = 'SMALL' | 'MEDIUM' | 'LARGE' | 'GIANT';
export type ItemSize = 'SMALL' | 'MEDIUM' | 'LARGE' | 'BULKY';
/** What you take in at your place (skofy-backend/app/domain/care_sheet.py):
 * customers coming to you at all, pets and items — each with its own limit. */
export interface HostingPrefs {
  on: boolean;
  capacity: number;
  pets: { on: boolean; kinds?: PetKind[]; max_dog_size?: DogSize; capacity?: number; provides_food?: boolean };
  items: { on: boolean; capacity?: number; max_size?: ItemSize };
}
export interface Hosting {
  hosts_at_home: boolean; host_capacity: number; base_address: string | null;
  base_lat: number | null; base_lng: number | null; rates: ProviderRate[];
  hosting_prefs: HostingPrefs;
  /** Waiting on a delivery, as the server sets it (skofy-backend app/domain/trip_wait.py). */
  trip_wait?: WaitRules;
  /** What a provider may buy for customers up to (skofy-backend app/domain/pickup.py). */
  trip_buy?: { min: number; max: number };
  /** Car-trunk (LARGE) and van-size (BULKY) trips also need a checked vehicle. */
  vehicle_room?: VehicleRoom;
}
export interface WaitRules { free_minutes: number; max_minutes: number }

// ── Vehicles (skofy-backend app/domain/vehicles.py, docs/VEHICLES_DESIGN.md) ──
export type VehicleType = 'CAR' | 'SUV' | 'MINIVAN' | 'PICKUP_TRUCK' | 'CARGO_VAN' | 'BOX_TRUCK';
export type VehicleStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
export type VehicleDocumentKind = 'REGISTRATION' | 'INSURANCE';
export interface VehicleDocument {
  id: string; kind: VehicleDocumentKind; status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  expires_on: string; issuer: string | null; number: string | null; review_note: string | null;
  /** Approved and ending within the reminder window. */
  ends_soon: boolean;
}
export interface Vehicle {
  id: string; vehicle_type: VehicleType; type_label: string; make: string; model: string; year: number;
  colour: string; plate: string | null; plate_state: string; front_photo_url: string | null;
  cargo_photo_url: string | null; status: VehicleStatus; review_note: string | null;
  /** "White Ford Transit · cargo van" */
  description: string;
  /** The sizes it carries once it counts: 'LARGE' (car trunk), 'BULKY' (van). */
  carries: ('LARGE' | 'BULKY')[];
  /** It counts right now — and if not, what's missing, in words. */
  usable: boolean; missing: string[];
  documents: VehicleDocument[];
}
/** Per size needing a vehicle: can they take it now, once one is approved, or not without one. */
export type VehicleRoom = Record<'LARGE' | 'BULKY', { status: 'READY' | 'PENDING' | 'NONE'; vehicle: string | null; needs: string }>;
export interface MyVehicles {
  vehicles: Vehicle[]; max_vehicles: number; insurance_required: boolean; room: VehicleRoom;
}
export interface PickedFile { uri: string; name: string; mimeType: string }
export interface NewVehicle {
  vehicle_type: VehicleType; make: string; model: string; year: string; colour: string; plate: string;
  plate_state: string; registration_expires_on: string;
  front_photo: PickedFile; cargo_photo: PickedFile; registration: PickedFile;
}
export interface NewVehicleDocument {
  kind: VehicleDocumentKind; expires_on: string; issuer?: string; number?: string; file: PickedFile;
}

/** The hand-over photos and every update, for a pet or home in your care. */
export interface CareRecord {
  handover_at: string | null;
  handover_photos: { url: string; taken_at: string }[];
  updates: { id: string; note: string | null; photo_urls: string[]; created_at: string }[];
}

/** A business provider (docs/BUSINESS_PROVIDERS_DESIGN.md). */
export type BusinessStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
export type BusinessDocumentKind = 'GENERAL_LIABILITY' | 'WORKERS_COMP' | 'LICENCE';
export interface BusinessDocument {
  id: string; kind: BusinessDocumentKind; file_url: string; issuer: string | null; number: string | null;
  coverage_limit: number | null; trade: string | null; issuing_state: string | null; expires_on: string | null;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'EXPIRED'; review_note: string | null;
}
export interface Business {
  id: string; name: string; legal_name: string; entity_type: 'LLC' | 'CORPORATION' | 'PARTNERSHIP' | 'SOLE_PROPRIETOR';
  state: string; email: string | null; phone: string | null; status: BusinessStatus;
  /** Whether its members may also work for themselves. */
  /** Its logo, shown to customers on its applications and jobs. */
  logo_url?: string | null;
  review_note: string | null; connect_onboarding_status: string;
  documents: BusinessDocument[]; ready_for_on_site_work: boolean; missing: string[];
  /** Owner-set badge on the provider-side "Businesses near you" list
   *  (docs/BUSINESS_DISCOVERY_DESIGN.md) — never a gate on who can ask. */
  open_to_join_requests: boolean;
}
/** Work hours with an employer (docs/EMPLOYER_PARTNERS_DESIGN.md): the same
 * hours on each day, in the member's time zone. Inside them, jobs come through
 * the business; outside them, the member works for themselves. */
export interface WorkHours {
  /** ISO weekdays: 1 is Monday, 7 is Sunday. */
  days: number[];
  /** "09:00"; end up to "24:00", after the start. */
  start: string; end: string;
  /** An IANA time zone, like "America/Chicago". */
  tz: string;
}
/** An offer of hours waiting for the other side. */
export interface HoursOffer {
  hours: WorkHours; label: string;
  /** Who sent it — the other side answers. */
  from: 'BUSINESS' | 'MEMBER';
  sent_at: string | null;
  /** A change lapses unanswered after a week; an invite's offer doesn't. */
  lapses_at: string | null;
}
export interface HoursView {
  /** The agreed hours; null on an invite. */
  agreed: WorkHours | null; agreed_label: string | null;
  /** Whether right now is in their hours: jobs come through the business. */
  for_business_now: boolean;
  offer: HoursOffer | null;
}
export interface MyBusiness {
  enabled: boolean; business: Business | null; role: 'OWNER' | 'DISPATCHER' | 'WORKER' | null;
  /** A member's work hours, and any change waiting; null as the owner. */
  hours?: HoursView | null;
  /** Asked to leave: the day they go (sooner if released). */
  leave_at?: string | null;
  /** General liability required for on-site work, in dollars. */
  min_liability: number;
}
export interface BusinessProfileInput {
  name: string; legal_name: string; entity_type: Business['entity_type']; state: string; email?: string; phone?: string;
}
export type MemberRole = 'OWNER' | 'DISPATCHER' | 'WORKER';
export interface TeamMember {
  id: string; provider_id: string | null; name: string | null; phone: string | null; role: MemberRole;
  status: 'INVITED' | 'ACTIVE'; joined_at: string | null; is_identity_verified: boolean | null;
  /** Their work hours and any offer waiting; null for the owner. */
  hours?: HoursView | null;
  /** Asked to leave: the day they go. */
  leave_at?: string | null;
  background_check_status: 'NOT_STARTED' | 'PENDING' | 'CLEAR' | 'CONSIDER' | 'FAILED' | null;
  /** Who started this row — you inviting them, or them asking to join
   *  (docs/BUSINESS_DISCOVERY_DESIGN.md). Only changes how it reads while INVITED. */
  requested_by: 'BUSINESS' | 'MEMBER';
  /** What Team Rez makes of what they sent, for the owner; null when it isn't looking. */
  rez?: RezAnswer | null;
}
/** Team Rez on a request to join or a member's new hours (docs/AI_PROVIDER_AGENT_DESIGN.md §12). */
export interface RezAnswer {
  member_id: string;
  kind: 'JOIN' | 'HOURS';
  fits: boolean;
  /** What isn't met, in plain words; empty when it fits. */
  reasons: string[];
  /** QUEUED: it accepts at act_at unless stopped. LEFT: stopped, or it couldn't — `note` says. */
  status: 'OPEN' | 'QUEUED' | 'LEFT';
  act_at: string | null;
  note: string | null;
}
/** Who may join and which hours are fine, as the owner set them. */
export interface TeamHiringRules {
  join_on: boolean; join_alone: boolean;
  hours_on: boolean; hours_alone: boolean;
  trades: string[];
  /** 0: any. */
  min_rating: number; min_jobs: number;
  hours: WorkHours | null;
  min_weekly_hours: number;
  max_adds: number;
  /** Trades the team works in, to choose from. */
  team_trades: string[];
}
export interface CheckCharge {
  id: string; name: string; amount: number; free: boolean; status: 'PENDING' | 'DUE' | 'DEDUCTED' | 'WAIVED'; created_at: string;
}
export interface Team { members: TeamMember[]; free_checks_left: number; check_cost: number; check_charges: CheckCharge[] }
/** Someone asking to join, as the owner decides on them — their work on
 * Dodorez, never their phone or email (those come with joining). */
export interface JoinRequestProfile {
  member_id: string; name: string | null; profile_image_url: string | null; bio: string | null;
  years_experience: number; city: string | null; member_since: string | null; requested_at: string | null;
  avg_rating: number; review_count: number;
  ratings: { skill: number | null; punctuality: number | null; behaviour: number | null; communication: number | null };
  jobs_completed: number; jobs_cancelled: number; no_show_count: number;
  is_identity_verified: boolean; background_check_status: TeamMember['background_check_status'];
  /** Their strongest skills (verified first, highest level first) — at most
   * a dozen; the totals and trades below say the rest. */
  skills: { name: string; profession: string; is_verified: boolean; skill_o_meter: number }[];
  skills_total: number; skills_verified: number;
  /** Each trade with how many of its skills are verified, most proven first. */
  trades: { name: string; total: number; verified: number }[];
  hours: HoursView;
  rez?: RezAnswer | null;
}
/** A provider asked to join, not answered yet. */
export const isJoinRequest = (m: TeamMember) => m.status === 'INVITED' && m.requested_by === 'MEMBER';
/** A request the owner has to answer — not one where they offered other
 * hours and it's now waiting on the provider. */
export const awaitsOwner = (m: TeamMember) => isJoinRequest(m) && m.hours?.offer?.from !== 'BUSINESS';
export interface BusinessInvite {
  id: string; business_id: string; business_name: string; role: MemberRole; invited_by: string | null;
  /** The location notice to read and accept before joining. */
  notice: string;
  /** No clear background check yet: they authorise one (this disclosure) before joining. */
  needs_check: boolean; check_disclosure: string | null;
  /** The hours on offer (null from an app before work hours: all the time). */
  offer: HoursOffer | null;
  /** Whose turn: theirs, or the business's after they sent other hours back. */
  waiting_on: 'YOU' | 'BUSINESS';
  /** MEMBER: this is their own request to join, not an invite from the
   *  business — only changes the card's wording (docs/BUSINESS_DISCOVERY_DESIGN.md). */
  requested_by: 'BUSINESS' | 'MEMBER';
}
/** A business found on "Businesses near you" (docs/BUSINESS_DISCOVERY_DESIGN.md §1). */
export interface NearbyBusiness {
  id: string; name: string; logo_url: string | null; open_to_join_requests: boolean; created_at: string;
  /** Null on its page when either location isn't known. */
  distance_km: number | null; team_size: number;
  /** Its record as a business (docs/BUSINESS_DISCOVERY_DESIGN.md) — totals, never its people. */
  jobs_completed: number;
  /** Null until a customer has reviewed its work: "New on Dodorez". */
  avg_rating: number | null; review_count: number;
  /** In-date general liability cover at Dodorez's minimum. */
  insured: boolean;
  /** Its kinds of work, from its jobs first, then its team's skills. */
  trades: string[];
  owner_name: string | null; owner_photo: string | null; owner_rating: number; owner_jobs_completed: number;
  /** Already tied to them — an invite, a request, or membership. Null: free to ask. */
  my_status: 'INVITED' | 'ACTIVE' | null;
  my_requested_by: 'BUSINESS' | 'MEMBER' | null;
  my_member_id: string | null;
  /** Read and accepted before asking — joining is straight away once they accept. */
  notice: string;
  /** No clear background check yet: they authorise one (this disclosure) before asking. */
  needs_check: boolean; check_disclosure: string | null;
}
/** One business's page: the same, with more kinds of work and its approved trade licences. */
export interface BusinessProfile extends NearbyBusiness {
  licences: string[];
  /** On another team, or running a business: why they can't ask (null: they can). */
  cannot_ask?: string | null;
}
/** The business's jobs (docs/BUSINESS_PROVIDERS_DESIGN.md §3). */
export interface TeamOpenJob {
  job_id: string; title: string; description: string; urgency: string; scheduled_at: string | null; created_at: string;
  venue: string; pricing_unit: string; lat: number | null; lng: number | null;
  /** Members the job reached — the business can name anyone able to do it. */
  reached_member_ids: string[]; applied: boolean;
  /** Who our waiting application names, and whether they've been booked for that time since. */
  applied_worker_id?: string | null; applied_worker_booked?: boolean;
  /** They've left the team since; and changes by choice still allowed. */
  applied_worker_left?: boolean; person_changes_left?: number;
  /** The business withdrew its application: it can't apply again, unless the time changes. */
  withdrawn?: boolean;
  /** The customer turned the business down, whoever it named. */
  rejected?: boolean;
}
export interface TeamActiveJob {
  job_id: string; title: string; status: string; scheduled_at: string | null; created_at?: string; hired_at: string | null;
  navigation_started_at: string | null; arrived_at: string | null; checked_in_at: string | null;
  worker_id: string | null; worker_name: string | null; customer_name: string | null;
  venue?: string | null;
}
/** An online job's meeting (skofy-backend app/services/meeting_service.py):
 * the link, and the short address that opens it in a laptop's browser. */
export interface MeetingInfo {
  url: string;
  code: string;
  /** Null when the server has no public address set — no "on a computer" then. */
  short_link: string | null;
  set_by: 'customer' | 'provider' | null;
}
export interface BusinessBoard {
  open: TeamOpenJob[];
  active: TeamActiveJob[];
  /** Paused from new jobs after giving up several. */
  paused_until?: string | null;
  /** Jobs given up, and members' no-shows, lateness, backing out or fault on the business's jobs. */
  given_up?: { created_at: string; job_title: string | null; by_name: string | null; reason?: string }[];
  given_up_limit?: number;
}
/** The open jobs the business's lists show. One it withdrew from or was
 * turned down for (it can't apply now) is left out; job details still gets
 * it from the board, to say so. */
export const listedTeamJobs = (board: BusinessBoard | null | undefined): TeamOpenJob[] =>
  board?.open.filter((j) => !j.withdrawn && !j.rejected) ?? [];
/** Whoever our application names can't do it now: someone else is needed (not counted). */
export const needsSomeoneElse = (j: TeamOpenJob): boolean => !!(j.applied_worker_booked || j.applied_worker_left);
/** Listed jobs the business hasn't applied for yet — the counts on the tabs. */
export const newTeamJobCount = (board: BusinessBoard | null | undefined): number =>
  listedTeamJobs(board).filter((j) => !j.applied).length;
export interface TeamPosition {
  job_id: string; title: string; status: string; worker_id: string; worker_name: string | null;
  lat: number; lng: number; heading: number | null; job_lat: number | null; job_lng: number | null;
}
export interface BusinessJobDetail {
  job_id: string; title: string; status: string; customer_id: string; customer_name: string | null;
  scheduled_at: string | null; worker_id: string | null; worker_name: string | null; address: string | null;
  venue?: string | null;
  timeline: { step: string; actor_role: string; actor_name: string | null; created_at: string; evidence: any }[];
  /** Left in the member's care: the hand-over photos and updates (null until handed over). */
  care_record?: CareRecord | null;
}
export interface BusinessEarnings {
  total_earned: number; pending: number; jobs_paid_out: number; owed_to_dodorez: number;
  payouts: { job_id: string; job_title: string; purpose: string; provider_amount: number; recovered_amount: number;
    released_at: string; worker_name: string | null }[];
  /** Each member who earned this month has their own cap: monthly_cap = that cap × cap_seats. */
  fees: { month: string; fees_paid: number; monthly_cap: number; cap_seats?: number; rules?: { after_cap_percent: number } };
}
export interface BusinessDocumentInput {
  kind: BusinessDocumentKind; file: { uri: string; name: string; mimeType: string };
  issuer: string; number: string; coverage_limit?: string; trade?: string; issuing_state?: string; expires_on?: string;
}

/** Work asked to be added mid-job (§11). */
export interface ExtraWork {
  amount: number; description: string;
  status: 'PROPOSED' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'PAID';
}

/** A quote before it's sent (docs/MONEY_RULES_DESIGN.md §1–2). */
export interface QuotePreview {
  amount: number; visit_credit: number; customer_pays: number; fee: number; you_keep: number; max_deposit_percent: number;
}

/** A strike — for a provider, asking a customer to pay outside the app (§10). */
export interface StrikeView {
  id: string; reason: string; job_id: string | null; note: string; created_at: string; expires_at: string;
  active: boolean; appealed_at: string | null; revoked_at: string | null; revoke_note: string | null;
  can_appeal: boolean; cannot_appeal_reason: string | null;
}

export interface SupportCallView {
  id: string;
  ticket_id: string;
  subject: string | null;
  status: 'RINGING' | 'ACTIVE' | 'ENDED' | 'MISSED' | 'DECLINED' | 'CANCELLED';
  /** 'user' = this person called; 'agent' = support called them. */
  started_by: 'user' | 'agent';
  agent_name: string;
  answered_at: string | null;
  duration_seconds: number | null;
}

export interface SupportCallStatus {
  can_call: boolean;
  /** Why they can't call right now (closed, nobody has the ticket yet, agent away). */
  reason: string | null;
  agent_name: string | null;
  live_call: SupportCallView | null;
}

export interface RTCIceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Deleting the account (docs/ACCOUNT_DELETION_DESIGN.md). */
export interface AccountDeletionStatus {
  deletion_due_at: string | null;
  /** What has to be finished first — empty when it can be deleted now. */
  blockers: string[];
  grace_days: number;
}

/** Remote app configuration, set from the admin portal (app_config router) —
 * logo, maintenance mode, feature-module toggles, and Terms & Conditions. */
export interface AppConfig {
  logo_url: string | null;
  maintenance: { enabled: boolean; message: string | null; until: string | null; scheduled_at: string | null };
  modules: Record<string, boolean>;
  terms: { version: number; content: string; updated_at: string; needs_review?: boolean };
  version?: {
    android: { min_version: string | null; latest_version: string | null; store_url: string | null };
    ios: { min_version: string | null; latest_version: string | null; store_url: string | null };
  };
}

/** GET /jobs/{id}/customer-trip — the customer on their way to your place. */
export interface CustomerTrip {
  /** Still a trip to make: booked, before check-in, or to collect. */
  travelling: boolean;
  /** Sharing right now (figures from the last ~30 seconds). */
  sharing: boolean;
  customer_name: string | null;
  seconds_ago?: number;
  lat?: number;
  lng?: number;
  heading?: number | null;
  eta_min?: number | null;
  distance_mi?: number | null;
  dest_lat: number | null;
  dest_lng: number | null;
  route?: string | null;
  route_mins?: number | null;
  /** Their directions said 0 min left: they're at your place. */
  arrived?: boolean;
  /** Call and chat: only the provider doing the job (not a business's owner watching). */
  can_contact?: boolean;
}


// ── The provider's own agent, "Rez" (docs/AI_PROVIDER_AGENT_DESIGN.md) ──────
export interface ProviderAgentSettings {
  enabled: boolean;
  name: string;
  custom_name: boolean;
  /** They own a business whose Team Rez is on: its name. Team Rez handles the
   * jobs reaching them; their own Rez keeps to requests sent to them by name. */
  team_takes?: string | null;
  wishes: string | null;
  reply_notes: string | null;
  /** Their own limit; null = their preferred radius (preferred_radius_km). */
  max_km: number | null;
  preferred_radius_km: number | null;
  min_notice_hours: number;
  /** Skills it watches; empty = all of theirs. */
  skill_ids: string[];
  skills: { id: string; name: string }[];
  /** Switched on for everyone by Dodorez. */
  available: boolean;
  /** Job picks and reply drafts, each on or off under `enabled`. */
  picks_on: boolean;
  drafts_on: boolean;
  /** Quiet hours, minutes after their midnight: no pushes then, one summary after. */
  quiet_from: number | null;
  quiet_to: number | null;
  timezone: string | null;
  /** "Pause for today": set while it lasts, else null. */
  paused_until: string | null;
}

export interface ProviderAgentPick {
  job_id: string;
  title: string;
  skill_name: string;
  /** A customer asked them directly: they answer it either way. */
  direct: boolean;
  /** SKIP only on a direct request: why it may not suit them. */
  verdict: 'APPLY' | 'SKIP';
  why: string;
  /** A note for the customer it wrote — theirs to change before applying. */
  note: string | null;
  scheduled_at: string | null;
  urgency: string | null;
  online: boolean;
  city: string | null;
  distance_km: number | null;
  created_at: string;
  /** QUEUED: hands-off, it applies (or takes the request) at act_at unless stopped. */
  status?: 'OPEN' | 'QUEUED';
  act_at?: string | null;
}

export interface ProviderAgentJobView {
  verdict: 'APPLY' | 'SKIP';
  why: string;
  note: string | null;
  direct: boolean;
  status: 'OPEN' | 'QUEUED' | 'APPLIED' | 'DECLINED' | 'DISMISSED' | 'CLOSED';
  act_at?: string | null;
  /** It applied for them, hands-off. */
  by_rez?: boolean;
}

/** What Rez may do alone (docs/AI_PROVIDER_AGENT_DESIGN.md §7–§8). */
export interface AgentHandsOff {
  on: boolean;
  auto_apply: boolean;
  /** A person's own direct requests that fit their day; never a team's. */
  auto_accept_direct: boolean;
  auto_reply: boolean;
  daily_applies: number;
  /** Quotes it may send alone sit inside this range; no max: it never sends alone. */
  quote_min: number | null;
  quote_max: number | null;
  /** Counter-offers at or above this share of the quote are accepted. */
  counter_floor_percent: number;
}

export interface ProviderHandsOff extends AgentHandsOff {
  /** Switched on by Dodorez (PROVIDER_AGENT_AUTONOMY_ENABLED). */
  available: boolean;
  /** A starting range from their past jobs or jobs nearby — shown, never saved by itself. */
  suggested: { quote_min: number; quote_max: number; from: string } | null;
}

/** GET /jobs/{id}/provider-cancel-preview. */
/** A booking that's over (skofy-backend BookedHistoryItem). RELEASED: they
 * were booked, then it stopped being theirs. */
export interface BookedHistoryItem {
  job_id: string;
  title: string;
  outcome: 'COMPLETED' | 'CANCELLED' | 'DISPUTED' | 'EXPIRED' | 'RELEASED';
  scheduled_at: string;
  ends_at: string | null;
  customer_name: string | null;
  business_name: string | null;
  final_amount: number | null;
  note: string | null;
  overall_rating: number | null;
}

export interface ProviderCancelPreview {
  counts: boolean;
  /** It would pause them from new jobs (or make their pause longer). */
  pauses: boolean;
  count: number | null;
  limit: number | null;
  text: string;
}

export interface AgentQuoteDraft {
  amount: number;
  materials: { name: string; quantity: number; unit_cost: number }[];
  notes: string | null;
  why: string;
  status: 'DRAFT' | 'QUEUED' | 'STOPPED';
  /** QUEUED: sent at this time unless stopped. */
  send_at: string | null;
  /** Why it waits for them instead of sending alone. */
  asked_why: string | null;
  range_low: number | null;
  range_high: number | null;
  /** What to call it: their own Rez's name, or "Team Rez" on a team's job. */
  name?: string;
}

export interface AgentOutcome {
  job_id: string;
  title: string;
  skill_name: string;
  worker_name?: string | null;
  applied_at: string;
  result: 'WAITING' | 'HIRED' | 'OTHER_HIRED' | 'TURNED_DOWN' | 'WITHDRAWN' | 'NOBODY_HIRED';
  headline: string;
  by_rez: boolean;
  rez_suggested: boolean;
  rez_why: string | null;
  quote_status: string | null;
  reasons: { code: string; text: string }[];
}

export interface AgentOutcomes {
  summary: { applied: number; hired: number; lost: number; quotes_rejected: number };
  tips: { reason: string; times: number; out_of: number; text: string }[];
  applications: AgentOutcome[];
}

/** Team Rez: a business's agent (owner sets it up, dispatchers use it). */
export interface TeamAgentSettings {
  enabled: boolean;
  wishes: string | null;
  reply_notes: string | null;
  max_km: number | null;
  min_notice_hours: number;
  hands_off: AgentHandsOff;
  hands_off_available: boolean;
  is_owner: boolean;
  /** A starting quote range from the team's past jobs or jobs nearby — offered, never saved by itself. */
  suggested: { quote_min: number; quote_max: number; from: string } | null;
  /** Missing from a server before it (§12): the section stays hidden. */
  hiring?: TeamHiringRules;
}

/** The member on a hired team job can't any more: who Team Rez would send instead. */
export interface TeamAgentSwap {
  job_id: string;
  title: string;
  scheduled_at: string | null;
  city: string | null;
  from_worker_id: string;
  from_name: string;
  /** Null: nobody else on the team is free for it. */
  to_worker_id: string | null;
  to_name: string | null;
  why: string;
  /** The job came back to the owner when its member left: it's waiting for someone, not swapping the owner out. */
  held_by_owner: boolean;
  status: 'OPEN' | 'QUEUED' | 'NOBODY';
  act_at: string | null;
}

export interface TeamAgentPick {
  job_id: string;
  title: string;
  skill_name: string;
  worker_id: string | null;
  worker_name: string | null;
  why: string;
  note: string | null;
  status: 'OPEN' | 'QUEUED';
  act_at: string | null;
  scheduled_at: string | null;
  city: string | null;
  created_at: string;
}

export interface ProviderDayStop {
  job_id: string;
  title: string;
  status: string;
  starts_at: string | null;
  online: boolean;
  city: string | null;
  drive_minutes: number;
  leave_by: string | null;
  /** Can't get there from the job before in time. */
  tight: boolean;
  tight_minutes: number;
}

export interface ProviderAgentDraft { message_id: string; text: string }

export const SkoFyApi = {
  account: {
    deletionStatus: async (): Promise<AccountDeletionStatus> => request('/account/deletion') as any,
    /** Texts a code to the number they log in with. */
    sendDeletionCode: async (): Promise<{ sent_to: string; mock_otp?: string | null }> =>
      request('/account/deletion/code', { method: 'POST' }) as any,
    deleteAccount: async (code: string): Promise<{ deletion_due_at: string; message: string }> =>
      request('/account/deletion', { method: 'POST', body: JSON.stringify({ code }) }) as any,
  },

  // ── Remote app configuration (admin portal) ─────────────────────────────
  // Works logged out (maintenance gating at launch) and logged in (the
  // "terms updated" banner, via terms.needs_review) — request() already
  // attaches a bearer token whenever one exists.
  appConfig: {
    get: async (): Promise<AppConfig> => request('/app-config?app=provider'),
    /** Explicit consent — the checkbox + Accept button on /terms. */
    acceptTerms: async (): Promise<{ accepted_version: number }> =>
      request('/app-config/provider/terms-accept', { method: 'POST' }),
    /** The live line an admin save broadcasts "app_config_changed" on
     * (app/api/v1/ws.py) — same {type:'auth', token} first message as
     * chat.getSocketUrl; the app is derived from the token's role, not a URL
     * param. Signed-in only, same as every other job/support socket here. */
    getSocketUrl: (): string => `${BASE_URL.replace(/^http/, 'ws')}/ws/app-config`,
  },

  // ── Auth ──────────────────────────────────────────────────────────────────
  auth: {
    /** Is this phone still the signed-in one? A 401 here runs the normal
     * "Signed Out" flow (the account signed in on another phone). */
    checkSession: async (): Promise<{ active: boolean }> => request('/auth/session'),
    /**
     * Send OTP to phone number.
     * In dev mode (OTP_MOCK_MODE=true on backend) returns mock_otp: "123456".
     */
    // purpose: the server sends a code only if this number is (login) or
    // isn't yet (register) registered in this app — NO_ACCOUNT,
    // OTHER_ROLE_ONLY or ALREADY_REGISTERED otherwise.
    // email (register only): checked with the phone before any code is sent.
    sendOTP: async (phone: string, purpose?: 'login' | 'register'): Promise<{ message: string; expires_in_seconds: number; mock_otp?: string }> => {
      const normalised = phone.startsWith('+') ? phone : `+${phone.replace(/[\s\-\(\)\.]/g, '')}`;
      return request('/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: normalised, role: 'provider', purpose }),
        skipAuth: true,
      });
    },

    /** Register form: is this email free for me? Needs the signed-in session. */
    checkEmail: async (email: string): Promise<{ available: boolean }> =>
      request('/auth/email-check', { method: 'POST', body: JSON.stringify({ email }) }),

    /**
     * Verify OTP. Returns tokens + user info.
     * Automatically stores tokens and user in SecureStore.
     */
    // purpose: same check sendOTP's own purpose already ran — re-enforced
    // here too (not just trusted from that earlier call) so this endpoint
    // doesn't silently auto-create/auto-add-a-role for a phone this screen
    // never actually intended to register. Optional for the same backward-
    // compatibility reason sendOTP's is.
    verifyOTP: async (phone: string, otp: string, purpose?: 'login' | 'register'): Promise<AuthUser> => {
      const normalised = phone.startsWith('+') ? phone : `+${phone.replace(/[\s\-\(\)\.]/g, '')}`;
      const data = await request<{
        tokens: { access_token: string; refresh_token: string };
        user_id: string;
        role: string;
        is_new_user: boolean;
        is_new_role: boolean;
        profile_complete: boolean;
        account_restored?: boolean;
      }>('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: normalised, otp, role: 'provider', purpose }),
        skipAuth: true,
      });
      // Defensive only — the backend already grants exactly the role
      // requested (or auto-adds a Provider profile to an existing
      // Customer-only account and returns 'provider' either way), so this
      // should never actually fire. Kept as a safety net in case the
      // contract ever changes.
      if (data.role !== 'provider') {
        throw { success: false, error_code: 'WRONG_APP', message: 'This number is registered as a Customer account. Please use the Dodorez Customer app.' } as ApiError;
      }
      await TokenStore.setTokens(data.tokens.access_token, data.tokens.refresh_token);
      const user: AuthUser = {
        user_id: data.user_id,
        role: 'provider',
        is_new_user: data.is_new_user,
        is_new_role: data.is_new_role,
        profile_complete: data.profile_complete,
        account_restored: !!data.account_restored,
      };
      await TokenStore.setUser(user);
      return user;
    },

    /** Set or update password for the logged-in provider. currentPassword is
     * required when actually changing an existing password (not needed for
     * first-time setup, e.g. right after registration). */
    /** A real password change revokes the calling session's own token
     * server-side (along with every other device's, as a security measure)
     * and returns a fresh pair in its place — stored here so the user isn't
     * immediately bounced to "Signed Out" by the very change they just made. */
    setPassword: async (password: string, currentPassword?: string) => {
      const data = await request<{
        message: string;
        tokens?: { access_token: string; refresh_token: string };
      }>('/auth/set-password', {
        method: 'POST',
        body: JSON.stringify({ password, current_password: currentPassword }),
      });
      if (data.tokens) {
        await TokenStore.setTokens(data.tokens.access_token, data.tokens.refresh_token);
      }
      return data;
    },

    /**
     * Forgot password, step 1 — separate from sendOTP (shared with login/
     * registration) because this one confirms an account exists before
     * sending anything, rather than silently allowing "no account yet"
     * the way first-time signup needs to.
     */
    sendResetOTP: async (phone: string): Promise<{ message: string; expires_in_seconds: number; mock_otp?: string }> => {
      const normalised = phone.startsWith('+1') ? phone : `+1${phone.replace(/[\s\-\(\)\.]/g, '')}`;
      return request('/auth/send-reset-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: normalised, role: 'provider' }),
        skipAuth: true,
      });
    },

    /**
     * Forgot password, step 2: no auth required — the freshly-sent OTP
     * stands in for the current password. Send it with sendResetOTP
     * first, then submit the code and the new password together here.
     */
    resetPassword: async (phone: string, otp: string, newPassword: string) => {
      const normalised = phone.startsWith('+1') ? phone : `+1${phone.replace(/[\s\-\(\)\.]/g, '')}`;
      return request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ phone: normalised, otp, role: 'provider', new_password: newPassword }),
        skipAuth: true,
      });
    },

    /** Login with phone number OR email + password. Stores tokens on success. */
    loginWithPassword: async (identifier: string, password: string): Promise<AuthUser> => {
      const isEmail = identifier.includes('@');
      const normalised = isEmail
        ? identifier.trim().toLowerCase()
        : (identifier.startsWith('+') ? identifier : `+${identifier.replace(/[\s\-\(\)\.]/g, '')}`);
      const data = await request<{
        tokens: { access_token: string; refresh_token: string };
        user_id: string;
        role: string;
        is_new_user: boolean;
        is_new_role: boolean;
        profile_complete: boolean;
        account_restored?: boolean;
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: normalised, password, role: 'provider' }),
        skipAuth: true,
      });
      if (data.role !== 'provider') {
        throw { success: false, error_code: 'WRONG_APP', message: 'This number is registered as a Customer account. Please use the Dodorez Customer app.' } as ApiError;
      }
      await TokenStore.setTokens(data.tokens.access_token, data.tokens.refresh_token);
      const user: AuthUser = {
        user_id: data.user_id,
        role: 'provider',
        is_new_user: data.is_new_user,
        is_new_role: data.is_new_role,
        profile_complete: data.profile_complete,
        account_restored: !!data.account_restored,
      };
      await TokenStore.setUser(user);
      return user;
    },

    /** Complete provider profile after first login. */
    updateProfile: async (data: {
      name: string;
      first_name?: string;
      middle_name?: string;
      last_name?: string;
      email?: string;
      bio?: string;
      years_experience?: number;
      city?: string;
      state?: string;
      zip_code?: string;
      lat?: number;
      lng?: number;
    }) => request('/auth/profile/provider', { method: 'POST', body: JSON.stringify(data) }),

    /** Register FCM push token for this device. */
    registerFCMToken: async (token: string, platform: 'IOS' | 'ANDROID') =>
      request('/auth/fcm-token', {
        method: 'POST',
        body: JSON.stringify({ token, platform }),
      }),

    /** fcmToken/voipToken: this device's own push token(s), so the backend
     * can delete exactly the rows this app instance registered — a
     * logged-out device that keeps its token registered keeps receiving
     * calls/notifications for the account indefinitely. Best-effort: if
     * fetching them fails, logout still proceeds. */
    /** Signs out at once on this phone — the login is gone before anything
     * else, so a dead connection can never hold someone in. The server is
     * told in the background (_logoutOnServer). */
    logout: async (fcmToken?: string, voipToken?: string) => {
      const access = await TokenStore.getAccessToken().catch(() => null);
      const refresh = await TokenStore.getRefreshToken().catch(() => null);
      signedOutOnPurpose = true;
      await TokenStore.clear();
      pendingServerLogout = _logoutOnServer(access, refresh, { fcm_token: fcmToken, voip_token: voipToken })
        .finally(() => { pendingServerLogout = null; });
    },
  },

  // ── Provider Profile & Availability ────────────────────────────────────────
  provider: {
    getProfile: async () =>
      request('/providers/me'),

    updateProfile: async (data: {
      name?: string;
      first_name?: string;
      middle_name?: string;
      last_name?: string;
      email?: string;
      bio?: string;
      years_experience?: number;
      city?: string;
      id_number?: string;
    }) => request('/providers/me', { method: 'PATCH', body: JSON.stringify(data) }),

    setAvailability: async (isAvailable: boolean) =>
      request('/providers/me/availability', {
        method: 'PATCH',
        body: JSON.stringify({ is_available: isAvailable }),
      }),

    setRates: async (visitingFee: number, hourlyRate: number | null) =>
      request('/providers/me/rates', {
        method: 'PATCH',
        body: JSON.stringify({ visiting_fee: visitingFee, hourly_rate: hourlyRate }),
      }),

    suggestRates: async (): Promise<{
      visiting_fee: number;
      hourly_rate: number;
      based_on: 'market_average' | 'category_default';
      sample_size: number;
    }> => request('/providers/me/rates/suggest'),

    /** Customers who've booked this provider more than once, most-booked
     * first — Repeat Customers dashboard feature. */
    getRepeatCustomers: async (): Promise<Array<{
      customer_id: string;
      name: string;
      profile_image_url: string | null;
      avg_payment_rating: number | null;
      avg_behaviour_rating: number | null;
      avg_negotiation_rating: number | null;
      avg_environment_rating: number | null;
      jobs_with_you_count: number;
    }>> => request('/providers/me/repeat-customers'),

    /** This provider's full completed-job history with one specific repeat
     * customer, both review directions attached. */
    getCustomerJobHistory: async (customerId: string): Promise<Array<{
      job_id: string;
      title: string;
      completed_at: string | null;
      final_amount: number | null;
      review_overall_rating: number | null;
      review_skill_rating: number | null;
      review_punctuality_rating: number | null;
      review_behaviour_rating: number | null;
      review_communication_rating: number | null;
      review_comment: string | null;
      customer_review_overall_rating: number | null;
      customer_review_behaviour_rating: number | null;
      customer_review_negotiation_rating: number | null;
      customer_review_payment_rating: number | null;
      customer_review_environment_rating: number | null;
      customer_review_comment: string | null;
    }>> => request(`/providers/me/repeat-customers/${customerId}/jobs`),

    updateLocation: async (lat: number, lng: number) =>
      request('/providers/me/location', {
        method: 'PATCH',
        body: JSON.stringify({ lat, lng }),
      }),

    uploadProfileImage: async (base64: string, mimeType: string) =>
      request('/providers/me/profile-image', {
        method: 'POST',
        body: JSON.stringify({ image_base64: base64, mime_type: mimeType }),
      }),

    /** This month's fees against the cap, the rules, and any fixed plan (Fair Cap). */
    getFees: async (): Promise<{
      month: string; fees_paid: number; monthly_cap: number; remaining_before_free: number;
      fixed_plan: { to_month: string; monthly_price: number } | null; fixed_plan_price: number;
      rules: { first_rate_percent: number; above_rate_percent: number; band: number; job_cap: number; monthly_cap: number; after_cap_percent: number };
    }> => request('/fees/me'),

    /** A quote before it's sent: the visiting fee that counts toward it, what you keep, what may be paid at the start. */
    quotePreview: async (jobId: string, amount: number, partsTotal: number): Promise<QuotePreview> =>
      request(`/fees/me/quote-preview?job_id=${jobId}&amount=${amount}&parts_total=${partsTotal}`),

    /** "You'll keep $X" for an amount, with what's already been paid on the job and this month. */
    previewFee: async (amount: number, jobId?: string): Promise<FeePreview> =>
      request(`/fees/me/preview?amount=${amount}${jobId ? `&job_id=${jobId}` : ''}`),

    /** Your side of an open dispute, with photos. */
    addDisputeStatement: async (jobId: string, body: string, photos: { uri: string; mimeType: string }[]) => {
      const form = new FormData();
      form.append('body', body);
      photos.forEach((p, i) => {
        const ext = p.mimeType.split('/')[1] || 'jpg';
        form.append('photos', { uri: p.uri, name: `statement-${i}.${ext}`, type: p.mimeType } as any);
      });
      return requestMultipart(`/disputes/jobs/${jobId}/statements`, form);
    },

    getEarnings: async (): Promise<{
      total_earned: number;
      pending: number;
      jobs_paid_out: number;
      recent_payouts: Array<{
        job_id: string; job_title: string; amount: number; paid_at: string | null;
        purpose?: string | null; recovered?: number; arrives_by?: string | null;
        /** Shopping: the receipt paid back — not earnings. */
        paid_back?: number;
      }>;
      /** Still owed toward a chargeback, taken from the next payouts (§12). */
      recovery_owed?: number;
      payout_days?: number;
    }> => request('/providers/me/earnings'),

    /** Stripe's own hosted Express dashboard — real bank details + payout history. */
    getConnectDashboardLink: async (): Promise<{ url: string }> =>
      request('/providers/me/connect-dashboard-link', { method: 'POST' }),

    /** Upload an ID proof, work proof, or skill proof image/video. */
    addDocument: async (data: {
      doc_type: 'ID_PROOF' | 'WORK_PROOF' | 'SKILL_PROOF' | 'TRADE_LICENSE';
      image_base64: string;
      mime_type: string;
      skill_name?: string;
      description?: string;
    }) => request('/providers/me/documents', { method: 'POST', body: JSON.stringify(data) }),

    getDocuments: async (docType?: 'ID_PROOF' | 'WORK_PROOF' | 'SKILL_PROOF' | 'TRADE_LICENSE'): Promise<Array<{
      id: string;
      doc_type: string;
      media_url: string;
      media_type: 'IMAGE' | 'VIDEO';
      skill_name?: string;
      description?: string;
      created_at: string;
    }>> => request(`/providers/me/documents${docType ? `?doc_type=${docType}` : ''}`),

    deleteDocument: async (docId: string) =>
      request(`/providers/me/documents/${docId}`, { method: 'DELETE' }),

    /**
     * Upload a document (typically a video proof) directly from a local file URI.
     * Use this instead of addDocument() when base64 isn't available (e.g. videos —
     * the image picker doesn't base64-encode video assets).
     */
    addDocumentFile: async (data: {
      fileUri: string;
      mimeType: string;
      doc_type: 'ID_PROOF' | 'WORK_PROOF' | 'SKILL_PROOF' | 'TRADE_LICENSE';
      skill_name?: string;
      description?: string;
    }) => {
      const form = new FormData();
      const ext = data.mimeType.split('/')[1] || 'mp4';
      form.append('file', { uri: data.fileUri, name: `upload.${ext}`, type: data.mimeType } as any);
      form.append('doc_type', data.doc_type);
      if (data.skill_name) form.append('skill_name', data.skill_name);
      if (data.description) form.append('description', data.description);
      return requestMultipart('/providers/me/documents/upload', form);
    },

    /** Add an availability time slot (date: YYYY-MM-DD, times: HH:MM 24h). */
    addSlot: async (data: { date: string; start_time: string; end_time: string }): Promise<{
      id: string; date: string; start_time: string; end_time: string;
    }> => request('/providers/me/slots', { method: 'POST', body: JSON.stringify(data) }),

    getSlots: async (): Promise<Array<{ id: string; date: string; start_time: string; end_time: string }>> =>
      request('/providers/me/slots'),

    deleteSlot: async (slotId: string) =>
      request(`/providers/me/slots/${slotId}`, { method: 'DELETE' }),

    /** Hosted Stripe Connect Express onboarding link — open with expo-web-browser. */
    getConnectOnboardingLink: async (): Promise<{ url: string }> =>
      request('/providers/me/connect-onboarding-link', { method: 'POST' }),

    getConnectStatus: async (): Promise<{
      connect_onboarding_status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETE' | 'RESTRICTED';
      charges_enabled: boolean;
      payouts_enabled: boolean;
    }> => request('/providers/me/connect-status'),
  },

  // ── Skills (Provider can add skills and take tests) ──────────────────────
  skills: {
    professions: async (): Promise<string[]> => request('/skills/professions'),

    list: async (profession?: string) =>
      request(`/skills${profession ? `?profession=${encodeURIComponent(profession)}` : ''}`),

    getMySkills: async () =>
      request('/providers/me/skills'),

    /** Their unverified skills, each with the open jobs near them needing it —
     * what passing its test would let them apply for. */
    waitingJobs: async (): Promise<{ skills: { skill_id: string; name: string; waiting: number }[]; total: number }> =>
      request('/providers/me/skill-tests/waiting') as any,

    /** Every skill's test status in one request: { [skill_id]: eligibility }. */
    getAllTestEligibility: async (): Promise<Record<string, any>> =>
      request('/skills/test/eligibility'),

    /** Skills the provider gets "New job" alerts for — [] = every job. */
    getJobAlerts: async (): Promise<{ skill_ids: string[] }> =>
      request('/providers/me/job-alerts'),

    setJobAlerts: async (skillIds: string[]): Promise<{ skill_ids: string[] }> =>
      request('/providers/me/job-alerts', {
        method: 'PUT',
        body: JSON.stringify({ skill_ids: skillIds }),
      }),

    addSkill: async (skillId: string) =>
      request('/providers/me/skills', {
        method: 'POST',
        body: JSON.stringify({ skill_id: skillId }),
      }),

    addSkillsByName: async (skills: { name: string; profession: string }[]) =>
      request('/providers/me/skills-by-name', {
        method: 'POST',
        body: JSON.stringify({ skills }),
      }),

    removeSkill: async (skillId: string) =>
      request(`/providers/me/skills/${skillId}`, { method: 'DELETE' }),

    // Gated on identity verification (DL/govt ID), not a skill test —
    // anyone can physically pick up and drop off; the risk being managed
    // is trust, not competency.
    setPickupDropoffEnabled: async (enabled: boolean) =>
      request('/providers/me/pickup-dropoff', {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),

    /** Whether this provider can take a test for this skill right now. */
    getTestEligibility: async (skillId: string): Promise<{
      eligible: boolean;
      reason: string;
      jobs_completed: number;
      jobs_required: number;
      retry_after_minutes?: number | null;
    }> => request(`/skills/${skillId}/test/eligibility`),

    /**
     * The skill test's question on screen (docs/SKILL_VERIFICATION_DESIGN.md).
     * Without a session: resumes the test still open for this skill, or
     * starts one — starting it counts as an attempt.
     */
    getTestQuestion: async (skillId: string, sessionId?: string, consent = false, lang?: 'en' | 'es'): Promise<SkillTestQuestion> => {
      // The phone it's taken on: the reviewer sees it with what the phone reported.
      const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? `platform=${Platform.OS}` : '';
      const q = [sessionId ? `session_id=${encodeURIComponent(sessionId)}` : '', consent ? 'consent=true' : '',
        lang ? `lang=${lang}` : '', sessionId ? '' : platform].filter(Boolean).join('&');
      return request(`/skills/${skillId}/test/question${q ? `?${q}` : ''}`);
    },

    /** Whether this skill's test can start now; if not, it's being prepared — ask again in a few seconds. */
    prepareTest: async (skillId: string, lang: 'en' | 'es'): Promise<{ ready: boolean }> =>
      request(`/skills/${skillId}/test/prepare?lang=${lang}`),

    /** A camera test's spoken answer (no recording: nothing was said in time). */
    submitSpokenAnswer: async (skillId: string, sessionId: string, questionNumber: number,
      recording: { uri: string; mimeType: string } | null): Promise<SkillTestAnswer> => {
      const form = new FormData();
      form.append('session_id', sessionId);
      form.append('question_number', String(questionNumber));
      if (recording) form.append('audio', { uri: recording.uri, name: 'answer.m4a', type: recording.mimeType } as any);
      return requestMultipart(`/skills/${skillId}/test/spoken`, form);
    },

    /** A camera test's photo: the face at the start (FACE_START), or one during it. */
    uploadTestPhoto: async (skillId: string, sessionId: string, kind: 'FACE_START' | 'PHOTO', uri: string,
      questionNumber?: number): Promise<{ kept: boolean }> => {
      const form = new FormData();
      form.append('session_id', sessionId);
      form.append('kind', kind);
      if (questionNumber != null) form.append('question_number', String(questionNumber));
      form.append('photo', { uri, name: 'photo.jpg', type: 'image/jpeg' } as any);
      return requestMultipart(`/skills/${skillId}/test/photo`, form);
    },

    /** Right or wrong isn't said until the end — only how the answer was counted. */
    submitTestAnswer: async (skillId: string, sessionId: string, answer: string, questionNumber: number): Promise<SkillTestAnswer> =>
      request(`/skills/${skillId}/test/answer`, {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId, answer, question_number: questionNumber }),
      }),

    /** The app was left mid-question (it's lost), or a screenshot was taken. Safe to send twice. */
    reportTestEvent: async (skillId: string, sessionId: string, kind: 'LEFT_APP' | 'SCREENSHOT', questionNumber?: number):
      Promise<{ question_number: number; question_lost: boolean }> =>
      request(`/skills/${skillId}/test/event`, {
        method: 'POST',
        body: JSON.stringify({
          session_id: sessionId, kind, question_number: questionNumber ?? null,
          platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null,
        }),
      }),

    /** Closed before the end: an attempt, failed. */
    abandonTest: async (skillId: string, sessionId: string): Promise<{ abandoned: boolean }> =>
      request(`/skills/${skillId}/test/abandon`, { method: 'POST', body: JSON.stringify({ session_id: sessionId }) }),
  },

  // ── Jobs (Provider view) ──────────────────────────────────────────────────
  jobs: {
    /**
     * Jobs that the Distribution Agent has sent to this provider.
     * These are inbound notifications awaiting a bid.
     */
    getInbound: async (opts: {
      /** Only jobs needing this skill — those already applied to come regardless. */
      skillId?: string | null;
      limit?: number;
      /** The next page: after the last job shown — its created_at exactly as
       * the server sent it (a JS Date would round it and skip or repeat one). */
      after?: { created_at: string; id: string };
    } = {}) => {
      const q = new URLSearchParams();
      if (opts.skillId) q.set('skill_id', opts.skillId);
      if (opts.limit) q.set('limit', String(opts.limit));
      if (opts.after) { q.set('before_created_at', opts.after.created_at); q.set('before_id', opts.after.id); }
      const query = q.toString();
      return request(`/jobs/inbound${query ? `?${query}` : ''}`);
    },

    /** The All Jobs feed counted, in all and per skill — for the filter chips. */
    getInboundSkillCounts: async (): Promise<InboundSkillCounts> =>
      request('/jobs/inbound/skill-counts'),

    getActive: async () =>
      request('/jobs/active'),

    /** A location shared (WhatsApp, Google Maps), pasted as a link: its pin
     * and, when the link names it, the place (`name`); or — with no pin — the
     * place's name to search for. services/location-link.ts uses it. */
    resolveLocationLink: async (link: string): Promise<{ lat: number | null; lng: number | null; query: string | null; name?: string | null }> =>
      request('/jobs/pickup-location-link', { method: 'POST', body: JSON.stringify({ link }) }),

    /** Bookings from `start` until `end` that are over, however each ended. */
    getBookedHistory: async (start: Date, end: Date): Promise<BookedHistoryItem[]> =>
      request(`/jobs/booked-history?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`),

    getHistory: async (page = 1) =>
      request(`/jobs/history?page=${page}`),

    get: async (jobId: string) =>
      request(`/jobs/${jobId}`),

    /** At your place: the customer coming — where they are and what's left,
     * while their in-app directions share it (backend app/domain/host_trip.py). */
    customerTrip: async (jobId: string): Promise<CustomerTrip> =>
      request(`/jobs/${jobId}/customer-trip`),

    /** A fingerprint of the job, one cheap query (server: JobService.job_stamp)
     * — an open job screen polls this and reloads the job only when it changes. */
    stamp: async (jobId: string): Promise<{ stamp: string }> =>
      request(`/jobs/${jobId}/stamp`),
    /** An online job's meeting link (Zoom, Meet, Teams, Webex) — set or replace it. */
    setMeeting: async (jobId: string, url: string): Promise<MeetingInfo> =>
      request(`/jobs/${jobId}/meeting`, { method: 'PUT', body: JSON.stringify({ url }) }),
    clearMeeting: async (jobId: string): Promise<{ message: string }> =>
      request(`/jobs/${jobId}/meeting`, { method: 'DELETE' }),

    /**
     * Apply to a distributed job. Bidding is retired — there's no fee to
     * propose anymore, price is only ever set by the post-inspection
     * invoice (see the inspection/invoice methods below).
     */
    bid: async (jobId: string, message?: string) =>
      request(`/jobs/${jobId}/bid`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      }),

    startNavigation: async (jobId: string) =>
      request(`/jobs/${jobId}/start-navigation`, { method: 'POST' }),

    // Coming earlier than a booked visit's time — the customer must say yes
    // (skofy-backend app/services/early_start_service.py).
    askEarlyStart: async (jobId: string, startAt: Date) =>
      request(`/jobs/${jobId}/early-start`, { method: 'POST', body: JSON.stringify({ start_at: startAt.toISOString() }) }),
    answerEarlyStart: async (jobId: string, accept: boolean) =>
      request(`/jobs/${jobId}/early-start/answer`, { method: 'POST', body: JSON.stringify({ accept }) }),
    cancelEarlyStart: async (jobId: string) =>
      request(`/jobs/${jobId}/early-start/cancel`, { method: 'POST' }),

    /** @deprecated superseded by the OTP-gated inspection flow below. */
    markStarted: async (jobId: string, lat: number, lng: number) =>
      request(`/jobs/${jobId}/start`, {
        method: 'POST',
        body: JSON.stringify({ lat, lng }),
      }),

    // ── On-site inspection + invoice ────────────────────────────────────

    // ── Pickup & Drop: hand-over at the drop-off ─────────────────────────

    /** "I'm here" at a delivery's drop-off — starts the waiting clock there. */
    arrivedAtDropoff: async (jobId: string, lat: number, lng: number): Promise<{ dropoff_arrived_at: string; free_until: string | null }> =>
      request(`/jobs/${jobId}/delivery/arrived`, { method: 'POST', body: JSON.stringify({ lat, lng }) }) as any,
    /** A delivery's photo of the order at the drop-off — needed before the code. */
    uploadDropoffPhoto: async (jobId: string, photo: { uri: string; mimeType: string }, lat: number, lng: number) => {
      const form = new FormData();
      const ext = photo.mimeType.split('/')[1] || 'jpg';
      form.append('photo', { uri: photo.uri, name: `dropoff.${ext}`, type: photo.mimeType } as any);
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      return requestMultipart(`/jobs/${jobId}/delivery/photo`, form);
    },
    /** Nobody will be home (docs/AI_CUSTOMER_AGENT_DESIGN.md §15): the order
     * is left at the door — the drop-off photo stands in for the code. */
    leaveAtDoor: async (jobId: string, lat: number, lng: number) => {
      const form = new FormData();
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      return requestMultipart(`/jobs/${jobId}/nobody-home/leave-at-door`, form);
    },

    /** Nobody will be home: a photo at the place starts the work, in place of the code. */
    arriveNobodyHome: async (jobId: string, photo: { uri: string; mimeType: string }, lat: number, lng: number) => {
      const form = new FormData();
      const ext = photo.mimeType.split('/')[1] || 'jpg';
      form.append('photo', { uri: photo.uri, name: `arrival.${ext}`, type: photo.mimeType } as any);
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      return requestMultipart(`/jobs/${jobId}/nobody-home/arrive`, form);
    },

    /** Nobody will be home: photos of the finished work complete the job. */
    finishNobodyHome: async (jobId: string, photos: { uri: string; mimeType: string }[], lat: number, lng: number) => {
      const form = new FormData();
      photos.forEach((p, i) => {
        const ext = p.mimeType.split('/')[1] || 'jpg';
        form.append('photos', { uri: p.uri, name: `after-${i}.${ext}`, type: p.mimeType } as any);
      });
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      return requestMultipart(`/jobs/${jobId}/nobody-home/finish`, form);
    },

    requestDeliveryCode: async (jobId: string) =>
      request(`/jobs/${jobId}/delivery/request-code`, { method: 'POST' }),

    verifyDeliveryCode: async (jobId: string, code: string, lat: number, lng: number) =>
      request(`/jobs/${jobId}/delivery/verify`, {
        method: 'POST',
        body: JSON.stringify({ otp: code, lat, lng }),
      }),

    requestInspectionOtp: async (jobId: string) =>
      request(`/jobs/${jobId}/inspection/request-otp`, { method: 'POST' }),

    verifyInspectionOtp: async (jobId: string, otp: string, lat: number, lng: number) =>
      request(`/jobs/${jobId}/inspection/verify-otp`, {
        method: 'POST',
        body: JSON.stringify({ otp, lat, lng }),
      }),

    /** @deprecated an older app's one-tap "done" — the fee is held for review. Use submitInspectionReport. */
    completeInspection: async (jobId: string) =>
      request(`/jobs/${jobId}/inspection/complete`, { method: 'POST' }),

    /** What you found, with photos taken in the app — the customer then
     * confirms it (docs/MONEY_RULES_DESIGN.md §4). */
    submitInspectionReport: async (
      jobId: string, findings: string, result: 'QUOTE' | 'NO_WORK', lat: number, lng: number,
      photos: { uri: string; mimeType: string }[],
    ) => {
      const form = new FormData();
      form.append('findings', findings);
      form.append('result', result);
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      photos.forEach((p, i) => {
        const ext = p.mimeType.split('/')[1] || 'jpg';
        form.append('photos', { uri: p.uri, name: `inspection-${i}.${ext}`, type: p.mimeType } as any);
      });
      return requestMultipart(`/jobs/${jobId}/inspection/report`, form);
    },

    /** The code the customer reads out to confirm the inspection. */
    verifyInspectionEndCode: async (jobId: string, code: string) =>
      request(`/jobs/${jobId}/inspection/end-code`, { method: 'POST', body: JSON.stringify({ code }) }),

    /** "I'm here" — at the job, checked against its location (§3). */
    markArrived: async (jobId: string, lat: number, lng: number): Promise<{ arrived_at: string; can_report_absent_at: string | null }> =>
      request(`/jobs/${jobId}/arrived`, { method: 'POST', body: JSON.stringify({ lat, lng }) }),

    // ── Priced up front: check-in, hand-over and updates (phase 4) ───────

    /** The customer's screen shows a code; ask for it when they arrive. */
    requestCheckInCode: async (jobId: string) =>
      request(`/jobs/${jobId}/check-in/request-code`, { method: 'POST' }),

    checkIn: async (jobId: string, code: string, lat: number, lng: number) =>
      request(`/jobs/${jobId}/check-in`, { method: 'POST', body: JSON.stringify({ otp: code, lat, lng }) }),

    /** Photos of what's left in your care, as it was handed over. */
    handOver: async (jobId: string, lat: number, lng: number, photos: { uri: string; mimeType: string }[]) => {
      const form = new FormData();
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      photos.forEach((p, i) => {
        const ext = p.mimeType.split('/')[1] || 'jpg';
        form.append('photos', { uri: p.uri, name: `handover-${i}.${ext}`, type: p.mimeType } as any);
      });
      return requestMultipart(`/jobs/${jobId}/hand-over`, form);
    },

    postCareUpdate: async (jobId: string, note: string, photos: { uri: string; mimeType: string }[]) => {
      const form = new FormData();
      if (note.trim()) form.append('note', note.trim());
      photos.forEach((p, i) => {
        const ext = p.mimeType.split('/')[1] || 'jpg';
        form.append('photos', { uri: p.uri, name: `update-${i}.${ext}`, type: p.mimeType } as any);
      });
      return requestMultipart(`/jobs/${jobId}/care-updates`, form);
    },

    careRecord: async (jobId: string): Promise<CareRecord> => request(`/jobs/${jobId}/care-updates`) as any,

    /** "Customer not here" — after checking in and waiting; the visiting fee is yours. */
    reportCustomerAbsent: async (jobId: string, lat: number, lng: number) =>
      request(`/jobs/${jobId}/customer-absent`, { method: 'POST', body: JSON.stringify({ lat, lng }) }),

    /** `depositPercent`: on a quote of $1,000+, the share paid when work starts. */
    // ── Work added mid-job (docs/MONEY_RULES_DESIGN.md §11) ──────────────
    extraWork: async (jobId: string): Promise<ExtraWork | null> => request(`/jobs/${jobId}/extra-work`) as any,
    proposeExtraWork: async (jobId: string, amount: number, description: string): Promise<{ message: string }> =>
      request(`/jobs/${jobId}/extra-work`, { method: 'POST', body: JSON.stringify({ amount, description }) }) as any,
    withdrawExtraWork: async (jobId: string) => request(`/jobs/${jobId}/extra-work/withdraw`, { method: 'POST' }),

    raiseInvoice: async (
      jobId: string, amount: number, materials: Array<{ name: string; quantity: number; unit_cost: number; notes?: string }>,
      notes?: string, depositPercent = 0,
    ) =>
      request(`/jobs/${jobId}/invoice`, {
        method: 'POST',
        body: JSON.stringify({ amount, materials, notes, deposit_percent: depositPercent }),
      }),

    /**
     * Proof of pickup for a PICKUP_DROPOFF job — a photo of what was picked
     * up, geofence-checked against the job's pickup point. Plays the same
     * "arrival proven" role the OTP-gated inspection flow plays for a
     * standard job (that flow can't apply here: the customer isn't
     * physically at the pickup point to hand over a code).
     */
    confirmPickup: async (
      jobId: string, photoUri: string, mimeType: string, lat: number, lng: number, goodsAmount?: number,
      itemChecked = false, checksVersion?: string, paidWith?: 'OWN' | 'COMPANY',
    ) => {
      const form = new FormData();
      const ext = mimeType.split('/')[1] || 'jpg';
      form.append('photo', { uri: photoUri, name: `pickup.${ext}`, type: mimeType } as any);
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      // Buy it for me: the receipt total, paid back from the customer's hold.
      if (goodsAmount != null) form.append('goods_amount', String(goodsAmount));
      // From a person: the item has been seen and checked.
      if (itemChecked) form.append('item_checked', 'true');
      // Which wording of the checks was shown — kept word for word with the job.
      if (itemChecked && checksVersion) form.append('checks_version', checksVersion);
      // A business's job: whose money paid the store — it's paid back to them.
      if (paidWith) form.append('paid_with', paidWith);
      return requestMultipart(`/jobs/${jobId}/pickup/confirm`, form);
    },

    /** From a person: not taking the item (prohibited, not as described,
     * not shown, nobody there). The job is cancelled; the trip is paid.
     * "Nobody there" needs a photo of the door (the reason's `photo` flag). */
    refusePickup: async (
      jobId: string, reason: string, lat: number, lng: number, note?: string,
      photo?: { uri: string; mimeType: string },
    ) => {
      const form = new FormData();
      form.append('reason', reason);
      form.append('lat', String(lat));
      form.append('lng', String(lng));
      if (note) form.append('note', note);
      if (photo) {
        const ext = photo.mimeType.split('/')[1] || 'jpg';
        form.append('photo', { uri: photo.uri, name: `refusal.${ext}`, type: photo.mimeType } as any);
      }
      return requestMultipart(`/jobs/${jobId}/pickup/refuse`, form);
    },

    /** A pickup from a person: the value cap, what's never carried, why an item can be refused. */
    getPersonPickupRules: async (): Promise<{
      max_value: number; banned: string; refusal_reasons: { key: string; label: string; photo?: boolean }[];
      declaration_version?: string;
    }> => request('/jobs/pickup-from-person'),

    respondToCounter: async (jobId: string, accept: boolean) =>
      request(`/jobs/${jobId}/invoice/respond-counter`, {
        method: 'POST',
        body: JSON.stringify({ accept }),
      }),

    markComplete: async (jobId: string, completionNote?: string) =>
      request(`/jobs/${jobId}/complete`, {
        method: 'POST',
        body: JSON.stringify({ completion_note: completionNote }),
      }),

    disputeJob: async (jobId: string, reason: string) =>
      request(`/jobs/${jobId}/dispute`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),

    /** What backing out now would do to their record — shown before they confirm. */
    providerCancelPreview: async (jobId: string): Promise<ProviderCancelPreview> =>
      request(`/jobs/${jobId}/provider-cancel-preview`),

    cancelJob: async (jobId: string, reason: string) =>
      request(`/jobs/${jobId}/provider-cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),

    declineDirectRequest: async (jobId: string) =>
      request(`/jobs/${jobId}/decline-direct`, { method: 'POST' }),

    /** Takes back their own application while the customer hasn't chosen. */
    withdrawApplication: async (jobId: string): Promise<{ message: string }> =>
      request(`/jobs/${jobId}/withdraw`, { method: 'POST' }) as any,

    submitCustomerReview: async (jobId: string, review: {
      behaviour_rating: number;
      negotiation_rating: number;
      payment_rating: number;
      environment_rating: number;
      comment?: string;
    }) => request(`/jobs/${jobId}/customer-review`, { method: 'POST', body: JSON.stringify(review) }),

    // Finished jobs (completed or disputed) the provider hasn't rated the customer for yet.
    pendingRatings: async (): Promise<{ job_id: string; title: string; counterpart_name: string; status: string }[]> =>
      request('/jobs/pending-ratings') as any,
  },

  // ── HCI Score ─────────────────────────────────────────────────────────────
  hci: {
    getMyScore: async (): Promise<HCIScore> =>
      request('/providers/me/hci'),

    getHistory: async () =>
      request('/providers/me/hci/history'),

    /**
     * Explains how each dimension was calculated.
     * Useful for the provider to understand what drove their score.
     */
    getBreakdown: async (): Promise<{
      dimensions: Array<{
        name: string;
        weight: number;
        raw_score: number;
        weighted_score: number;
        signal_count: number;
        explanation: string;
      }>;
    }> => request('/providers/me/hci/breakdown'),
  },

  // ── Live Location (for job tracking) ─────────────────────────────────────
  tracking: {
    updateLocation: async (lat: number, lng: number, heading?: number | null) =>
      request('/providers/me/location', {
        method: 'PATCH',
        body: JSON.stringify(heading != null && heading >= 0 ? { lat, lng, heading } : { lat, lng }),
      }),
  },

  // ── Chat ──────────────────────────────────────────────────────────────────
  chat: {
    send: async (jobId: string, message: string, messageType: string = 'TEXT', imageUrl?: string) =>
      request(`/jobs/${jobId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ message, message_type: messageType, image_url: imageUrl }),
      }),
    getMessages: async (jobId: string, before?: string) =>
      request(`/jobs/${jobId}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`),
    // Caller owns the WebSocket lifecycle (open/onmessage/close). No token in
    // the URL — RN's WebSocket can't set headers, and query params tend to
    // end up in proxy/tunnel access logs, so the caller must send
    // {type:'auth', token: await TokenStore.getAccessToken()} as the very
    // first message right after the socket opens instead.
    getSocketUrl: async (jobId: string): Promise<string> => {
      const wsBase = BASE_URL.replace(/^http/, 'ws');
      return `${wsBase}/ws/jobs/${jobId}`;
    },
  },

  // ── Support tickets ──────────────────────────────────────────────────────
  // Not the same thing as the "Support AI" namespace below (an unrelated,
  // currently-unused AI chat endpoint) — this is the real ticket system the
  // admin panel's Support Tickets page reads from. No WebSocket for this
  // one; screens polling for new admin replies do so on a plain interval.
  // Voice calls with the agent handling a support ticket (backend:
  // app/services/support_call_service.py).
  supportCalls: {
    /** Can this person call their agent now (and why not), and any live call. */
    status: async (ticketId: string): Promise<SupportCallStatus> => request(`/support-tickets/${ticketId}/call`),
    /** Ring the agent handling this ticket. */
    call: async (ticketId: string): Promise<SupportCallView> =>
      request(`/support-tickets/${ticketId}/call`, { method: 'POST' }),
    answer: async (callId: string): Promise<SupportCallView> =>
      request(`/support-calls/${callId}/answer`, { method: 'POST' }),
    /** Hang up, cancel (still ringing, the caller) or decline (still ringing, the callee). */
    end: async (callId: string): Promise<SupportCallView> =>
      request(`/support-calls/${callId}/end`, { method: 'POST' }),
    /** A pass to this call's audio on our own media server. */
    media: async (callId: string): Promise<{ url: string; token: string; room: string; recorded: boolean }> =>
      request(`/support-calls/${callId}/media`, { method: 'POST' }),
    getSocketUrl: (ticketId: string): string => `${BASE_URL.replace(/^http/, 'ws')}/ws/support/${ticketId}`,
  },

  supportTickets: {
    // openingIsSystem: the message is an automatic note (e.g. which FAQs were
    // viewed), not something the user typed — shown as from support.
    // topic: what they picked (payment, job, behaviour, account, other) —
    // decides which support team gets it.
    create: async (subject: string, message: string, jobId?: string, openingIsSystem = false, topic?: string) =>
      request('/support-tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, message, job_id: jobId, opening_is_system: openingIsSystem, topic }),
      }),
    list: async () => request('/support-tickets'),
    get: async (ticketId: string) => request(`/support-tickets/${ticketId}`),
    addMessage: async (ticketId: string, message: string) =>
      request(`/support-tickets/${ticketId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      }),
    // A photo (or PDF) with an optional caption — the paperclip in the chat.
    addAttachment: async (ticketId: string, file: { uri: string; mimeType: string; name?: string }, message = '') => {
      const form = new FormData();
      form.append('message', message);
      const ext = file.mimeType === 'application/pdf' ? 'pdf' : file.mimeType.split('/')[1] || 'jpg';
      form.append('file', { uri: file.uri, name: file.name ?? `attachment.${ext}`, type: file.mimeType } as any);
      return requestMultipart(`/support-tickets/${ticketId}/attachments`, form);
    },
    addSystemMessage: async (ticketId: string, message: string) =>
      request(`/support-tickets/${ticketId}/system-message`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      }),
    selfResolve: async (ticketId: string) =>
      request(`/support-tickets/${ticketId}/self-resolve`, { method: 'PATCH' }),
  },

  // ── Push notifications ──────────────────────────────────────────────────
  fcm: {
    registerToken: async (token: string, platform: 'IOS' | 'ANDROID', tokenType: 'FCM' | 'VOIP' = 'FCM') =>
      request('/auth/fcm-token', {
        method: 'POST',
        body: JSON.stringify({ token, platform, token_type: tokenType }),
      }),
  },

  // ── Payments ──────────────────────────────────────────────────────────────
  payments: {
    /** Buy it for me: is the customer's shopping money held yet? */
    getStatus: async (jobId: string, purpose: 'INSPECTION_FEE' | 'JOB_COST' | 'GOODS_ADVANCE'): Promise<{
      status: 'PENDING_CAPTURE' | 'HELD' | 'RELEASED' | 'REFUNDED' | 'FAILED'; amount: number;
    }> => request(`/payments/${jobId}?purpose=${purpose}`),
  },

  // ── Payouts ───────────────────────────────────────────────────────────────
  payouts: {
    getBankAccount: async () =>
      request('/providers/me/payout-account'),

    addBankAccount: async (data: {
      account_number: string;
      ifsc_code: string;
      account_holder_name: string;
    }) => request('/providers/me/payout-account', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

    getPayoutHistory: async (page = 1) =>
      request(`/providers/me/payouts?page=${page}`),
  },

  // ── Repeat bookings (docs/MONEY_RULES_DESIGN.md §13) ─────────────────────
  series: {
    mine: async (): Promise<Series[]> => request('/series/me') as any,
    respond: async (seriesId: string, accept: boolean) =>
      request(`/series/${seriesId}/respond`, { method: 'POST', body: JSON.stringify({ accept }) }),
    end: async (seriesId: string) =>
      request(`/series/${seriesId}/change`, { method: 'POST', body: JSON.stringify({ action: 'END' }) }),
  },

  // ── Vehicles: checked by Dodorez for car-trunk and van-size trips ─────────
  vehicles: {
    mine: async (): Promise<MyVehicles> => request('/vehicles/me') as any,
    add: async (v: NewVehicle): Promise<MyVehicles> => {
      const form = new FormData();
      for (const key of ['vehicle_type', 'make', 'model', 'year', 'colour', 'plate', 'plate_state',
        'registration_expires_on'] as const) form.append(key, v[key]);
      for (const key of ['front_photo', 'cargo_photo', 'registration'] as const) {
        form.append(key, { uri: v[key].uri, name: v[key].name, type: v[key].mimeType } as any);
      }
      return requestMultipart('/vehicles/me', form) as any;
    },
    /** A renewed registration, or proof of insurance. */
    addDocument: async (vehicleId: string, d: NewVehicleDocument): Promise<MyVehicles> => {
      const form = new FormData();
      form.append('kind', d.kind);
      form.append('expires_on', d.expires_on);
      if (d.issuer) form.append('issuer', d.issuer);
      if (d.number) form.append('number', d.number);
      form.append('file', { uri: d.file.uri, name: d.file.name, type: d.file.mimeType } as any);
      return requestMultipart(`/vehicles/me/${vehicleId}/documents`, form) as any;
    },
    remove: async (vehicleId: string): Promise<MyVehicles> =>
      request(`/vehicles/me/${vehicleId}`, { method: 'DELETE' }) as any,
  },

  // ── Business account (docs/BUSINESS_PROVIDERS_DESIGN.md) ─────────────────
  business: {
    mine: async (): Promise<MyBusiness> => request('/businesses/me') as any,
    create: async (body: BusinessProfileInput): Promise<MyBusiness> =>
      request('/businesses/me', { method: 'POST', body: JSON.stringify(body) }) as any,
    update: async (body: BusinessProfileInput): Promise<MyBusiness> =>
      request('/businesses/me', { method: 'PUT', body: JSON.stringify(body) }) as any,
    submit: async (): Promise<MyBusiness> => request('/businesses/me/submit', { method: 'POST' }) as any,
    /** A member asks their business for new hours; theirs stay until it accepts. */
    offerMyHours: async (hours: WorkHours): Promise<{ message: string }> =>
      request('/businesses/me/hours', { method: 'PUT', body: JSON.stringify(hours) }) as any,
    /** A member accepts or declines the hours their business offered. */
    answerMyHours: async (accept: boolean): Promise<{ message: string }> =>
      request('/businesses/me/hours/answer', { method: 'POST', body: JSON.stringify({ approve: accept }) }) as any,
    withdrawMyHours: async (): Promise<{ message: string }> => request('/businesses/me/hours', { method: 'DELETE' }) as any,
    addDocument: async (doc: BusinessDocumentInput): Promise<MyBusiness> => {
      const form = new FormData();
      form.append('kind', doc.kind);
      form.append('file', { uri: doc.file.uri, name: doc.file.name, type: doc.file.mimeType } as any);
      form.append('issuer', doc.issuer);
      form.append('number', doc.number);
      if (doc.coverage_limit) form.append('coverage_limit', doc.coverage_limit);
      if (doc.trade) form.append('trade', doc.trade);
      if (doc.issuing_state) form.append('issuing_state', doc.issuing_state);
      if (doc.expires_on) form.append('expires_on', doc.expires_on);
      return requestMultipart('/businesses/me/documents', form) as any;
    },
    removeDocument: async (documentId: string): Promise<MyBusiness> =>
      request(`/businesses/me/documents/${documentId}`, { method: 'DELETE' }) as any,
    payoutsLink: async (): Promise<{ url: string }> =>
      request('/businesses/me/payouts/onboarding', { method: 'POST' }) as any,
    payoutsStatus: async (): Promise<{ connect_onboarding_status: string; is_demo?: boolean }> =>
      request('/businesses/me/payouts/status') as any,
    payoutsDashboard: async (): Promise<{ url: string }> =>
      request('/businesses/me/payouts/dashboard', { method: 'POST' }) as any,
    team: async (): Promise<Team> => request('/businesses/me/team') as any,
    /** Someone asking to join: what the owner decides on (owner only). */
    requestProfile: async (memberId: string): Promise<JoinRequestProfile> =>
      request(`/businesses/me/team/${memberId}/profile`) as any,
    /** The logo, as an image data: URL — or null to remove it. */
    setLogo: async (image: string | null): Promise<MyBusiness> =>
      request('/businesses/me/logo', { method: 'PUT', body: JSON.stringify({ image }) }) as any,
    invite: async (phone: string, role: MemberRole, hours: WorkHours): Promise<Team & { invited_on_dodorez?: boolean }> =>
      request('/businesses/me/team/invites', { method: 'POST', body: JSON.stringify({ phone, role, hours }) }) as any,
    changeRole: async (memberId: string, role: MemberRole): Promise<Team> =>
      request(`/businesses/me/team/${memberId}`, { method: 'PUT', body: JSON.stringify({ role }) }) as any,
    /** The owner offers hours: a change for a member, or on an invite. */
    offerMemberHours: async (memberId: string, hours: WorkHours): Promise<Team> =>
      request(`/businesses/me/team/${memberId}/hours`, { method: 'PUT', body: JSON.stringify(hours) }) as any,
    /** The owner accepts or declines hours a member sent. */
    answerMemberHours: async (memberId: string, accept: boolean): Promise<Team> =>
      request(`/businesses/me/team/${memberId}/hours/answer`, { method: 'POST', body: JSON.stringify({ approve: accept }) }) as any,
    removeMember: async (memberId: string): Promise<Team> =>
      request(`/businesses/me/team/${memberId}`, { method: 'DELETE' }) as any,
    /** Asks to leave: they go on leave_at, after the notice — sooner if released. */
    /** What would stop the business closing now (owner). */
    closureStatus: async (): Promise<{ blockers: string[] }> => request('/businesses/me/close') as any,
    /** Closes it: the team is released, no more work, history kept. */
    close: async (confirmName: string): Promise<{ message: string; released: number }> =>
      request('/businesses/me/close', { method: 'POST', body: JSON.stringify({ confirm_name: confirmName }) }) as any,
    leave: async (): Promise<{ message: string; leave_at: string; jobs_after?: number }> => request('/businesses/me/leave', { method: 'POST' }) as any,
    cancelLeave: async (): Promise<{ message: string }> => request('/businesses/me/leave', { method: 'DELETE' }) as any,
    releaseMember: async (memberId: string): Promise<Team> =>
      request(`/businesses/me/team/${memberId}/release`, { method: 'POST' }) as any,
    board: async (): Promise<BusinessBoard> => request('/businesses/me/jobs') as any,
    job: async (jobId: string): Promise<BusinessJobDetail> => request(`/businesses/me/jobs/${jobId}`) as any,
    /** Members already booked at this job's time — they can't be given it. */
    busyFor: async (jobId: string): Promise<string[]> => request(`/businesses/me/jobs/${jobId}/busy`) as any,
    positions: async (): Promise<TeamPosition[]> => request('/businesses/me/positions') as any,
    earnings: async (): Promise<BusinessEarnings> => request('/businesses/me/earnings') as any,
    applyForJob: async (jobId: string, workerId: string, message?: string): Promise<{ message: string }> =>
      request(`/businesses/me/jobs/${jobId}/apply`, { method: 'POST', body: JSON.stringify({ worker_id: workerId, message }) }) as any,
    /** Our waiting application names another member. */
    changePerson: async (jobId: string, workerId: string): Promise<{ message: string }> =>
      request(`/businesses/me/jobs/${jobId}/change-person`, { method: 'POST', body: JSON.stringify({ worker_id: workerId }) }) as any,
    /** Takes back the business's application while the customer hasn't chosen — final. */
    withdrawApplication: async (jobId: string): Promise<{ message: string }> =>
      request(`/businesses/me/jobs/${jobId}/withdraw`, { method: 'POST' }) as any,
    assignJob: async (jobId: string, workerId: string): Promise<{ message: string }> =>
      request(`/businesses/me/jobs/${jobId}/assign`, { method: 'POST', body: JSON.stringify({ worker_id: workerId }) }) as any,
    invites: async (): Promise<BusinessInvite[]> => request('/businesses/invites') as any,
    /** The states a business can be registered in (the list a save is checked against). */
    usStates: async (): Promise<{ code: string; name: string }[]> => request('/businesses/us-states') as any,
    /** Owner: whether the business shows as "open to join requests" nearby. */
    setDiscoverable: async (open: boolean): Promise<MyBusiness> =>
      request('/businesses/me/discoverable', { method: 'PUT', body: JSON.stringify({ open }) }) as any,
    /** Approved businesses nearby — every one, not only those hiring. */
    nearby: async (radiusKm?: number): Promise<NearbyBusiness[]> =>
      request(`/businesses/nearby${radiusKm ? `?radius_km=${radiusKm}` : ''}`) as any,
    /** An approved business, as someone thinking of joining sees it. */
    businessProfile: async (businessId: string): Promise<BusinessProfile> =>
      request(`/businesses/${businessId}/profile`) as any,
    /** Asks to join one found nearby — the owner answers it like an invite. */
    requestToJoin: async (businessId: string, hours: WorkHours | undefined, acknowledgedNotice: boolean,
      authorizedCheck: boolean): Promise<{ message: string }> =>
      request(`/businesses/${businessId}/requests`, {
        method: 'POST',
        body: JSON.stringify({ hours, acknowledged_notice: acknowledgedNotice, authorized_check: authorizedCheck }),
      }) as any,
    /** Accept the hours offered, or — with other `hours` — send the invite back with those. */
    answerInvite: async (memberId: string, accept: boolean, acknowledgedNotice: boolean, authorizedCheck = false,
      hours?: WorkHours): Promise<{ message: string }> =>
      request(`/businesses/invites/${memberId}`, {
        method: 'POST',
        body: JSON.stringify({ accept, acknowledged_notice: acknowledgedNotice, authorized_check: authorizedCheck, hours }),
      }) as any,
  },

  // ── Rates & hosting (docs/JOB_SHAPE_DESIGN.md phase 4) ───────────────────
  hosting: {
    mine: async (): Promise<Hosting> => request('/hosting/me') as any,
    update: async (body: {
      hosts_at_home: boolean; host_capacity: number; base_address: string | null; base_lat: number | null; base_lng: number | null;
      hosting_prefs: HostingPrefs;
    }): Promise<Hosting> =>
      request('/hosting/me', { method: 'PUT', body: JSON.stringify(body) }) as any,
    setRate: async (skillId: string, unit: ProviderRate['unit'], amount: number): Promise<Hosting> =>
      request('/hosting/me/rates', { method: 'PUT', body: JSON.stringify({ skill_id: skillId, unit, amount }) }) as any,
    removeRate: async (skillId: string, unit: ProviderRate['unit']): Promise<Hosting> =>
      request(`/hosting/me/rates?skill_id=${encodeURIComponent(skillId)}&unit=${unit}`, { method: 'DELETE' }) as any,
    /** Setting a trip fare: a base and per mile to start from — what providers
     * nearby charge, or a typical local fare. Only a hint: the price is theirs. */
    suggestTripFare: async (): Promise<{
      base: number; per_mile: number; providers: number; based_on: 'nearby' | 'typical'; text: string;
      /** A big load's price per mile to start from (older servers leave them out). */
      trunk_per_mile?: number; van_per_mile?: number;
    }> => request('/hosting/me/rates/trip-suggestion') as any,
  },

  // ── The Dodorez guarantee (docs/MONEY_RULES_DESIGN.md §12) ───────────────
  guarantee: {
    mine: async (): Promise<GuaranteeClaim[]> => request('/protection/provider/guarantee-claims') as any,
    /** Offer to fix it at no charge, or explain why not. */
    respond: async (jobId: string, fix: boolean, note?: string): Promise<{ message: string }> =>
      request(`/protection/jobs/${jobId}/guarantee/respond`, { method: 'POST', body: JSON.stringify({ fix, note }) }) as any,
  },

  // ── The provider's own agent (docs/AI_PROVIDER_AGENT_DESIGN.md) ─────────
  agent: {
    settings: async (): Promise<ProviderAgentSettings> => request('/providers/me/agent') as any,
    save: async (body: {
      enabled: boolean; name: string | null; wishes: string | null; reply_notes: string | null;
      max_km: number | null; min_notice_hours: number; skill_ids: string[];
    }): Promise<ProviderAgentSettings> =>
      request('/providers/me/agent', { method: 'PUT', body: JSON.stringify(body) }) as any,
    setEnabled: async (enabled: boolean): Promise<ProviderAgentSettings> =>
      request('/providers/me/agent/enabled', { method: 'PUT', body: JSON.stringify({ enabled }) }) as any,
    /** The switches and quiet hours, saved as they're tapped: only what's given changes. */
    controls: async (body: {
      picks_on?: boolean; drafts_on?: boolean; quiet_from?: number | null; quiet_to?: number | null; timezone?: string | null;
    }): Promise<ProviderAgentSettings> =>
      request('/providers/me/agent/controls', { method: 'PUT', body: JSON.stringify(body) }) as any,
    /** "Pause for today" until `until` (their midnight); null resumes. */
    pause: async (until: Date | null): Promise<ProviderAgentSettings> =>
      request('/providers/me/agent/pause', { method: 'PUT', body: JSON.stringify({ until: until ? localIso(until) : null }) }) as any,
    picks: async (): Promise<ProviderAgentPick[]> => request('/providers/me/agent/picks') as any,
    pickFor: async (jobId: string): Promise<ProviderAgentJobView | null> =>
      request(`/providers/me/agent/picks/${jobId}`) as any,
    /** Applies with the note (refused if it has contact details or a price). */
    applyWithNote: async (jobId: string, note: string | null) =>
      request(`/providers/me/agent/picks/${jobId}/apply`, { method: 'POST', body: JSON.stringify({ note }) }),
    dismiss: async (jobId: string) =>
      request(`/providers/me/agent/picks/${jobId}/dismiss`, { method: 'POST' }),
    draftFor: async (jobId: string): Promise<ProviderAgentDraft | null> =>
      request(`/providers/me/agent/drafts/${jobId}`) as any,
    resolveDraft: async (messageId: string, used: boolean) =>
      request(`/providers/me/agent/drafts/${messageId}`, { method: 'POST', body: JSON.stringify({ used }) }),
    /** Their booked jobs for the 24 hours from `start` (the start of their day). */
    day: async (start: Date): Promise<{ stops: ProviderDayStop[]; tight: number }> =>
      request(`/providers/me/agent/day?start=${encodeURIComponent(localIso(start))}`) as any,
    handsOff: async (): Promise<ProviderHandsOff> => request('/providers/me/agent/hands-off') as any,
    saveHandsOff: async (body: AgentHandsOff): Promise<ProviderHandsOff> =>
      request('/providers/me/agent/hands-off', { method: 'PUT', body: JSON.stringify(body) }) as any,
    /** Inside the window: it doesn't act; the pick stays theirs. */
    stopPick: async (jobId: string) => request(`/providers/me/agent/picks/${jobId}/stop`, { method: 'POST' }),
    quoteFor: async (jobId: string): Promise<AgentQuoteDraft | null> =>
      request(`/providers/me/agent/quotes/${jobId}`) as any,
    stopQuote: async (jobId: string) => request(`/providers/me/agent/quotes/${jobId}/stop`, { method: 'POST' }),
    /** Their rough notes tidied into the report — returned to them, never sent. */
    reportDraft: async (jobId: string, notes: string, workNeeded: boolean): Promise<{ findings: string }> =>
      request(`/providers/me/agent/jobs/${jobId}/report-draft`, {
        method: 'POST', body: JSON.stringify({ notes, work_needed: workNeeded }),
      }) as any,
    outcomes: async (): Promise<AgentOutcomes> => request('/providers/me/agent/outcomes') as any,
  },

  // ── Team Rez (a business's agent) ───────────────────────────────────────
  teamAgent: {
    settings: async (): Promise<TeamAgentSettings> => request('/businesses/me/agent') as any,
    save: async (body: {
      enabled: boolean; wishes: string | null; reply_notes: string | null; max_km: number | null;
      min_notice_hours: number; hands_off: Omit<AgentHandsOff, 'auto_accept_direct'>;
      hiring?: Omit<TeamHiringRules, 'team_trades'>;
    }): Promise<TeamAgentSettings> =>
      request('/businesses/me/agent', { method: 'PUT', body: JSON.stringify(body) }) as any,
    picks: async (): Promise<TeamAgentPick[]> => request('/businesses/me/agent/picks') as any,
    apply: async (jobId: string, workerId: string | null, note: string | null) =>
      request(`/businesses/me/agent/picks/${jobId}/apply`, {
        method: 'POST', body: JSON.stringify({ worker_id: workerId, note }),
      }),
    dismiss: async (jobId: string) => request(`/businesses/me/agent/picks/${jobId}/dismiss`, { method: 'POST' }),
    stop: async (jobId: string) => request(`/businesses/me/agent/picks/${jobId}/stop`, { method: 'POST' }),
    outcomes: async (): Promise<AgentOutcomes> => request('/businesses/me/agent/outcomes') as any,
    swaps: async (): Promise<TeamAgentSwap[]> => request('/businesses/me/agent/swaps') as any,
    acceptSwap: async (jobId: string, workerId: string | null = null) =>
      request(`/businesses/me/agent/swaps/${jobId}/accept`, { method: 'POST', body: JSON.stringify({ worker_id: workerId }) }),
    dismissSwap: async (jobId: string) => request(`/businesses/me/agent/swaps/${jobId}/dismiss`, { method: 'POST' }),
    stopSwap: async (jobId: string) => request(`/businesses/me/agent/swaps/${jobId}/stop`, { method: 'POST' }),
    /** Team Rez won't accept this request or these hours itself: the owner answers. */
    stopHiring: async (memberId: string) => request(`/businesses/me/agent/hiring/${memberId}/stop`, { method: 'POST' }),
  },

  // ── Countdowns and lock-screen cards (docs/NOTIFICATIONS_DESIGN.md) ───────
  countdowns: {
    /** Everything Rez and Team Rez are about to do for them, soonest first. */
    list: async (): Promise<Countdown[]> => request('/providers/me/countdowns') as any,
    /** The Stop on a notification: the token is the key, no login needed. */
    stop: async (token: string): Promise<{ stopped: boolean; key: string }> =>
      request('/countdowns/stop', { method: 'POST', body: JSON.stringify({ token }), skipAuth: true }) as any,
  },
  liveActivities: {
    saveStartToken: async (attributes: 'Countdown' | 'JobTracker', token: string, previous: string | null) =>
      request('/me/live-activities/start-token', { method: 'PUT', body: JSON.stringify({ attributes, token, previous }) }),
    saveActivityToken: async (key: string, token: string) =>
      request('/me/live-activities/activity-token', { method: 'PUT', body: JSON.stringify({ key, token }) }),
    forget: async (key: string) => request(`/me/live-activities/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  },
  /** A hired job's steps, the same fields a push carries ({} when not theirs to track). */
  jobProgress: async (jobId: string): Promise<Record<string, string>> => request(`/jobs/${jobId}/progress`) as any,

  // ── Strikes (docs/MONEY_RULES_DESIGN.md §10) ─────────────────────────────
  strikes: {
    mine: async (): Promise<{ off_app_strikes: number; consequences_enabled: boolean; strikes: StrikeView[] }> =>
      request('/strikes/provider/me'),
    appeal: async (strikeId: string, reason: string): Promise<{ ticket_id: string; message: string }> =>
      request(`/strikes/provider/me/${strikeId}/appeal`, { method: 'POST', body: JSON.stringify({ reason }) }),
  },

  // ── Support AI ────────────────────────────────────────────────────────────
  support: {
    sendMessage: async (message: string, jobId?: string) =>
      request('/support/chat', {
        method: 'POST',
        body: JSON.stringify({ message, job_id: jobId }),
      }),

    getHistory: async () =>
      request('/support/chat/history'),
  },

  // ── Notifications ─────────────────────────────────────────────────────────
  notifications: {
    list: async (): Promise<Array<{
      id: string;
      title: string;
      body: string;
      notif_type: string;
      job_id: string | null;
      is_read: boolean;
      created_at: string;
      image_url: string | null;
    }>> => request('/notifications'),
    unreadCount: async (): Promise<number> => {
      const data: any = await request('/notifications/unread-count');
      return data?.unread_count ?? 0;
    },
    /** This app's "Push Notifications" switch (Settings). */
    getPushPreference: async (): Promise<boolean> => {
      const data: any = await request('/notifications/push-preference');
      return data?.enabled !== false;
    },
    setPushPreference: async (enabled: boolean) =>
      request('/notifications/push-preference', { method: 'PUT', body: JSON.stringify({ enabled }) }),
    readAll: async () => request('/notifications/read-all', { method: 'POST' }),
    /** "Clear all": hides every notification from the list for good (kept on
     * the server for support). Marking read alone brought them all back. */
    clearAll: async (upTo?: string) =>
      request('/notifications/clear-all', { method: 'POST', body: JSON.stringify({ up_to: upTo ?? null }) }),
  },

  // ── Job rating status ─────────────────────────────────────────────────────
  calls: {
    /** STUN/TURN servers for in-app calls, with short-lived credentials for
     * Dodorez's own relay (see backend app/services/ice_servers.py). */
    iceServers: async (): Promise<RTCIceServerConfig[]> => request('/calls/ice-servers') as any,
    /** This phone is showing the incoming call — the caller's screen switches
     * to "Ringing…". Used where there's no live socket (a push notification). */
    ringing: async (jobId: string, callId: string) =>
      request(`/calls/${jobId}/ringing`, { method: 'POST', body: JSON.stringify({ call_id: callId }) }),
    /** A pass to join this call's audio on our own media server (only for
     * the call's caller or callee). docs/CALL_RECORDING_DESIGN.md. */
    media: async (callId: string): Promise<{ url: string; token: string; room: string; recorded: boolean }> =>
      request(`/calls/${callId}/media`, { method: 'POST' }),
  },

  ratingStatus: {
    get: async (jobId: string): Promise<{ customer_has_rated: boolean; provider_has_rated: boolean }> =>
      request(`/jobs/${jobId}/rating-status`),
  },

  // ── Customer public data (for provider viewing a customer's profile) ───────
  customers: {
    getDetail: async (customerId: string) => request(`/customers/${customerId}`),
    getReviews: async (customerId: string) => request(`/customers/${customerId}/reviews`),
  },
};

/** One skill-test question. Its clock is the server's: count down from seconds_left. */
export interface SkillTestQuestion {
  session_id: string;
  question_number: number;
  total_questions: number;
  question: string;
  options: string[];
  skill_area: string;
  seconds_per_question?: number;
  seconds_left?: number;
  /** The app was left during it: it counts as wrong whatever is chosen. */
  question_lost?: boolean;
  /** CHOICE: tap an answer. SPOKEN: answer out loud (camera tests). */
  kind?: 'CHOICE' | 'SPOKEN';
  /** A camera test (docs/SKILL_VERIFICATION_DESIGN.md §3). */
  proctored?: boolean;
  /** The test's language. */
  language?: 'en' | 'es';
  /** A spoken answer's recording stops here. */
  max_clip_seconds?: number | null;
}

export interface SkillTestAnswer {
  session_complete: boolean;
  /** ANSWERED | TIMED_OUT | LEFT_APP | ALREADY — never whether it was right. */
  counted?: string | null;
  score?: number;
  passed?: boolean;
  /** Passed, but a person checks it before the badge shows. */
  under_review?: boolean;
  message?: string | null;
  next_question?: SkillTestQuestion;
}

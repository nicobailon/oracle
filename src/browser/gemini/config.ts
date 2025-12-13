import { GEMINI_URL } from './constants.js';
import type { GeminiBrowserConfig, ResolvedGeminiConfig } from './types.js';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_GEMINI_CONFIG: ResolvedGeminiConfig = {
  chromeProfile: null,
  chromePath: null,
  chromeCookiePath: null,
  url: GEMINI_URL,
  timeoutMs: 1_800_000,
  debugPort: null,
  inputTimeoutMs: 30_000,
  cookieSync: true,
  cookieNames: null,
  inlineCookies: null,
  inlineCookiesSource: null,
  headless: false,
  keepBrowser: false,
  hideWindow: false,
  debug: false,
  allowCookieErrors: false,
  remoteChrome: null,
  manualLogin: false,
  manualLoginProfileDir: null,
  geminiMode: 'thinking',
};

export function resolveGeminiConfig(config: GeminiBrowserConfig | undefined): ResolvedGeminiConfig {
  const debugPortEnv = parseDebugPort(
    process.env.ORACLE_BROWSER_PORT ?? process.env.ORACLE_BROWSER_DEBUG_PORT,
  );
  const envAllowCookieErrors =
    (process.env.ORACLE_BROWSER_ALLOW_COOKIE_ERRORS ?? '').trim().toLowerCase() === 'true' ||
    (process.env.ORACLE_BROWSER_ALLOW_COOKIE_ERRORS ?? '').trim() === '1';
  const rawUrl = config?.url ?? DEFAULT_GEMINI_CONFIG.url;
  const normalizedUrl = normalizeGeminiUrl(rawUrl);
  const isWindows = process.platform === 'win32';
  const manualLogin = config?.manualLogin ?? (isWindows ? true : DEFAULT_GEMINI_CONFIG.manualLogin);
  const cookieSyncDefault = isWindows ? false : DEFAULT_GEMINI_CONFIG.cookieSync;
  const resolvedProfileDir =
    config?.manualLoginProfileDir ??
    process.env.ORACLE_GEMINI_PROFILE_DIR ??
    path.join(os.homedir(), '.oracle', 'gemini-browser-profile');
  return {
    ...DEFAULT_GEMINI_CONFIG,
    ...(config ?? {}),
    url: normalizedUrl,
    timeoutMs: config?.timeoutMs ?? DEFAULT_GEMINI_CONFIG.timeoutMs,
    debugPort: config?.debugPort ?? debugPortEnv ?? DEFAULT_GEMINI_CONFIG.debugPort,
    inputTimeoutMs: config?.inputTimeoutMs ?? DEFAULT_GEMINI_CONFIG.inputTimeoutMs,
    cookieSync: config?.cookieSync ?? cookieSyncDefault,
    cookieNames: config?.cookieNames ?? DEFAULT_GEMINI_CONFIG.cookieNames,
    inlineCookies: config?.inlineCookies ?? DEFAULT_GEMINI_CONFIG.inlineCookies,
    inlineCookiesSource: config?.inlineCookiesSource ?? DEFAULT_GEMINI_CONFIG.inlineCookiesSource,
    headless: config?.headless ?? DEFAULT_GEMINI_CONFIG.headless,
    keepBrowser: config?.keepBrowser ?? DEFAULT_GEMINI_CONFIG.keepBrowser,
    hideWindow: config?.hideWindow ?? DEFAULT_GEMINI_CONFIG.hideWindow,
    chromeProfile: config?.chromeProfile ?? DEFAULT_GEMINI_CONFIG.chromeProfile,
    chromePath: config?.chromePath ?? DEFAULT_GEMINI_CONFIG.chromePath,
    chromeCookiePath: config?.chromeCookiePath ?? DEFAULT_GEMINI_CONFIG.chromeCookiePath,
    debug: config?.debug ?? DEFAULT_GEMINI_CONFIG.debug,
    allowCookieErrors: config?.allowCookieErrors ?? envAllowCookieErrors ?? DEFAULT_GEMINI_CONFIG.allowCookieErrors,
    manualLogin,
    manualLoginProfileDir: manualLogin ? resolvedProfileDir : null,
    geminiMode: config?.geminiMode ?? DEFAULT_GEMINI_CONFIG.geminiMode,
  };
}

function parseDebugPort(raw?: string | null): number | null {
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0 || value > 65535) {
    return null;
  }
  return value;
}

function normalizeGeminiUrl(url: string): string {
  if (!url.startsWith('https://')) {
    return GEMINI_URL;
  }
  const parsed = new URL(url);
  if (!parsed.hostname.endsWith('google.com')) {
    return GEMINI_URL;
  }
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

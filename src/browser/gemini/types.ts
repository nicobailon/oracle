import type { BrowserAttachment, BrowserLogger, BrowserRunResult, CookieParam } from '../types.js';
import type { BrowserRuntimeMetadata } from '../../sessionStore.js';

export type GeminiMode = 'fast' | 'thinking';

export interface GeminiBrowserConfig {
  chromeProfile?: string | null;
  chromePath?: string | null;
  chromeCookiePath?: string | null;
  url?: string;
  timeoutMs?: number;
  debugPort?: number | null;
  inputTimeoutMs?: number;
  cookieSync?: boolean;
  cookieNames?: string[] | null;
  inlineCookies?: CookieParam[] | null;
  inlineCookiesSource?: string | null;
  headless?: boolean;
  keepBrowser?: boolean;
  hideWindow?: boolean;
  debug?: boolean;
  allowCookieErrors?: boolean;
  remoteChrome?: { host: string; port: number } | null;
  manualLogin?: boolean;
  manualLoginProfileDir?: string | null;
  geminiMode?: GeminiMode;
}

export type ResolvedGeminiConfig = Required<
  Omit<GeminiBrowserConfig, 'chromeProfile' | 'chromePath' | 'chromeCookiePath' | 'remoteChrome'>
> & {
  chromeProfile?: string | null;
  chromePath?: string | null;
  chromeCookiePath?: string | null;
  debugPort?: number | null;
  inlineCookiesSource?: string | null;
  remoteChrome?: { host: string; port: number } | null;
  manualLogin?: boolean;
  manualLoginProfileDir?: string | null;
};

export interface GeminiBrowserRunOptions {
  prompt: string;
  attachments?: BrowserAttachment[];
  config?: GeminiBrowserConfig;
  log?: BrowserLogger;
  heartbeatIntervalMs?: number;
  verbose?: boolean;
  runtimeHintCb?: (hint: BrowserRuntimeMetadata) => void | Promise<void>;
}

export interface GeminiBrowserRunResult extends BrowserRunResult {
  geminiMode?: GeminiMode;
}

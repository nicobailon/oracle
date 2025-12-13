import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { resolveGeminiConfig } from './config.js';
import type { GeminiBrowserRunOptions, GeminiBrowserRunResult, ResolvedGeminiConfig } from './types.js';
import type { BrowserLogger, BrowserAttachment, ChromeClient } from '../types.js';
import {
  launchChrome,
  registerTerminationHooks,
  hideChromeWindow,
  connectToChrome,
} from '../chromeLifecycle.js';
import { syncCookies } from '../cookies.js';
import { navigateToGemini, ensureGoogleLoggedIn, ensureGeminiPromptReady, startNewChat } from './actions/navigation.js';
import { submitGeminiPrompt } from './actions/promptComposer.js';
import { waitForGeminiResponse, captureGeminiMarkdown } from './actions/response.js';
import { selectGeminiMode } from './actions/modeSelection.js';
import { uploadGeminiAttachment, waitForGeminiAttachmentCompletion } from './actions/attachments.js';
import { estimateTokenCount } from '../utils.js';
import { GEMINI_URL, GEMINI_COOKIE_URLS } from './constants.js';
import type { LaunchedChrome } from 'chrome-launcher';
import type { ResolvedBrowserConfig } from '../types.js';

export type { GeminiBrowserConfig, GeminiBrowserRunOptions, GeminiBrowserRunResult, GeminiMode } from './types.js';
export { GEMINI_URL } from './constants.js';

const DEFAULT_DEBUG_PORT = 9223;

export async function runGeminiBrowserMode(options: GeminiBrowserRunOptions): Promise<GeminiBrowserRunResult> {
  const promptText = options.prompt?.trim();
  if (!promptText) {
    throw new Error('Prompt text is required when using Gemini browser mode.');
  }

  const attachments: BrowserAttachment[] = options.attachments ?? [];

  let config = resolveGeminiConfig(options.config);
  const logger: BrowserLogger = options.log ?? ((_message: string) => {});
  if (logger.verbose === undefined) {
    logger.verbose = Boolean(config.debug);
  }
  const runtimeHintCb = options.runtimeHintCb;
  let lastTargetId: string | undefined;
  let lastUrl: string | undefined;

  const emitRuntimeHint = async (): Promise<void> => {
    if (!runtimeHintCb || !chrome?.port) {
      return;
    }
    const hint = {
      chromePid: chrome.pid,
      chromePort: chrome.port,
      chromeHost,
      chromeTargetId: lastTargetId,
      tabUrl: lastUrl,
      userDataDir,
      controllerPid: process.pid,
    };
    try {
      await runtimeHintCb(hint);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger(`Failed to persist runtime hint: ${message}`);
    }
  };

  if (config.debug) {
    logger(
      `[gemini-browser-mode] config: ${JSON.stringify({
        ...config,
        promptLength: promptText.length,
      })}`,
    );
  }

  if (!config.remoteChrome && !config.manualLogin) {
    const preferredPort = config.debugPort ?? DEFAULT_DEBUG_PORT;
    const availablePort = await pickAvailableDebugPort(preferredPort, logger);
    if (availablePort !== preferredPort) {
      logger(`DevTools port ${preferredPort} busy; using ${availablePort}.`);
    }
    config = { ...config, debugPort: availablePort };
  }

  const manualLogin = Boolean(config.manualLogin);
  const manualProfileDir = config.manualLoginProfileDir
    ? path.resolve(config.manualLoginProfileDir)
    : path.join(os.homedir(), '.oracle', 'gemini-browser-profile');
  const userDataDir = manualLogin
    ? manualProfileDir
    : await mkdtemp(path.join(os.tmpdir(), 'oracle-gemini-browser-'));

  if (manualLogin) {
    await mkdir(userDataDir, { recursive: true });
    logger(`Manual login mode enabled; reusing persistent profile at ${userDataDir}`);
  } else {
    logger(`Created temporary Chrome profile at ${userDataDir}`);
  }

  const effectiveKeepBrowser = config.keepBrowser;
  const browserConfig = toBrowserConfig(config);
  const chrome = await launchChrome(browserConfig, userDataDir, logger);
  const chromeHost = (chrome as unknown as { host?: string }).host ?? '127.0.0.1';

  let removeTerminationHooks: (() => void) | null = null;
  let runStatus: 'attempted' | 'complete' = 'attempted';

  try {
    removeTerminationHooks = registerTerminationHooks(chrome, userDataDir, effectiveKeepBrowser, logger, {
      isInFlight: () => runStatus !== 'complete',
      emitRuntimeHint,
    });
  } catch {
    // ignore
  }

  let client: Awaited<ReturnType<typeof connectToChrome>> | null = null;
  const startedAt = Date.now();
  let answerText = '';
  let answerMarkdown = '';
  let answerHtml = '';
  let connectionClosedUnexpectedly = false;
  let appliedCookies = 0;

  try {
    client = await connectToChrome(chrome.port, logger, chromeHost);

    const disconnectPromise = new Promise<never>((_, reject) => {
      client?.on('disconnect', () => {
        connectionClosedUnexpectedly = true;
        logger('Chrome window closed; attempting to abort run.');
        reject(new Error('Chrome window closed before oracle finished. Please keep it open until completion.'));
      });
    });
    const raceWithDisconnect = <T>(promise: Promise<T>): Promise<T> =>
      Promise.race([promise, disconnectPromise]);

    const { Network, Page, Runtime, Input, DOM } = client;

    if (!config.headless && config.hideWindow) {
      await hideChromeWindow(chrome, logger);
    }

    const domainEnablers = [Network.enable({}), Page.enable(), Runtime.enable()];
    if (DOM && typeof DOM.enable === 'function') {
      domainEnablers.push(DOM.enable());
    }
    await Promise.all(domainEnablers);

    if (!manualLogin) {
      await Network.clearBrowserCookies();
    }

    const cookieSyncEnabled = config.cookieSync && !manualLogin;
    if (cookieSyncEnabled) {
      logger('Syncing Google cookies from Chrome profile');
      const cookieCount = await syncCookiesForGemini(Network, config, logger);
      appliedCookies = cookieCount;
      logger(
        cookieCount > 0
          ? `Copied ${cookieCount} cookies from Chrome profile ${config.chromeProfile ?? 'Default'}`
          : 'No Google cookies found; continuing without session reuse',
      );
    } else {
      logger(
        manualLogin
          ? 'Skipping cookie sync (manual login mode); use the opened profile after signing in.'
          : 'Skipping cookie sync (disabled)',
      );
    }

    await raceWithDisconnect(navigateToGemini(Page, Runtime, config.url, logger));
    await raceWithDisconnect(
      ensureGoogleLoggedIn(Runtime, logger, { appliedCookies, manualLogin, timeoutMs: config.timeoutMs }),
    );
    await raceWithDisconnect(startNewChat(Runtime, logger));
    await raceWithDisconnect(ensureGeminiPromptReady(Runtime, config.inputTimeoutMs, logger));
    logger(`Gemini prompt ready (${promptText.length.toLocaleString()} chars queued)`);

    await captureRuntimeSnapshot(client, Runtime, chrome, chromeHost, logger, emitRuntimeHint, {
      setLastTargetId: (id) => { lastTargetId = id; },
      setLastUrl: (url) => { lastUrl = url; },
    });

    if (config.geminiMode) {
      await raceWithDisconnect(selectGeminiMode(Runtime, config.geminiMode, logger));
      await raceWithDisconnect(ensureGeminiPromptReady(Runtime, config.inputTimeoutMs, logger));
    }

    if (attachments.length > 0) {
      if (!DOM) {
        throw new Error('Chrome DOM domain unavailable while uploading attachments.');
      }
      const attachmentNames: string[] = [];
      for (const attachment of attachments) {
        logger(`Uploading attachment: ${attachment.displayPath}`);
        await raceWithDisconnect(uploadGeminiAttachment({ runtime: Runtime, dom: DOM }, attachment, logger));
        attachmentNames.push(path.basename(attachment.path));
      }
      const waitBudget = Math.max(config.inputTimeoutMs ?? 30_000, 30_000);
      await raceWithDisconnect(waitForGeminiAttachmentCompletion(Runtime, waitBudget, attachmentNames, logger));
      logger('All attachments uploaded');
    }

    await raceWithDisconnect(submitGeminiPrompt({ runtime: Runtime, input: Input }, promptText, logger));
    logger('Prompt submitted, waiting for response...');

    const response = await raceWithDisconnect(waitForGeminiResponse(Runtime, config.timeoutMs, logger));
    answerText = response.text;
    answerHtml = response.html ?? '';

    const markdown = await raceWithDisconnect(captureGeminiMarkdown(Runtime, logger)).catch(() => null);
    answerMarkdown = markdown ?? response.markdown ?? answerText;

    runStatus = 'complete';
    const tookMs = Date.now() - startedAt;

    return {
      answerText,
      answerMarkdown,
      answerHtml,
      tookMs,
      answerTokens: estimateTokenCount(answerText),
      answerChars: answerText.length,
      chromePid: chrome.pid,
      chromePort: chrome.port,
      chromeHost,
      userDataDir,
      chromeTargetId: lastTargetId,
      tabUrl: lastUrl,
      controllerPid: process.pid,
      geminiMode: config.geminiMode,
    };
  } catch (error) {
    const tookMs = Date.now() - startedAt;
    const normalizedError = error instanceof Error ? error : new Error(String(error));
    logger(`Gemini browser run failed after ${tookMs}ms: ${normalizedError.message}`);
    throw normalizedError;
  } finally {
    try {
      if (!connectionClosedUnexpectedly) {
        await client?.close();
      }
    } catch {
      // ignore
    }
    removeTerminationHooks?.();
    if (!effectiveKeepBrowser) {
      if (!connectionClosedUnexpectedly) {
        try {
          await chrome.kill();
        } catch {
          // ignore
        }
      }
      await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
      if (!connectionClosedUnexpectedly) {
        const totalSeconds = (Date.now() - startedAt) / 1000;
        logger(`Cleanup ${runStatus} - ${totalSeconds.toFixed(1)}s total`);
      }
    } else if (!connectionClosedUnexpectedly) {
      logger(`Chrome left running on port ${chrome.port} with profile ${userDataDir}`);
    }
  }
}

async function syncCookiesForGemini(
  Network: ChromeClient['Network'],
  config: ResolvedGeminiConfig,
  logger: BrowserLogger,
): Promise<number> {
  let total = 0;
  for (const url of GEMINI_COOKIE_URLS) {
    try {
      const count = await syncCookies(Network, url, config.chromeProfile ?? null, logger, {
        allowErrors: config.allowCookieErrors ?? true,
        filterNames: config.cookieNames ?? undefined,
        inlineCookies: config.inlineCookies ?? undefined,
        cookiePath: config.chromeCookiePath ?? undefined,
        skipDefaultUrls: true,
      });
      total += count;
    } catch (error) {
      if (!config.allowCookieErrors) {
        throw error;
      }
      logger(`Warning: Cookie sync failed for ${url}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return total;
}

function toBrowserConfig(config: ResolvedGeminiConfig): ResolvedBrowserConfig {
  return {
    chromeProfile: config.chromeProfile,
    chromePath: config.chromePath,
    chromeCookiePath: config.chromeCookiePath,
    url: config.url,
    chatgptUrl: config.url,
    timeoutMs: config.timeoutMs,
    debugPort: config.debugPort,
    inputTimeoutMs: config.inputTimeoutMs,
    cookieSync: config.cookieSync,
    cookieNames: config.cookieNames,
    inlineCookies: config.inlineCookies,
    inlineCookiesSource: config.inlineCookiesSource,
    headless: config.headless,
    keepBrowser: config.keepBrowser,
    hideWindow: config.hideWindow,
    desiredModel: null,
    debug: config.debug,
    allowCookieErrors: config.allowCookieErrors,
    remoteChrome: config.remoteChrome,
    manualLogin: config.manualLogin,
    manualLoginProfileDir: config.manualLoginProfileDir,
    extendedThinking: false,
  };
}

async function captureRuntimeSnapshot(
  client: Awaited<ReturnType<typeof connectToChrome>>,
  Runtime: Awaited<ReturnType<typeof connectToChrome>>['Runtime'],
  chrome: LaunchedChrome,
  chromeHost: string,
  logger: BrowserLogger,
  emitRuntimeHint: () => Promise<void>,
  state: {
    setLastTargetId: (id: string | undefined) => void;
    setLastUrl: (url: string | undefined) => void;
  },
): Promise<void> {
  try {
    if (client?.Target?.getTargetInfo) {
      const info = await client.Target.getTargetInfo({});
      state.setLastTargetId(info?.targetInfo?.targetId);
      state.setLastUrl(info?.targetInfo?.url);
    }
  } catch {
    // ignore
  }
  try {
    const { result } = await Runtime.evaluate({
      expression: 'location.href',
      returnByValue: true,
    });
    if (typeof result?.value === 'string') {
      state.setLastUrl(result.value);
    }
  } catch {
    // ignore
  }
  if (chrome?.port) {
    logger(`[reattach] chrome port=${chrome.port} host=${chromeHost}`);
    await emitRuntimeHint();
  }
}

async function pickAvailableDebugPort(preferredPort: number, logger: BrowserLogger): Promise<number> {
  const start = Number.isFinite(preferredPort) && preferredPort > 0 ? preferredPort : DEFAULT_DEBUG_PORT;
  for (let offset = 0; offset < 10; offset++) {
    const candidate = start + offset;
    if (await isPortAvailable(candidate)) {
      return candidate;
    }
  }
  const fallback = await findEphemeralPort();
  logger(`DevTools ports ${start}-${start + 9} are occupied; falling back to ${fallback}.`);
  return fallback;
}

async function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function findEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

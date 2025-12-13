import type { ChromeClient, BrowserLogger } from '../../types.js';
import {
  GEMINI_INPUT_SELECTORS,
  GEMINI_LOGIN_INDICATORS,
  GEMINI_READY_INDICATORS,
  GEMINI_NEW_CHAT_SELECTORS,
} from '../constants.js';
import { delay } from '../../utils.js';

export async function navigateToGemini(
  Page: ChromeClient['Page'],
  Runtime: ChromeClient['Runtime'],
  url: string,
  logger: BrowserLogger,
) {
  logger(`Navigating to ${url}`);
  await Page.navigate({ url });
  await waitForDocumentReady(Runtime, 45_000);
  // Refresh to clear any cached unauthenticated state
  await Page.reload();
  await waitForDocumentReady(Runtime, 45_000);
}

export async function startNewChat(
  Runtime: ChromeClient['Runtime'],
  logger: BrowserLogger,
): Promise<void> {
  const clickExpr = `(() => {
    const selectors = ${JSON.stringify(GEMINI_NEW_CHAT_SELECTORS)};
    for (const selector of selectors) {
      const btn = document.querySelector(selector);
      if (btn) {
        btn.click();
        return { clicked: true, selector };
      }
    }
    return { clicked: false };
  })()`;

  const result = await Runtime.evaluate({
    expression: clickExpr,
    returnByValue: true,
  });

  const outcome = result.result?.value as { clicked: boolean; selector?: string } | undefined;
  if (outcome?.clicked) {
    logger('Started new chat');
    await delay(500);
  } else {
    logger('New chat button not found (may already be on fresh chat)');
  }
}

export async function ensureGoogleLoggedIn(
  Runtime: ChromeClient['Runtime'],
  logger: BrowserLogger,
  options: { appliedCookies?: number | null; remoteSession?: boolean; manualLogin?: boolean; timeoutMs?: number } = {},
) {
  const { manualLogin = false, timeoutMs = 1_200_000 } = options;

  if (!manualLogin) {
    const maxAttempts = 10;
    const delayBetweenAttempts = 500;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const outcome = await Runtime.evaluate({
        expression: buildGoogleLoginProbeExpression(),
        awaitPromise: true,
        returnByValue: true,
      });
      const probe = normalizeLoginProbe(outcome.result?.value);
      if (probe.ok) {
        logger('Login check passed (Google account detected)');
        return;
      }

      if (attempt < maxAttempts - 1) {
        await delay(delayBetweenAttempts);
      }
    }

    const outcome = await Runtime.evaluate({
      expression: buildGoogleLoginProbeExpression(),
      awaitPromise: true,
      returnByValue: true,
    });
    const probe = normalizeLoginProbe(outcome.result?.value);
    const domLabel = probe.domLoginCta ? ' Sign-in button detected on page.' : '';
    const cookieHint = options.remoteSession
      ? 'The remote Chrome session is not signed into Google. Sign in there, then rerun.'
      : (options.appliedCookies ?? 0) === 0
        ? 'No Google cookies were applied; sign in to gemini.google.com in Chrome or pass inline cookies.'
        : 'Google login appears missing; open gemini.google.com in Chrome to refresh the session.';

    throw new Error(`Google session not detected.${domLabel} ${cookieHint}`);
  }

  const deadline = Date.now() + Math.min(timeoutMs, 20 * 60_000);
  let lastNotice = 0;
  while (Date.now() < deadline) {
    const outcome = await Runtime.evaluate({
      expression: buildGoogleLoginProbeExpression(),
      awaitPromise: true,
      returnByValue: true,
    });
    const probe = normalizeLoginProbe(outcome.result?.value);
    if (probe.ok) {
      logger('Login check passed (Google account detected)');
      return;
    }

    const now = Date.now();
    if (now - lastNotice > 5000) {
      logger('Manual login mode: please sign into gemini.google.com in the opened Chrome window; waiting for session...');
      lastNotice = now;
    }
    await delay(1000);
  }

  throw new Error('Manual login mode timed out waiting for Google session; please sign in and retry.');
}

export async function ensureGeminiPromptReady(
  Runtime: ChromeClient['Runtime'],
  timeoutMs: number,
  logger: BrowserLogger,
) {
  const ready = await waitForGeminiPrompt(Runtime, timeoutMs);
  if (!ready) {
    throw new Error('Gemini prompt input did not appear before timeout');
  }
}

async function waitForDocumentReady(Runtime: ChromeClient['Runtime'], timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { result } = await Runtime.evaluate({
      expression: `document.readyState`,
      returnByValue: true,
    });
    if (result?.value === 'complete' || result?.value === 'interactive') {
      return;
    }
    await delay(100);
  }
  throw new Error('Page did not reach ready state in time');
}

async function waitForGeminiPrompt(Runtime: ChromeClient['Runtime'], timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { result } = await Runtime.evaluate({
      expression: `(() => {
        const selectors = ${JSON.stringify(GEMINI_INPUT_SELECTORS)};
        for (const selector of selectors) {
          try {
            const node = document.querySelector(selector);
            if (node) {
              return true;
            }
          } catch {}
        }
        const readyIndicators = ${JSON.stringify(GEMINI_READY_INDICATORS)};
        for (const selector of readyIndicators) {
          try {
            const node = document.querySelector(selector);
            if (node) {
              return true;
            }
          } catch {}
        }
        return false;
      })()`,
      returnByValue: true,
    });
    if (result?.value) {
      return true;
    }
    await delay(200);
  }
  return false;
}

type LoginProbeResult = {
  ok: boolean;
  domLoginCta?: boolean;
  onAuthPage?: boolean;
};

function buildGoogleLoginProbeExpression(): string {
  return `(() => {
    const pageUrl = typeof location === 'object' && location?.href ? location.href : null;
    const onAuthPage =
      typeof location === 'object' &&
      typeof location.hostname === 'string' &&
      location.hostname.includes('accounts.google.com');

    const isLoggedIn = () => {
      // Check for PRO badge - only visible for logged-in PRO users
      const proBadge = document.querySelector('.right-section .pillbox button > .mdc-button__label');
      if (proBadge && proBadge.innerText?.trim() === 'PRO') {
        return true;
      }
      return false;
    };

    const hasLoginCta = () => {
      const candidates = Array.from(
        document.querySelectorAll(
          ${JSON.stringify(GEMINI_LOGIN_INDICATORS.join(', '))}
        ),
      );
      if (candidates.length > 0) return true;

      const textMatches = (text) => {
        if (!text) return false;
        const normalized = text.toLowerCase().trim();
        return ['sign in', 'signin', 'log in', 'login'].some((needle) =>
          normalized.startsWith(needle),
        );
      };
      const buttons = document.querySelectorAll('button, a');
      for (const node of buttons) {
        if (!(node instanceof HTMLElement)) continue;
        const label =
          node.textContent?.trim() ||
          node.getAttribute('aria-label') ||
          node.getAttribute('title') ||
          '';
        if (textMatches(label)) {
          return true;
        }
      }
      return false;
    };

    const loggedIn = isLoggedIn();
    const domLoginCta = !loggedIn && hasLoginCta();
    return {
      ok: loggedIn && !onAuthPage,
      domLoginCta,
      onAuthPage,
      loggedIn,
    };
  })()`;
}

function normalizeLoginProbe(raw: unknown): LoginProbeResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false };
  }
  const value = raw as Record<string, unknown>;
  return {
    ok: Boolean(value.ok),
    domLoginCta: Boolean(value.domLoginCta),
    onAuthPage: Boolean(value.onAuthPage),
  };
}

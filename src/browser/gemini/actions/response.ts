import type { ChromeClient, BrowserLogger } from '../../types.js';
import {
  GEMINI_RESPONSE_SELECTORS,
  GEMINI_RESPONSE_COMPLETE_INDICATORS,
  GEMINI_STOP_BUTTON_SELECTOR,
  GEMINI_COPY_BUTTON_SELECTORS,
} from '../constants.js';
import { delay } from '../../utils.js';
import { buildClickDispatcher } from '../../actions/domEvents.js';

export interface GeminiResponseResult {
  text: string;
  markdown: string;
  html?: string;
}

export async function waitForGeminiResponse(
  Runtime: ChromeClient['Runtime'],
  timeoutMs: number,
  logger: BrowserLogger,
): Promise<GeminiResponseResult> {
  logger('Waiting for Gemini response');
  const deadline = Date.now() + timeoutMs;
  let lastText = '';
  let stableCount = 0;
  const STABLE_THRESHOLD = 6;

  while (Date.now() < deadline) {
    const snapshot = await readGeminiSnapshot(Runtime);
    const currentText = snapshot?.text ?? '';

    const stopVisible = await isStopButtonVisible(Runtime);
    const actionsVisible = await areResponseActionsVisible(Runtime);

    if (!stopVisible && actionsVisible && currentText.length > 0) {
      logger('Response complete (stop button gone, actions visible)');
      return {
        text: currentText,
        markdown: snapshot?.markdown ?? currentText,
        html: snapshot?.html,
      };
    }

    if (currentText === lastText && currentText.length > 0) {
      stableCount++;
      if (stableCount >= STABLE_THRESHOLD && !stopVisible) {
        logger(`Response complete (stable for ${stableCount} cycles)`);
        return {
          text: currentText,
          markdown: snapshot?.markdown ?? currentText,
          html: snapshot?.html,
        };
      }
    } else {
      stableCount = 0;
      lastText = currentText;
    }

    await delay(400);
  }

  const finalSnapshot = await readGeminiSnapshot(Runtime);
  if (finalSnapshot?.text) {
    logger('Response captured at timeout (may be incomplete)');
    return {
      text: finalSnapshot.text,
      markdown: finalSnapshot.markdown ?? finalSnapshot.text,
      html: finalSnapshot.html,
    };
  }

  throw new Error('Timed out waiting for Gemini response');
}

interface GeminiSnapshot {
  text: string;
  markdown?: string;
  html?: string;
}

async function readGeminiSnapshot(Runtime: ChromeClient['Runtime']): Promise<GeminiSnapshot | null> {
  const { result } = await Runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_RESPONSE_SELECTORS)};

      const findLastResponse = () => {
        const modelTurns = document.querySelectorAll('[data-message-author="model"], .model-response, .model-turn');
        if (modelTurns.length > 0) {
          return modelTurns[modelTurns.length - 1];
        }
        for (const selector of SELECTORS) {
          try {
            const nodes = document.querySelectorAll(selector);
            if (nodes.length > 0) {
              return nodes[nodes.length - 1];
            }
          } catch {}
        }
        return null;
      };

      const response = findLastResponse();
      if (!response) {
        return null;
      }

      const text = response.innerText || response.textContent || '';
      const html = response.innerHTML || '';

      const markdownContainer = response.querySelector('.markdown, .markdown-content, [class*="markdown"]');
      const markdown = markdownContainer
        ? (markdownContainer.innerText || markdownContainer.textContent || '')
        : text;

      return { text: text.trim(), markdown: markdown.trim(), html };
    })()`,
    returnByValue: true,
  });

  if (result?.value && typeof result.value === 'object') {
    return result.value as GeminiSnapshot;
  }
  return null;
}

async function isStopButtonVisible(Runtime: ChromeClient['Runtime']): Promise<boolean> {
  const { result } = await Runtime.evaluate({
    expression: `(() => {
      const selector = ${JSON.stringify(GEMINI_STOP_BUTTON_SELECTOR)};
      const btn = document.querySelector(selector);
      return btn && btn.offsetParent !== null;
    })()`,
    returnByValue: true,
  });
  return Boolean(result?.value);
}

async function areResponseActionsVisible(Runtime: ChromeClient['Runtime']): Promise<boolean> {
  const { result } = await Runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_RESPONSE_COMPLETE_INDICATORS)};
      for (const selector of SELECTORS) {
        try {
          const node = document.querySelector(selector);
          if (node && node.offsetParent !== null) {
            return true;
          }
        } catch {}
      }
      return false;
    })()`,
    returnByValue: true,
  });
  return Boolean(result?.value);
}

export async function captureGeminiMarkdown(
  Runtime: ChromeClient['Runtime'],
  logger: BrowserLogger,
): Promise<string | null> {
  const { result } = await Runtime.evaluate({
    expression: `(async () => {
      ${buildClickDispatcher()}
      const COPY_SELECTORS = ${JSON.stringify(GEMINI_COPY_BUTTON_SELECTORS)};

      let captured = null;
      const originalWriteText = navigator.clipboard.writeText;
      navigator.clipboard.writeText = async (text) => {
        captured = text;
        return originalWriteText.call(navigator.clipboard, text);
      };

      try {
        // Find all copy buttons and click the LAST one (model's latest response)
        for (const selector of COPY_SELECTORS) {
          try {
            const btns = document.querySelectorAll(selector);
            if (btns.length > 0) {
              const lastBtn = btns[btns.length - 1];
              if (lastBtn && lastBtn.offsetParent !== null) {
                dispatchClickSequence(lastBtn);
                await new Promise(r => setTimeout(r, 300));
                if (captured) {
                  return { success: true, markdown: captured };
                }
              }
            }
          } catch {}
        }
        return { success: false, status: 'no-copy-button' };
      } finally {
        navigator.clipboard.writeText = originalWriteText;
      }
    })()`,
    returnByValue: true,
    awaitPromise: true,
  });

  if (result?.value?.success && typeof result.value.markdown === 'string') {
    logger('Captured markdown via clipboard intercept');
    return result.value.markdown;
  }
  return null;
}

export async function extractGeminiResponseDirect(Runtime: ChromeClient['Runtime']): Promise<string | null> {
  const snapshot = await readGeminiSnapshot(Runtime);
  return snapshot?.text ?? null;
}

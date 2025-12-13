import type { ChromeClient, BrowserLogger } from '../../types.js';
import {
  GEMINI_INPUT_SELECTORS,
  GEMINI_SEND_BUTTON_SELECTORS,
} from '../constants.js';
import { delay } from '../../utils.js';
import { buildClickDispatcher } from '../../actions/domEvents.js';

const ENTER_KEY_EVENT = {
  key: 'Enter',
  code: 'Enter',
  windowsVirtualKeyCode: 13,
  nativeVirtualKeyCode: 13,
} as const;
const ENTER_KEY_TEXT = '\r';

export async function submitGeminiPrompt(
  deps: { runtime: ChromeClient['Runtime']; input: ChromeClient['Input'] },
  prompt: string,
  logger: BrowserLogger,
) {
  const { runtime, input } = deps;

  await waitForDomReady(runtime);
  const encodedPrompt = JSON.stringify(prompt);
  const focusResult = await runtime.evaluate({
    expression: `(() => {
      ${buildClickDispatcher()}
      const SELECTORS = ${JSON.stringify(GEMINI_INPUT_SELECTORS)};
      const focusNode = (node) => {
        if (!node) {
          return false;
        }
        dispatchClickSequence(node);
        if (typeof node.focus === 'function') {
          node.focus();
        }
        const doc = node.ownerDocument;
        const selection = doc?.getSelection?.();
        if (selection) {
          const range = doc.createRange();
          range.selectNodeContents(node);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        return true;
      };

      for (const selector of SELECTORS) {
        try {
          const node = document.querySelector(selector);
          if (!node) continue;
          if (focusNode(node)) {
            return { focused: true, selector };
          }
        } catch {}
      }
      return { focused: false };
    })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (!focusResult.result?.value?.focused) {
    throw new Error('Failed to focus Gemini prompt input');
  }
  logger(`Focused input using selector: ${focusResult.result?.value?.selector}`);

  await input.insertText({ text: prompt });
  await delay(500);

  const verification = await runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_INPUT_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const node = document.querySelector(selector);
          if (node) {
            const text = node.innerText || node.textContent || node.value || '';
            if (text.trim()) {
              return { text: text.trim(), found: true };
            }
          }
        } catch {}
      }
      return { text: '', found: false };
    })()`,
    returnByValue: true,
  });

  const observedText = verification.result?.value?.text ?? '';
  if (!observedText) {
    await runtime.evaluate({
      expression: `(() => {
        const SELECTORS = ${JSON.stringify(GEMINI_INPUT_SELECTORS)};
        for (const selector of SELECTORS) {
          try {
            const node = document.querySelector(selector);
            if (node) {
              if (node.tagName === 'TEXTAREA' || node.tagName === 'INPUT') {
                node.value = ${encodedPrompt};
              } else {
                node.textContent = ${encodedPrompt};
              }
              node.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${encodedPrompt}, inputType: 'insertFromPaste' }));
              node.dispatchEvent(new Event('change', { bubbles: true }));
              return true;
            }
          } catch {}
        }
        return false;
      })()`,
    });
  }

  const clicked = await attemptSendButton(runtime, logger);
  if (!clicked) {
    await input.dispatchKeyEvent({
      type: 'keyDown',
      ...ENTER_KEY_EVENT,
      text: ENTER_KEY_TEXT,
      unmodifiedText: ENTER_KEY_TEXT,
    });
    await input.dispatchKeyEvent({
      type: 'keyUp',
      ...ENTER_KEY_EVENT,
    });
    logger('Submitted prompt via Enter key (send button not found or disabled)');
  }

  await verifyPromptCommitted(runtime, prompt, logger);
}

async function attemptSendButton(runtime: ChromeClient['Runtime'], logger: BrowserLogger): Promise<boolean> {
  const { result } = await runtime.evaluate({
    expression: `(() => {
      ${buildClickDispatcher()}
      const SELECTORS = ${JSON.stringify(GEMINI_SEND_BUTTON_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const btn = document.querySelector(selector);
          if (btn && !btn.disabled && btn.offsetParent !== null) {
            dispatchClickSequence(btn);
            return { clicked: true, selector };
          }
        } catch {}
      }
      return { clicked: false };
    })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result?.value?.clicked) {
    logger(`Clicked send button: ${result.value.selector}`);
    return true;
  }
  return false;
}

async function verifyPromptCommitted(
  runtime: ChromeClient['Runtime'],
  prompt: string,
  logger: BrowserLogger,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  const promptSnippet = prompt.slice(0, 100).trim();

  while (Date.now() < deadline) {
    const { result } = await runtime.evaluate({
      expression: `(() => {
        const userTurns = document.querySelectorAll('[data-message-author="user"], .user-turn, .user-message');
        for (const turn of userTurns) {
          const text = turn.innerText || turn.textContent || '';
          if (text.includes(${JSON.stringify(promptSnippet)})) {
            return { committed: true };
          }
        }
        const inputs = document.querySelectorAll(${JSON.stringify(GEMINI_INPUT_SELECTORS.join(', '))});
        for (const input of inputs) {
          const text = input.innerText || input.textContent || input.value || '';
          if (!text.trim()) {
            return { committed: true, inputCleared: true };
          }
        }
        return { committed: false };
      })()`,
      returnByValue: true,
    });
    if (result?.value?.committed) {
      logger('Prompt committed to conversation');
      return;
    }
    await delay(300);
  }
  logger('Warning: Could not verify prompt commitment, continuing anyway');
}

async function waitForDomReady(runtime: ChromeClient['Runtime']): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { result } = await runtime.evaluate({
      expression: `document.readyState`,
      returnByValue: true,
    });
    if (result?.value === 'complete' || result?.value === 'interactive') {
      return;
    }
    await delay(100);
  }
}

export async function clearGeminiComposer(runtime: ChromeClient['Runtime'], logger: BrowserLogger): Promise<void> {
  await runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_INPUT_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const node = document.querySelector(selector);
          if (node) {
            if (node.tagName === 'TEXTAREA' || node.tagName === 'INPUT') {
              node.value = '';
            } else {
              node.textContent = '';
            }
            node.dispatchEvent(new InputEvent('input', { bubbles: true }));
            node.dispatchEvent(new Event('change', { bubbles: true }));
          }
        } catch {}
      }
    })()`,
  });
  logger('Cleared Gemini composer');
}

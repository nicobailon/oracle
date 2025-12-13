import type { ChromeClient, BrowserLogger } from '../../types.js';
import type { GeminiMode } from '../types.js';
import { GEMINI_THINKING_DROPDOWN_SELECTORS, GEMINI_THINKING_MENU_SELECTORS } from '../constants.js';
import { delay } from '../../utils.js';
import { buildClickDispatcher } from '../../actions/domEvents.js';

export async function selectGeminiMode(
  Runtime: ChromeClient['Runtime'],
  mode: GeminiMode,
  logger: BrowserLogger,
): Promise<'already-selected' | 'switched' | 'option-not-found' | 'dropdown-missing'> {
  const { result } = await Runtime.evaluate({
    expression: buildModeSelectionExpression(mode),
    returnByValue: true,
    awaitPromise: true,
  });

  const status = result?.value?.status ?? 'unknown';
  const selectedText = result?.value?.selectedText ?? '';

  switch (status) {
    case 'already-selected':
      logger(`Gemini mode already set to: ${selectedText || mode}`);
      return 'already-selected';
    case 'switched':
      logger(`Switched Gemini mode to: ${selectedText || mode}`);
      return 'switched';
    case 'option-not-found':
      logger(`Warning: Could not find "${mode}" option in Thinking dropdown`);
      return 'option-not-found';
    case 'dropdown-missing':
      logger('Warning: Thinking dropdown not found on page');
      return 'dropdown-missing';
    default:
      logger(`Mode selection returned unknown status: ${status}`);
      return 'option-not-found';
  }
}

function buildModeSelectionExpression(mode: GeminiMode): string {
  const targetText = mode === 'fast' ? 'Fast' : 'Thinking with 3 Pro';
  const altTargetText = mode === 'fast' ? 'Fast' : 'Thinking';

  return `(async () => {
    ${buildClickDispatcher()}

    const findDropdown = () => {
      const selectors = ${JSON.stringify(GEMINI_THINKING_DROPDOWN_SELECTORS)};
      for (const selector of selectors) {
        try {
          const nodes = document.querySelectorAll(selector);
          for (const node of nodes) {
            const text = (node.innerText || node.textContent || '').toLowerCase();
            const label = (node.getAttribute('aria-label') || '').toLowerCase();
            if (text.includes('thinking') || label.includes('thinking') || label.includes('model')) {
              return node;
            }
          }
        } catch {}
      }
      const buttons = document.querySelectorAll('button[aria-haspopup]');
      for (const btn of buttons) {
        const text = (btn.innerText || btn.textContent || '').toLowerCase();
        if (text.includes('thinking') || text.includes('fast')) {
          return btn;
        }
      }
      return null;
    };

    const dropdown = findDropdown();
    if (!dropdown) {
      return { status: 'dropdown-missing' };
    }

    const currentText = (dropdown.innerText || dropdown.textContent || '').trim();
    const target = ${JSON.stringify(targetText)};
    const altTarget = ${JSON.stringify(altTargetText)};

    if (currentText.toLowerCase().includes(target.toLowerCase()) ||
        currentText.toLowerCase().includes(altTarget.toLowerCase())) {
      if (${JSON.stringify(mode)} === 'thinking' && currentText.toLowerCase().includes('thinking')) {
        return { status: 'already-selected', selectedText: currentText };
      }
      if (${JSON.stringify(mode)} === 'fast' && currentText.toLowerCase().includes('fast')) {
        return { status: 'already-selected', selectedText: currentText };
      }
    }

    dispatchClickSequence(dropdown);
    await new Promise(r => setTimeout(r, 300));

    const findMenu = () => {
      const menuSelectors = ['[role="listbox"]', '[role="menu"]', '[data-radix-collection-root]'];
      for (const sel of menuSelectors) {
        const menu = document.querySelector(sel);
        if (menu && menu.offsetParent !== null) {
          return menu;
        }
      }
      return null;
    };

    let menu = null;
    for (let i = 0; i < 10; i++) {
      menu = findMenu();
      if (menu) break;
      await new Promise(r => setTimeout(r, 100));
    }

    if (!menu) {
      return { status: 'dropdown-missing' };
    }

    const options = menu.querySelectorAll('[role="option"], [role="menuitem"], [role="menuitemradio"], button');
    let targetOption = null;

    for (const opt of options) {
      const optText = (opt.innerText || opt.textContent || '').trim().toLowerCase();
      if (${JSON.stringify(mode)} === 'fast') {
        if (optText.includes('fast') && !optText.includes('thinking')) {
          targetOption = opt;
          break;
        }
      } else {
        if (optText.includes('thinking with 3 pro') || optText.includes('thinking')) {
          targetOption = opt;
          break;
        }
      }
    }

    if (!targetOption) {
      document.body.click();
      return { status: 'option-not-found' };
    }

    const isSelected =
      targetOption.getAttribute('aria-checked') === 'true' ||
      targetOption.getAttribute('aria-selected') === 'true' ||
      targetOption.getAttribute('data-state') === 'checked' ||
      targetOption.querySelector('svg[data-testid*="check"], .check-icon');

    if (isSelected) {
      document.body.click();
      return { status: 'already-selected', selectedText: targetOption.innerText || targetOption.textContent };
    }

    dispatchClickSequence(targetOption);
    await new Promise(r => setTimeout(r, 200));

    return { status: 'switched', selectedText: targetOption.innerText || targetOption.textContent };
  })()`;
}

export async function ensureThinkingMode(
  Runtime: ChromeClient['Runtime'],
  logger: BrowserLogger,
): Promise<void> {
  const result = await selectGeminiMode(Runtime, 'thinking', logger);
  if (result === 'option-not-found' || result === 'dropdown-missing') {
    logger('Proceeding without mode selection (dropdown not available)');
  }
}

export async function ensureFastMode(
  Runtime: ChromeClient['Runtime'],
  logger: BrowserLogger,
): Promise<void> {
  const result = await selectGeminiMode(Runtime, 'fast', logger);
  if (result === 'option-not-found' || result === 'dropdown-missing') {
    logger('Proceeding without mode selection (dropdown not available)');
  }
}

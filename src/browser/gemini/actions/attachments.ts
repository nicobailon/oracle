import path from 'node:path';
import type { ChromeClient, BrowserAttachment, BrowserLogger } from '../../types.js';
import {
  GEMINI_FILE_INPUT_SELECTORS,
  GEMINI_UPLOAD_STATUS_SELECTORS,
  GEMINI_ATTACHMENT_CHIP_SELECTORS,
  GEMINI_SEND_BUTTON_SELECTORS,
} from '../constants.js';
import { delay } from '../../utils.js';

export async function uploadGeminiAttachment(
  deps: { runtime: ChromeClient['Runtime']; dom?: ChromeClient['DOM'] },
  attachment: BrowserAttachment,
  logger: BrowserLogger,
): Promise<void> {
  const { runtime, dom } = deps;
  if (!dom) {
    throw new Error('DOM domain unavailable while uploading attachments.');
  }

  const expectedName = path.basename(attachment.path);

  if (await isAttachmentPresent(runtime, expectedName)) {
    logger(`Attachment already present: ${expectedName}`);
    return;
  }

  await openAttachmentMenu(runtime);
  await delay(300);

  const fileInputNodeId = await findAndMarkFileInput(runtime, dom);
  if (!fileInputNodeId) {
    throw new Error('Could not locate file input element for Gemini attachment upload');
  }

  logger(`Uploading: ${attachment.displayPath}`);
  await dom.setFileInputFiles({
    nodeId: fileInputNodeId,
    files: [attachment.path],
  });

  await dispatchFileInputEvents(runtime);
  await delay(300);

  const uploaded = await waitForAttachmentAnchor(runtime, expectedName, 30_000);
  if (!uploaded) {
    logger(`Warning: Could not confirm attachment "${expectedName}" appeared`);
  }
}

async function isAttachmentPresent(runtime: ChromeClient['Runtime'], name: string): Promise<boolean> {
  const { result } = await runtime.evaluate({
    expression: `(() => {
      const expected = ${JSON.stringify(name.toLowerCase())};
      const chipSelectors = ${JSON.stringify(GEMINI_ATTACHMENT_CHIP_SELECTORS)};

      for (const selector of chipSelectors) {
        try {
          const chips = document.querySelectorAll(selector);
          for (const chip of chips) {
            const text = (chip.innerText || chip.textContent || '').toLowerCase();
            if (text.includes(expected)) {
              return true;
            }
          }
        } catch {}
      }

      const inputs = document.querySelectorAll('input[type="file"]');
      for (const input of inputs) {
        const files = input.files || [];
        for (const file of files) {
          if (file?.name?.toLowerCase?.().includes(expected)) {
            return true;
          }
        }
      }

      return false;
    })()`,
    returnByValue: true,
  });
  return Boolean(result?.value);
}

async function openAttachmentMenu(runtime: ChromeClient['Runtime']): Promise<void> {
  await runtime.evaluate({
    expression: `(() => {
      const selectors = [
        'button[aria-label*="Add"]',
        'button[aria-label*="attach"]',
        'button[aria-label*="file"]',
        'button[aria-label*="upload"]',
        '[data-testid*="add"]',
        '[data-testid*="attach"]',
        '[data-testid*="upload"]',
        'button:has(svg[data-testid*="add"])',
        '.add-button',
        '.attachment-button',
      ];
      for (const selector of selectors) {
        try {
          const btn = document.querySelector(selector);
          if (btn instanceof HTMLElement) {
            btn.click();
            return true;
          }
        } catch {}
      }
      return false;
    })()`,
    returnByValue: true,
  });
}

async function findAndMarkFileInput(
  runtime: ChromeClient['Runtime'],
  dom: ChromeClient['DOM'],
): Promise<number | null> {
  const { result } = await runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_FILE_INPUT_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const input = document.querySelector(selector);
          if (input) {
            input.setAttribute('data-oracle-gemini-upload', 'true');
            return true;
          }
        } catch {}
      }
      return false;
    })()`,
    returnByValue: true,
  });

  if (!result?.value) {
    return null;
  }

  const doc = await dom.getDocument();
  const { nodeId } = await dom.querySelector({
    nodeId: doc.root.nodeId,
    selector: '[data-oracle-gemini-upload="true"]',
  });

  return nodeId ?? null;
}

async function dispatchFileInputEvents(runtime: ChromeClient['Runtime']): Promise<void> {
  await runtime.evaluate({
    expression: `(() => {
      const input = document.querySelector('[data-oracle-gemini-upload="true"]');
      if (input) {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`,
  });
}

async function waitForAttachmentAnchor(
  runtime: ChromeClient['Runtime'],
  filename: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const expectedLower = filename.toLowerCase();

  while (Date.now() < deadline) {
    const { result } = await runtime.evaluate({
      expression: `(() => {
        const expected = ${JSON.stringify(expectedLower)};
        const chipSelectors = ${JSON.stringify(GEMINI_ATTACHMENT_CHIP_SELECTORS)};

        for (const selector of chipSelectors) {
          try {
            const chips = document.querySelectorAll(selector);
            for (const chip of chips) {
              const text = (chip.innerText || chip.textContent || '').toLowerCase();
              if (text.includes(expected)) {
                return true;
              }
            }
          } catch {}
        }

        const containers = document.querySelectorAll('[class*="attachment"], [class*="file"], [class*="upload"]');
        for (const container of containers) {
          const text = (container.innerText || container.textContent || '').toLowerCase();
          if (text.includes(expected)) {
            return true;
          }
        }

        return false;
      })()`,
      returnByValue: true,
    });

    if (result?.value) {
      return true;
    }
    await delay(300);
  }
  return false;
}

export async function waitForGeminiAttachmentCompletion(
  runtime: ChromeClient['Runtime'],
  timeoutMs: number,
  expectedNames: string[],
  logger: BrowserLogger,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const uploading = await isUploadInProgress(runtime);
    const sendEnabled = await isSendButtonEnabled(runtime);

    if (!uploading && sendEnabled) {
      const allPresent = await Promise.all(
        expectedNames.map((name) => isAttachmentPresent(runtime, name)),
      );
      if (allPresent.every(Boolean)) {
        logger('All attachments uploaded and ready');
        return;
      }
    }
    await delay(300);
  }

  logger('Warning: Attachment completion check timed out, proceeding anyway');
}

async function isUploadInProgress(runtime: ChromeClient['Runtime']): Promise<boolean> {
  const { result } = await runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_UPLOAD_STATUS_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const el = document.querySelector(selector);
          if (el && el.offsetParent !== null) {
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

async function isSendButtonEnabled(runtime: ChromeClient['Runtime']): Promise<boolean> {
  const { result } = await runtime.evaluate({
    expression: `(() => {
      const SELECTORS = ${JSON.stringify(GEMINI_SEND_BUTTON_SELECTORS)};
      for (const selector of SELECTORS) {
        try {
          const btn = document.querySelector(selector);
          if (btn && !btn.disabled && btn.offsetParent !== null) {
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

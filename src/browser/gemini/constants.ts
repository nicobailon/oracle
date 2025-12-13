export const GEMINI_URL = 'https://gemini.google.com/app';
export const GEMINI_COOKIE_URLS = [
  'https://gemini.google.com',
  'https://accounts.google.com',
  'https://google.com',
];

export const GEMINI_INPUT_SELECTORS = [
  '.ql-editor.textarea[contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"][aria-label*="Enter a prompt"]',
  'div[contenteditable="true"][data-placeholder="Ask Gemini"]',
  'rich-textarea .ql-editor[contenteditable="true"]',
  '.text-input-field_textarea-wrapper [contenteditable="true"]',
  'div[contenteditable="true"][aria-multiline="true"]',
  '[contenteditable="true"]',
];

export const GEMINI_RESPONSE_SELECTORS = [
  'message-content .markdown',
  '.markdown.markdown-main-panel',
  '[id^="model-response-message-content"] .markdown',
  'model-response message-content .markdown',
  '.response-container .markdown',
  'message-content',
  '[data-message-author="model"]',
];

export const GEMINI_SEND_BUTTON_SELECTORS = [
  'button.send-button[aria-label="Send message"]',
  'button[aria-label="Send message"]',
  '.send-button-container button.send-button',
  'button:has(mat-icon[data-mat-icon-name="send"])',
  'mat-icon[data-mat-icon-name="send"]',
  '.send-button',
];

export const GEMINI_STOP_BUTTON_SELECTOR = 'button[aria-label="Stop response"]';

export const GEMINI_STOP_BUTTON_SELECTORS = [
  'button[aria-label="Stop response"]',
  '.stop-icon[aria-label="Stop response"]',
  'button:has(mat-icon[data-mat-icon-name="stop"])',
  'mat-icon[data-mat-icon-name="stop"]',
  'button[aria-label*="Stop"]',
];

export const GEMINI_FILE_INPUT_SELECTORS = [
  'input.hidden-local-file-image-selector-button[type="file"]',
  'button[xapfileselectortrigger] + input[type="file"]',
  '.file-uploader input[type="file"]',
  'input[type="file"]',
];

export const GEMINI_UPLOAD_BUTTON_SELECTORS = [
  'button[aria-label="Open upload file menu"]',
  '[data-test-id="local-images-files-uploader-button"]',
  '.file-uploader button[aria-label*="upload"]',
  'button:has(mat-icon[data-mat-icon-name="attach_file"])',
];

export const GEMINI_UPLOAD_MENU_ITEM_SELECTOR = '.menu-text';

export const GEMINI_THINKING_DROPDOWN_SELECTORS = [
  '[data-test-id="bard-mode-menu-button"]',
  'button.input-area-switch',
  '.pill-ui-logo-container button[aria-haspopup="menu"]',
  'button[aria-controls="mat-menu-panel-1"]',
];

export const GEMINI_THINKING_MENU_SELECTORS = {
  container: '[data-test-id="desktop-nested-mode-menu"]',
  containerFallback: 'mat-menu[role="menu"]',
  fastOption: '[data-test-id="bard-mode-option-fast"]',
  thinkingOption: '[data-test-id="bard-mode-option-thinkingwith3Pro"]',
  selectedIndicator: '[aria-checked="true"]',
};

export const GEMINI_COPY_BUTTON_SELECTORS = [
  'copy-button button[data-test-id="copy-button"]',
  '[data-test-id="copy-button"]',
  'button[aria-label="Copy response"]',
  'copy-button button[aria-label*="Copy"]',
  'button:has(mat-icon[data-mat-icon-name="content_copy"])',
];

export const GEMINI_SHARE_EXPORT_SELECTORS = {
  button: 'button[aria-label*="Share"]',
  menu: '[role="menu"]',
  copyContent: '[role="menuitem"]:has-text("Copy")',
};

export const GEMINI_LOGIN_INDICATORS = [
  'a[href*="accounts.google.com/ServiceLogin"]',
  'a[href*="accounts.google.com/signin"]',
  'button[data-testid="sign-in-button"]',
];

export const GEMINI_READY_INDICATORS = [
  '.ql-editor[contenteditable="true"]',
  'div[contenteditable="true"][data-placeholder="Ask Gemini"]',
  'button.send-button[aria-label="Send message"]',
];

export const GEMINI_RESPONSE_COMPLETE_INDICATORS = [
  'copy-button button[data-test-id="copy-button"]',
  '.response-footer.has-thoughts.complete',
  'button[aria-label="Copy response"]',
  '.response-actions button',
];

export const GEMINI_UPLOAD_STATUS_SELECTORS = [
  '[data-state="uploading"]',
  '[aria-label*="uploading"]',
  '.upload-progress',
  '[role="progressbar"]',
];

export const GEMINI_ATTACHMENT_CHIP_SELECTORS = [
  '.attachment-chip',
  '[data-testid*="attachment"]',
  '.file-chip',
  '.uploaded-file',
];

export const GEMINI_NEW_CHAT_SELECTORS = [
  'side-navigation-content .overflow-container side-nav-action-button > button[aria-label="New chat"]',
  'button[aria-label="New chat"]',
  '[data-test-id="new-chat-button"]',
];

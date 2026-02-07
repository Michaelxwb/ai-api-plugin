import { ElementLocators, SendMessageCommand } from '../types/messages';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const findElementBySelector = (selector: string): HTMLElement | null => {
  if (!selector) return null;
  const el = document.querySelector(selector);
  return el instanceof HTMLElement ? el : null;
};

const findElementByXPath = (xpath?: string): HTMLElement | null => {
  if (!xpath) return null;
  const result = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
  const node = result.singleNodeValue;
  return node instanceof HTMLElement ? node : null;
};

const resolveElement = (selector: string, xpath?: string): HTMLElement | null => {
  return findElementBySelector(selector) || findElementByXPath(xpath);
};

const isTextControl = (element: HTMLElement): element is HTMLTextAreaElement | HTMLInputElement => {
  return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;
};

const resolveEditableElement = (element: HTMLElement): HTMLElement => {
  if (isTextControl(element)) return element;
  const attr = element.getAttribute('contenteditable');
  if (attr === 'true' || attr === 'plaintext-only' || attr === '') return element;
  const host = element.closest('[contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""]');
  return host instanceof HTMLElement ? host : element;
};

const isContentEditableElement = (element: HTMLElement): boolean => {
  if (element.isContentEditable) return true;
  const attr = element.getAttribute('contenteditable');
  return attr === 'true' || attr === 'plaintext-only' || attr === '';
};

const normalizeText = (text: string): string => text.replace(/\u200b/g, '').replace(/\r\n/g, '\n');

const readElementText = (element: HTMLElement): string => {
  if (isTextControl(element)) return element.value || '';
  if (isContentEditableElement(element)) return element.textContent || '';
  return element.textContent || '';
};

const selectAllContent = (element: HTMLElement): void => {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  selection?.removeAllRanges();
  selection?.addRange(range);
};

const placeCaretAtEnd = (element: HTMLElement): void => {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(range);
};

const dispatchBeforeInput = (element: HTMLElement, text: string, inputType = 'insertText'): boolean => {
  try {
    const event = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      data: text,
      inputType
    });
    element.dispatchEvent(event);
    return !event.defaultPrevented;
  } catch {
    return true;
  }
};

const dispatchTextInputEvents = (element: HTMLElement, text?: string | null, inputType = 'insertText'): void => {
  try {
    if (text === undefined || text === null) {
      throw new Error('no input data');
    }
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: text }));
  } catch {
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  element.dispatchEvent(new Event('change', { bubbles: true }));
  element.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
};

const tryExecCommandInsertText = (text: string): boolean => {
  try {
    if (typeof document.execCommand !== 'function') return false;
    return document.execCommand('insertText', false, text);
  } catch {
    return false;
  }
};

const tryDispatchPaste = (element: HTMLElement, text: string): boolean => {
  try {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const pasteEvent = new ClipboardEvent('paste', {
      clipboardData: data,
      bubbles: true,
      cancelable: true
    });
    return element.dispatchEvent(pasteEvent);
  } catch {
    return false;
  }
};

const setTextControlValue = (element: HTMLTextAreaElement | HTMLInputElement, text: string): void => {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value');
  if (descriptor?.set) {
    descriptor.set.call(element, text);
  } else {
    element.value = text;
  }
  dispatchTextInputEvents(element, text);
};

const typeTextByCharacter = async (element: HTMLElement, text: string): Promise<void> => {
  if (!text) return;
  if (isTextControl(element)) {
    let current = element.value || '';
    for (const char of text) {
      current += char;
      setTextControlValue(element, current);
      await delay(0);
    }
    return;
  }

  if (isContentEditableElement(element)) {
    element.focus();
    placeCaretAtEnd(element);
    for (const char of text) {
      const inserted = tryExecCommandInsertText(char);
      if (!inserted) {
        const shouldUpdate = dispatchBeforeInput(element, char, 'insertText');
        if (shouldUpdate) {
          element.textContent = (element.textContent || '') + char;
        }
        dispatchTextInputEvents(element, char, 'insertText');
      }
      await delay(0);
    }
  }
};

const setContentEditableValue = async (element: HTMLElement, text: string): Promise<void> => {
  element.focus();
  selectAllContent(element);

  if (tryExecCommandInsertText(text)) {
    placeCaretAtEnd(element);
    // execCommand already fires native InputEvent, only dispatch change for frameworks
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  tryDispatchPaste(element, text);
  await delay(0);

  if (normalizeText(readElementText(element)) === normalizeText(text)) {
    // 内容已经匹配时只触发最小输入事件，避免某些富文本重复追加
    dispatchTextInputEvents(element, null, 'insertText');
    placeCaretAtEnd(element);
    return;
  }

  const shouldUpdate = dispatchBeforeInput(element, text, 'insertText');
  if (shouldUpdate) {
    element.textContent = text;
  }
  dispatchTextInputEvents(element, null, 'insertText');

  placeCaretAtEnd(element);
};

const setControlledValue = async (element: HTMLElement, text: string): Promise<void> => {
  if (isTextControl(element)) {
    setTextControlValue(element, text);
    return;
  }

  if (isContentEditableElement(element)) {
    await setContentEditableValue(element, text);
    return;
  }

  element.textContent = text;
  dispatchTextInputEvents(element, text);
};

const isElementDisabled = (element: HTMLElement): boolean => {
  if (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) return element.disabled;
  if (element.hasAttribute('disabled')) return true;
  const aria = element.getAttribute('aria-disabled');
  if (aria === 'true' || aria === '1') return true;
  const className = element.className || '';
  return typeof className === 'string' && /\bdisabled\b|\bis-disabled\b/i.test(className);
};

const triggerSend = (buttonElement: HTMLElement, inputElement?: HTMLElement): void => {
  buttonElement.click();

  if (inputElement) {
    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    });
    const enterPress = new KeyboardEvent('keypress', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    });
    const enterUp = new KeyboardEvent('keyup', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true
    });
    inputElement.dispatchEvent(enterEvent);
    inputElement.dispatchEvent(enterPress);
    inputElement.dispatchEvent(enterUp);
  }
};

const isInputCleared = (element: HTMLElement): boolean => {
  const text = normalizeText(readElementText(element)).trim();
  return text === '';
};

const snapshotReplyArea = (replyArea?: Element | null): string => {
  if (!replyArea) return '';
  const text = normalizeText(replyArea.textContent || '').trim();
  if (!text) return '';
  const tail = text.slice(-200);
  return `${text.length}:${tail}`;
};

const waitForNewChatReady = async (options: {
  inputLocator: ElementLocators['input'];
  replyLocator?: ElementLocators['replyArea'];
  urlBefore: string;
  initialReplySnapshot: string;
  timeoutMs: number;
  pollIntervalMs: number;
}): Promise<boolean> => {
  const { inputLocator, replyLocator, urlBefore, initialReplySnapshot, timeoutMs, pollIntervalMs } = options;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    await delay(pollIntervalMs);

    if (window.location.href !== urlBefore) {
      return true;
    }

    const rawInput = resolveElement(inputLocator.selector, inputLocator.xpath);
    const inputElement = rawInput ? resolveEditableElement(rawInput) : null;
    const replyElement = replyLocator ? resolveElement(replyLocator.selector, replyLocator.xpath) : null;
    const currentSnapshot = snapshotReplyArea(replyElement);

    if (currentSnapshot && currentSnapshot !== initialReplySnapshot) {
      return true;
    }

    if (inputElement && normalizeText(readElementText(inputElement)).trim() === '') {
      if (!replyElement) return true;
      if (!currentSnapshot) return true;
      if (currentSnapshot !== initialReplySnapshot) return true;
    }
  }

  return false;
};

const waitForSendSignal = async (options: {
  inputElement: HTMLElement;
  buttonElement?: HTMLElement | null;
  buttonInitiallyDisabled: boolean;
  replyAreaElement?: Element | null;
  initialReplySnapshot: string;
  timeoutMs: number;
  pollIntervalMs: number;
}): Promise<boolean> => {
  const {
    inputElement,
    buttonElement,
    buttonInitiallyDisabled,
    replyAreaElement,
    initialReplySnapshot,
    timeoutMs,
    pollIntervalMs
  } = options;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    await delay(pollIntervalMs);

    if (isInputCleared(inputElement)) {
      return true;
    }

    if (buttonElement && !buttonInitiallyDisabled && isElementDisabled(buttonElement)) {
      return true;
    }

    if (replyAreaElement) {
      const currentSnapshot = snapshotReplyArea(replyAreaElement);
      if (currentSnapshot && currentSnapshot !== initialReplySnapshot) {
        return true;
      }
    }
  }

  return false;
};

export const sendMessage = async (command: SendMessageCommand): Promise<{ success: boolean; error?: string }> => {
  const locators: ElementLocators = command.payload.locators;
  const shouldStartNewChat = Boolean(command.payload.startNewChat);

  if (shouldStartNewChat) {
    const createChatLocator = locators.createChat;
    if (!createChatLocator || (!createChatLocator.selector && !createChatLocator.xpath)) {
      return { success: false, error: 'Create chat locator missing' };
    }
    const createChatElement = resolveElement(createChatLocator.selector, createChatLocator.xpath);
    if (!createChatElement) {
      return { success: false, error: 'Create chat element not found' };
    }
    if (isElementDisabled(createChatElement)) {
      return { success: false, error: 'Create chat element is disabled' };
    }

    const urlBefore = window.location.href;
    const replyAreaBefore = resolveElement(locators.replyArea.selector, locators.replyArea.xpath);
    const initialReplySnapshot = snapshotReplyArea(replyAreaBefore);

    createChatElement.click();
    const ready = await waitForNewChatReady({
      inputLocator: locators.input,
      replyLocator: locators.replyArea,
      urlBefore,
      initialReplySnapshot,
      timeoutMs: 5000,
      pollIntervalMs: 100
    });
    if (!ready) {
      return { success: false, error: 'New chat did not become ready' };
    }

    await delay(200);
  }

  const rawInputElement = resolveElement(locators.input.selector, locators.input.xpath);
  const inputElement = rawInputElement ? resolveEditableElement(rawInputElement) : null;

  if (!inputElement) {
    return { success: false, error: 'Input element not found' };
  }

  // 清空并设置文本
  await setControlledValue(inputElement, '');
  await delay(100);
  await setControlledValue(inputElement, command.payload.text);
  await delay(200);

  const buttonElement = resolveElement(locators.sendButton.selector, locators.sendButton.xpath);
  const replyAreaElement = resolveElement(locators.replyArea.selector, locators.replyArea.xpath);
  const initialReplySnapshot = snapshotReplyArea(replyAreaElement);
  const buttonInitiallyDisabled = buttonElement ? isElementDisabled(buttonElement) : false;
  const sendDetectTimeoutMs = 3000;
  const sendDetectPollMs = 100;
  const postClickDelayMs = 500;

  // 方法1：点击发送按钮（如果可用）
  if (buttonElement && !isElementDisabled(buttonElement)) {
    buttonElement.click();
    await delay(postClickDelayMs);
    const detected = await waitForSendSignal({
      inputElement,
      buttonElement,
      buttonInitiallyDisabled,
      replyAreaElement,
      initialReplySnapshot,
      timeoutMs: sendDetectTimeoutMs,
      pollIntervalMs: sendDetectPollMs
    });
    if (detected) {
      return { success: true };
    }
    const graceDetected = await waitForSendSignal({
      inputElement,
      buttonElement,
      buttonInitiallyDisabled,
      replyAreaElement,
      initialReplySnapshot,
      timeoutMs: 1000,
      pollIntervalMs: sendDetectPollMs
    });
    if (graceDetected) {
      return { success: true };
    }

    return { success: true };
  }

  // 方法2：尝试Enter键发送
  inputElement.focus();
  const enterKeydown = new KeyboardEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true
  });
  const enterKeypress = new KeyboardEvent('keypress', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true
  });
  const enterKeyup = new KeyboardEvent('keyup', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true
  });
  inputElement.dispatchEvent(enterKeydown);
  inputElement.dispatchEvent(enterKeypress);
  inputElement.dispatchEvent(enterKeyup);

  const enterDetected = await waitForSendSignal({
    inputElement,
    buttonElement,
    buttonInitiallyDisabled,
    replyAreaElement,
    initialReplySnapshot,
    timeoutMs: sendDetectTimeoutMs,
    pollIntervalMs: sendDetectPollMs
  });
  if (enterDetected) {
    return { success: true };
  }

  // 方法3：按钮禁用时，重新触发输入事件
  if (buttonElement && isElementDisabled(buttonElement)) {
    dispatchTextInputEvents(inputElement, readElementText(inputElement));
    await delay(100);

    // 逐字符输入作为兜底（仅短文本）
    if (isElementDisabled(buttonElement) && command.payload.text.length <= 200) {
      await setControlledValue(inputElement, '');
      await delay(50);
      await typeTextByCharacter(inputElement, command.payload.text);
      await delay(100);
    }

    if (!isElementDisabled(buttonElement)) {
      buttonElement.click();
      const detected = await waitForSendSignal({
        inputElement,
        buttonElement,
        buttonInitiallyDisabled,
        replyAreaElement,
        initialReplySnapshot,
        timeoutMs: sendDetectTimeoutMs,
        pollIntervalMs: sendDetectPollMs
      });
      if (detected) {
        return { success: true };
      }
    }
  }

  return { success: true };
};

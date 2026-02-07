import { ElementLocators, ElementLocator, ElementType } from '../types/messages';
import { generateSelector, generateXPath } from '../utils/selector';

const DEFAULT_HIGHLIGHT_COLOR = '#4f6ef7';
const AUTO_CONFIRM_THRESHOLD = 1.1; // 禁用自动确认，始终需要用户点击

const INPUT_RULES = [
  { selector: 'textarea', weight: 10 },
  { selector: '[contenteditable="true"]', weight: 9 },
  { selector: 'input[type="text"]', weight: 8 },
  { selector: '[role="textbox"]', weight: 7 }
];

const BUTTON_RULES = [
  { selector: 'button[type="submit"]', weight: 10 },
  { selector: '[role="button"]', weight: 8 },
  { selector: 'button', weight: 7 }
];

const CREATE_CHAT_RULES = [
  { selector: 'button[aria-label*="新对话"]', weight: 12 },
  { selector: 'button[aria-label*="新建"]', weight: 11 },
  { selector: 'button[aria-label*="新聊天"]', weight: 11 },
  { selector: 'button[aria-label*="new chat"]', weight: 11 },
  { selector: '[data-testid*="new-chat"]', weight: 10 },
  { selector: '[role="button"]', weight: 7 },
  { selector: 'button', weight: 6 }
];

const REPLY_RULES = [
  { selector: '[role="log"]', weight: 10 },
  { selector: '[aria-live]', weight: 8 },
  { selector: '.message-list', weight: 7 },
  { selector: '.chat-messages', weight: 6 }
];

const createOverlay = (): HTMLDivElement => {
  const overlay = document.createElement('div');
  overlay.style.position = 'fixed';
  overlay.style.left = '16px';
  overlay.style.bottom = '16px';
  overlay.style.zIndex = '2147483647';
  overlay.style.background = 'rgba(0,0,0,0.75)';
  overlay.style.color = '#fff';
  overlay.style.padding = '10px 12px';
  overlay.style.borderRadius = '8px';
  overlay.style.fontSize = '13px';
  overlay.style.fontFamily = 'sans-serif';
  overlay.style.pointerEvents = 'none';
  overlay.textContent = '';
  document.body.appendChild(overlay);
  return overlay;
};

const createBadge = (): HTMLDivElement => {
  const badge = document.createElement('div');
  badge.style.position = 'fixed';
  badge.style.zIndex = '2147483647';
  badge.style.background = DEFAULT_HIGHLIGHT_COLOR;
  badge.style.color = '#fff';
  badge.style.padding = '4px 6px';
  badge.style.borderRadius = '4px';
  badge.style.fontSize = '11px';
  badge.style.fontFamily = 'sans-serif';
  badge.style.pointerEvents = 'none';
  document.body.appendChild(badge);
  return badge;
};

const getElementType = (element: HTMLElement): ElementType => {
  if (element instanceof HTMLTextAreaElement) return ElementType.TEXTAREA;
  if (element instanceof HTMLInputElement) return ElementType.INPUT;
  if (element.getAttribute('contenteditable') === 'true') return ElementType.CONTENTEDITABLE;
  if (element instanceof HTMLButtonElement) return ElementType.BUTTON;
  return ElementType.DIV;
};

const buildLocator = (element: HTMLElement, confidence: number): ElementLocator => {
  const attributes: Record<string, string> = {};
  ['id', 'name', 'role', 'aria-label', 'placeholder', 'type', 'class'].forEach((key) => {
    const value = element.getAttribute(key);
    if (value) attributes[key] = value;
  });

  return {
    selector: generateSelector(element),
    xpath: generateXPath(element),
    type: getElementType(element),
    attributes,
    confidence
  };
};

const scoreElement = (
  element: HTMLElement,
  baseWeight: number,
  kind: 'input' | 'button' | 'reply' | 'create'
): number => {
  let score = baseWeight;
  const rect = element.getBoundingClientRect();

  if (kind === 'input') {
    if (rect.height >= 40) score += 2;
    if (rect.top > window.innerHeight * 0.5) score += 3;
  }

  if (kind === 'button') {
    const text = (element.textContent || '').toLowerCase();
    const label = (element.getAttribute('aria-label') || '').toLowerCase();
    if (text.includes('send') || text.includes('发送') || label.includes('send') || label.includes('发送')) {
      score += 5;
    }
    if (rect.top > window.innerHeight * 0.5) score += 2;
  }

  if (kind === 'create') {
    const text = (element.textContent || '').toLowerCase();
    const label = (element.getAttribute('aria-label') || '').toLowerCase();
    const hint = `${text} ${label}`;
    if (
      hint.includes('new') ||
      hint.includes('新对话') ||
      hint.includes('新建') ||
      hint.includes('新聊天') ||
      hint.includes('新会话')
    ) {
      score += 6;
    }
    if (rect.top < window.innerHeight * 0.4) score += 2;
  }

  if (kind === 'reply') {
    if (element.children.length > 3) score += 3;
    if (rect.height > window.innerHeight * 0.3) score += 2;
  }

  return score / 15;
};

const detectCandidates = (kind: 'input' | 'button' | 'reply' | 'create'): HTMLElement[] => {
  const rules =
    kind === 'input'
      ? INPUT_RULES
      : kind === 'button'
      ? BUTTON_RULES
      : kind === 'create'
      ? CREATE_CHAT_RULES
      : REPLY_RULES;
  const scored: Array<{ element: HTMLElement; score: number }> = [];

  for (const rule of rules) {
    document.querySelectorAll(rule.selector).forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      const score = scoreElement(node, rule.weight, kind);
      scored.push({ element: node, score });
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.element);
};

const pickBestCandidate = (
  kind: 'input' | 'button' | 'reply' | 'create'
): { element: HTMLElement | null; confidence: number } => {
  const candidates = detectCandidates(kind);
  if (candidates.length === 0) return { element: null, confidence: 0 };
  const best = candidates[0];
  const confidence = Math.min(1, scoreElement(best, 12, kind));
  return { element: best, confidence };
};

const waitForClick = (
  overlay: HTMLDivElement,
  badge: HTMLDivElement,
  label: string,
  allowSkip = false
): Promise<HTMLElement | null> => {
  overlay.textContent = label;

  return new Promise((resolve) => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!target || target === overlay || target === badge) return;
      event.preventDefault();
      event.stopPropagation();
      cleanup();
      resolve(target);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!allowSkip) return;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cleanup();
      resolve(null);
    };

    const cleanup = () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };

    document.addEventListener('click', onClick, true);
    if (allowSkip) {
      document.addEventListener('keydown', onKeyDown, true);
    }
  });
};

const highlightElement = (element: HTMLElement, badge: HTMLDivElement, label: string): () => void => {
  const prevOutline = element.style.outline;
  const prevOutlineOffset = element.style.outlineOffset;
  element.style.outline = `2px solid ${DEFAULT_HIGHLIGHT_COLOR}`;
  element.style.outlineOffset = '2px';

  const rect = element.getBoundingClientRect();
  badge.textContent = label;
  badge.style.left = `${Math.max(8, rect.left)}px`;
  badge.style.top = `${Math.max(8, rect.top - 24)}px`;

  return () => {
    element.style.outline = prevOutline;
    element.style.outlineOffset = prevOutlineOffset;
  };
};

export const startLocating = async (configId: string, platformUrl: string): Promise<ElementLocators> => {
  const overlay = createOverlay();
  const badge = createBadge();
  const selections: { [key: string]: ElementLocator } = {};

  const steps: Array<{
    key: 'input' | 'sendButton' | 'replyArea' | 'createChat';
    label: string;
    kind: 'input' | 'button' | 'reply' | 'create';
    optional?: boolean;
  }> = [
    { key: 'input', label: 'Click the input box to confirm', kind: 'input' },
    { key: 'sendButton', label: 'Click the send button to confirm', kind: 'button' },
    { key: 'replyArea', label: 'Click the reply area to confirm', kind: 'reply' },
    {
      key: 'createChat',
      label: 'Click the new chat button to confirm (optional, press Esc to skip)',
      kind: 'create',
      optional: true
    }
  ];

  try {
    for (const step of steps) {
      const { element, confidence } = pickBestCandidate(step.kind);
      let removeHighlight: () => void = () => {};
      if (element) {
        removeHighlight = highlightElement(element, badge, step.label);
      } else {
        badge.textContent = step.label;
      }

      if (element && confidence >= AUTO_CONFIRM_THRESHOLD) {
        selections[step.key] = buildLocator(element, confidence);
        removeHighlight();
        continue;
      }

      const selected = await waitForClick(overlay, badge, step.label, Boolean(step.optional));
      if (element) removeHighlight();
      if (selected) {
        selections[step.key] = buildLocator(selected, 1);
      }
    }
  } finally {
    overlay.remove();
    badge.remove();
  }

  return {
    input: selections.input,
    sendButton: selections.sendButton,
    replyArea: selections.replyArea,
    createChat: selections.createChat,
    platformUrl,
    createdAt: Date.now()
  };
};

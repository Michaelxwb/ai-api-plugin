const escapeSelector = (value: string): string => {
  try {
    return CSS.escape(value);
  } catch {
    return value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }
};

const isUniqueSelector = (selector: string): boolean => {
  try {
    return document.querySelectorAll(selector).length === 1;
  } catch {
    return false;
  }
};

const getElementIndex = (element: Element): number => {
  if (!element.parentElement) return 1;
  const siblings = Array.from(element.parentElement.children).filter(
    (child) => child.tagName === element.tagName
  );
  return siblings.indexOf(element) + 1;
};

export const generateSelector = (element: Element): string => {
  if (!(element instanceof Element)) {
    return '';
  }

  const id = element.getAttribute('id');
  if (id) {
    const selector = `#${escapeSelector(id)}`;
    if (isUniqueSelector(selector)) {
      return selector;
    }
  }

  const classList = Array.from(element.classList).filter(Boolean);
  if (classList.length > 0) {
    const selector = `${element.tagName.toLowerCase()}.${classList
      .map(escapeSelector)
      .join('.')}`;
    if (isUniqueSelector(selector)) {
      return selector;
    }
  }

  const path: string[] = [];
  let current: Element | null = element;

  while (current && current.nodeType === Node.ELEMENT_NODE) {
    const tagName = current.tagName.toLowerCase();
    const index = getElementIndex(current);
    const segment = `${tagName}:nth-of-type(${index})`;
    path.unshift(segment);

    const selector = path.join(' > ');
    if (isUniqueSelector(selector)) {
      return selector;
    }

    current = current.parentElement;
  }

  return path.join(' > ');
};

export const generateXPath = (element: Element): string => {
  if (!(element instanceof Element)) return '';
  if (element.id) {
    return `//*[@id="${element.id}"]`;
  }

  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current.nodeType === Node.ELEMENT_NODE) {
    let index = 1;
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === current.tagName) {
        index++;
      }
      sibling = sibling.previousElementSibling;
    }

    const tagName = current.tagName.toLowerCase();
    parts.unshift(`${tagName}[${index}]`);
    current = current.parentElement;
  }

  return `/${parts.join('/')}`;
};

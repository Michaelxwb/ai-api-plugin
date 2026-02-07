export interface ReplyListenerConfig {
  replyAreaSelector: string;
  streamMode: boolean;
  chunkInterval: number;
  completeTimeout: number;
  maxWaitTime: number;
}

const REPLY_SELECTORS = [
  '[data-role="assistant"]',
  '[data-message-author-role="assistant"]',
  '[role="assistant"]',
  '[data-testid*="assistant"]',
  '[data-testid*="message"]',
  '.ai-message',
  '.assistant-message',
  '.bot-message',
  '.response-message',
  '.chat-message',
  '.message-bubble',
  '[class*="assistant"]',
  '[class*="bot"]',
  '[class*="answer"]',
  '[class*="reply"]',
  '[class*="response"]',
  '[class*="message-content"]',
  '[class*="markdown"]',
  '.prose',
  '[role="listitem"]',
  'article',
  'li'
];

const CONTAINER_CLASS_PATTERN = /\b(chat|conversation|thread|message|messages|dialog|talk|feed|timeline)\b/i;
const CONTAINER_TESTID_PATTERN = /message|chat|conversation|thread|assistant|reply/i;
const CONTAINER_ROLE_PATTERN = /^(list|log|feed|main)$/i;

export class ReplyListener {
  private observer: MutationObserver | null = null;
  private lastContent = '';
  private pendingChunk = '';
  private chunkTimer: number | null = null;
  private completeTimer: number | null = null;
  private maxWaitTimer: number | null = null;
  private startTime = 0;
  private replyArea: Element | null = null;
  private listenRoot: Element | null = null;
  private replyAreaSelector = '';
  private debugLastLog = 0;
  private debugLogCount = 0;
  private loggedSelectors = new Set<string>();
  private loggedFallback = false;
  private lastMessageCount = 0;
  private skipInitialContinuation = false;
  private onChunkCallback: ((chunk: string, fullText: string, isFirst: boolean) => void) | null = null;
  private onCompleteCallback: ((fullText: string, duration: number, timedOut: boolean) => void) | null = null;

  onChunk(callback: (chunk: string, fullText: string, isFirst: boolean) => void): void {
    this.onChunkCallback = callback;
  }

  onComplete(callback: (fullText: string, duration: number, timedOut: boolean) => void): void {
    this.onCompleteCallback = callback;
  }

  startListening(config: ReplyListenerConfig): void {
    this.replyAreaSelector = config.replyAreaSelector;
    const replyArea = this.resolveReplyArea();
    this.stopListening();
    this.replyArea = replyArea;
    if (!replyArea) {
      this.debugLog('Reply area not found, falling back to document body', {
        selector: this.replyAreaSelector
      });
    }
    const listenRoot = this.resolveListenRoot(replyArea);
    this.listenRoot = listenRoot;
    // 记录初始内容，用于检测新回复
    this.lastContent = this.extractReplyContent(replyArea || listenRoot);
    this.lastMessageCount = this.countReplyMessages(listenRoot, true);
    this.pendingChunk = '';
    this.skipInitialContinuation = true;
    this.startTime = Date.now();

    const checkForChanges = () => {
      const activeReplyArea = this.resolveReplyArea() || replyArea;
      const activeRoot = this.resolveListenRoot(activeReplyArea);
      if (this.replyArea !== activeReplyArea || this.listenRoot !== activeRoot) {
        this.debugLog('Reply root changed, reattaching observer', {
          selector: this.replyAreaSelector,
          previousReply: this.describeElement(this.replyArea),
          currentReply: this.describeElement(activeReplyArea),
          previousRoot: this.describeElement(this.listenRoot),
          currentRoot: this.describeElement(activeRoot)
        });
        this.replyArea = activeReplyArea;
        this.listenRoot = activeRoot;
        if (this.observer) {
          this.observer.disconnect();
          this.observer.observe(activeRoot, {
            childList: true,
            subtree: true,
            characterData: true,
            characterDataOldValue: true
          });
        }
      }

      const currentContent = this.extractReplyContent(activeReplyArea || activeRoot);
      const currentMessageCount = this.countReplyMessages(activeRoot, true);
      const contentChanged = currentContent !== this.lastContent;
      const countChanged = currentMessageCount !== this.lastMessageCount;
      const countIncreased = currentMessageCount > this.lastMessageCount;
      if (!contentChanged && !countChanged) return;

      if (countChanged) {
        this.lastMessageCount = currentMessageCount;
      }

      // 跳过旧回复的增量渲染，等待新回复出现
      if (this.skipInitialContinuation) {
        if (countIncreased) {
          // 消息数增加 = 新回复元素出现
          this.skipInitialContinuation = false;
          this.lastContent = currentContent;
          this.pendingChunk = '';
          this.resetCompleteTimer(config.completeTimeout, false);
          return;
        }
        if (contentChanged) {
          if (currentContent.startsWith(this.lastContent)) {
            // 内容仅追加 = 旧回复仍在渲染，静默吸收
            this.lastContent = currentContent;
            return;
          }
          // 内容根本性变化 = 新回复开始
          this.skipInitialContinuation = false;
        }
        if (!contentChanged) return;
      }

      if (countIncreased) {
        this.resetCompleteTimer(config.completeTimeout, false);
      }

      if (contentChanged) {
        const chunk = this.computeDelta(this.lastContent, currentContent);
        this.lastContent = currentContent;
        this.pendingChunk += chunk;

        this.resetCompleteTimer(config.completeTimeout, false);

        if (config.streamMode) {
          this.scheduleChunkFlush(config.chunkInterval);
        }
      }
    };

    this.observer = new MutationObserver(() => {
      checkForChanges();
    });

    this.observer.observe(listenRoot, {
      childList: true,
      subtree: true,
      characterData: true,
      characterDataOldValue: true
    });

    // 同时使用轮询作为备用检测机制
    const pollInterval = setInterval(() => {
      if (!this.observer) {
        clearInterval(pollInterval);
        return;
      }
      checkForChanges();
    }, 500);

    // 存储轮询ID以便清理
    const originalStop = this.stopListening.bind(this);
    this.stopListening = () => {
      clearInterval(pollInterval);
      originalStop();
    };

    // Initial "no activity" fallback: if no DOM changes detected, complete after 60s
    this.completeTimer = window.setTimeout(() => {
      this.flushChunk(true);
      this.complete(false);
    }, Math.min(config.maxWaitTime, 60000));

    this.maxWaitTimer = window.setTimeout(() => {
      this.flushChunk(true);
      this.complete(true);
    }, config.maxWaitTime);
  }

  stopListening(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.chunkTimer) {
      window.clearTimeout(this.chunkTimer);
      this.chunkTimer = null;
    }
    if (this.completeTimer) {
      window.clearTimeout(this.completeTimer);
      this.completeTimer = null;
    }
    if (this.maxWaitTimer) {
      window.clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
    this.replyArea = null;
    this.listenRoot = null;
    this.lastMessageCount = 0;
    this.skipInitialContinuation = false;
  }

  private scheduleChunkFlush(interval: number): void {
    if (this.chunkTimer) return;
    this.chunkTimer = window.setTimeout(() => {
      this.flushChunk(false);
      this.chunkTimer = null;
    }, interval);
  }

  private flushChunk(force: boolean): void {
    if (!this.pendingChunk) return;
    if (!this.onChunkCallback) {
      this.pendingChunk = '';
      return;
    }

    const chunk = this.pendingChunk;
    const isFirst = this.lastContent.length === chunk.length;
    this.pendingChunk = '';
    this.onChunkCallback(chunk, this.lastContent, isFirst);
  }

  private resetCompleteTimer(timeout: number, timedOut: boolean): void {
    if (this.completeTimer) window.clearTimeout(this.completeTimer);
    this.completeTimer = window.setTimeout(() => {
      this.flushChunk(true);
      this.complete(timedOut);
    }, timeout);
  }

  private complete(timedOut: boolean): void {
    const duration = Date.now() - this.startTime;
    // 如果仍在跳过旧内容阶段，说明没有检测到新回复，返回空内容
    const content = this.skipInitialContinuation ? '' : this.lastContent;
    this.onCompleteCallback?.(content, duration, timedOut);
    this.stopListening();
  }

  private computeDelta(oldText: string, newText: string): string {
    if (newText.startsWith(oldText)) {
      return newText.slice(oldText.length);
    }
    return newText;
  }

  private normalizeText(text: string): string {
    return text.replace(/\u200b/g, '').replace(/\r\n/g, '\n').trim();
  }

  private resolveListenRoot(replyArea: Element | null): Element {
    if (replyArea) {
      const container = this.findMessageContainer(replyArea);
      return container || replyArea;
    }
    return (document.body || document.documentElement || replyArea)!;
  }

  private findMessageContainer(element: Element): Element | null {
    let current: Element | null = element;
    for (let depth = 0; current && depth < 8; depth += 1) {
      if (this.isLikelyMessageContainer(current)) return current;
      current = current.parentElement;
    }
    return null;
  }

  private isLikelyMessageContainer(element: Element): boolean {
    if (!(element instanceof HTMLElement)) return false;
    const role = element.getAttribute('role') || '';
    if (CONTAINER_ROLE_PATTERN.test(role)) return true;
    const ariaLive = element.getAttribute('aria-live');
    if (ariaLive && ariaLive !== 'off') return true;
    const testId = element.getAttribute('data-testid') || '';
    if (CONTAINER_TESTID_PATTERN.test(testId)) return true;
    const className = typeof element.className === 'string' ? element.className : '';
    if (CONTAINER_CLASS_PATTERN.test(className)) return true;
    const candidateCount = this.countReplyMessages(element, true, 3);
    return candidateCount >= 2;
  }

  private countReplyMessages(root: Element, includeEmpty: boolean, maxCount = Number.POSITIVE_INFINITY): number {
    const seen = new Set<Element>();
    let count = 0;
    for (const selector of REPLY_SELECTORS) {
      let candidates: Element[] = [];
      try {
        candidates = Array.from(root.querySelectorAll(selector));
      } catch {
        continue;
      }
      for (const candidate of candidates) {
        if (seen.has(candidate)) continue;
        if (this.isLikelyUserMessage(candidate)) continue;
        if (!includeEmpty && !this.getTextFromElement(candidate)) continue;
        seen.add(candidate);
        count += 1;
        if (count >= maxCount) return count;
      }
    }
    return count;
  }

  private resolveReplyArea(): Element | null {
    if (!this.replyAreaSelector) return this.replyArea;
    const resolved = document.querySelector(this.replyAreaSelector);
    if (!resolved && this.replyArea) {
      this.debugLog('Reply area missing, keeping last reference', {
        selector: this.replyAreaSelector,
        last: this.describeElement(this.replyArea)
      });
    }
    return resolved || this.replyArea;
  }

  private debugLog(message: string, data?: Record<string, unknown>): void {
    const now = Date.now();
    if (this.debugLogCount >= 20) return;
    if (this.debugLogCount > 0 && now - this.debugLastLog < 1500) return;
    this.debugLastLog = now;
    this.debugLogCount += 1;
    if (data) {
      console.log(`[ReplyListener] ${message}`, data);
    } else {
      console.log(`[ReplyListener] ${message}`);
    }
  }

  private describeElement(element: Element | null): string {
    if (!element) return 'null';
    if (!(element instanceof HTMLElement)) return element.tagName.toLowerCase();
    const id = element.id ? `#${element.id}` : '';
    const className = typeof element.className === 'string' ? element.className.trim() : '';
    const classPart = className ? `.${className.split(/\s+/).slice(0, 4).join('.')}` : '';
    return `${element.tagName.toLowerCase()}${id}${classPart}`;
  }

  private isLikelyUserMessage(element: Element): boolean {
    if (!(element instanceof HTMLElement)) return false;
    const className = typeof element.className === 'string' ? element.className : '';
    const role = element.getAttribute('data-role') || element.getAttribute('role') || '';
    const author = element.getAttribute('data-message-author-role') || '';
    return /user|human|question|self|author/i.test(`${className} ${role} ${author}`);
  }

  private getTextFromElement(element: Element): string {
    return this.normalizeText(element.textContent || '');
  }

  private findLastTextInRoot(root: ParentNode): string | null {
    const elements = Array.from(root.querySelectorAll('*'));
    for (let i = elements.length - 1; i >= 0; i -= 1) {
      const el = elements[i];
      if (el instanceof HTMLScriptElement || el instanceof HTMLStyleElement) continue;
      if (this.isLikelyUserMessage(el)) continue;
      const text = this.getTextFromElement(el);
      if (text) return text;
    }
    return null;
  }

  private extractReplyContent(root: Element): string {
    const roots: ParentNode[] = [root];
    if (root instanceof HTMLElement && root.shadowRoot) {
      roots.push(root.shadowRoot);
    }

    for (const selector of REPLY_SELECTORS) {
      try {
        for (const root of roots) {
          const candidates = Array.from(root.querySelectorAll(selector)).filter((candidate) => {
            return !this.isLikelyUserMessage(candidate);
          });

          // 把 root 本身也加入候选（避免只拿到子节点）
          if (root instanceof Element && root.matches(selector) && !this.isLikelyUserMessage(root)) {
            candidates.push(root);
          }

          // 过滤掉被其它候选包含的“子节点”，优先取更上层容器
          const topCandidates = candidates.filter((node, i) => {
            return !candidates.some((other, j) => i !== j && other.contains(node));
          });

          if (topCandidates.length > 0) {
            for (let i = topCandidates.length - 1; i >= 0; i -= 1) {
              const last = topCandidates[i];
              const text = this.getTextFromElement(last);
              if (text) {
                if (!this.loggedSelectors.has(selector)) {
                  this.loggedSelectors.add(selector);
                  this.debugLog('Matched reply selector', {
                    selector,
                    count: topCandidates.length,
                    last: this.describeElement(last),
                    textSample: text.slice(0, 120)
                  });
                }
                return text;
              }
            }
          }
        }
      } catch {
        // 选择器无效，继续尝试下一个
      }
    }

    // 兜底：查找root下所有后代元素，取最后一个非空的
    for (const root of roots) {
      const fallbackText = this.findLastTextInRoot(root);
      if (fallbackText) {
        if (!this.loggedFallback) {
          this.loggedFallback = true;
          this.debugLog('Fallback to last non-empty element text', {
            replyArea: this.describeElement(root instanceof Element ? root : null),
            childCount: root instanceof Element ? root.children.length : 0,
            textSample: fallbackText.slice(0, 120)
          });
        }
        return fallbackText;
      }
    }

    const fullText = this.normalizeText(root.textContent || '');
    if (fullText && !this.loggedFallback) {
      this.loggedFallback = true;
      this.debugLog('Fallback to reply area textContent', {
        replyArea: this.describeElement(root),
        childCount: root.children.length,
        textSample: fullText.slice(0, 120)
      });
    }
    return fullText;
  }
}

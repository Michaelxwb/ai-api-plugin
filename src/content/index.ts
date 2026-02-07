import {
  AnyMessage,
  MessageType,
  InternalMessageType,
  SendMessageCommand,
  StartLocatingCommand,
  createMessage
} from '../types/messages';
import { startLocating } from './locator';
import { sendMessage } from './sender';
import { ReplyListener } from './listener';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_REPLY_CONFIG = {
  chunkInterval: 100,
  completeTimeout: 3000,
  maxWaitTime: 85000
};

let activeListener: ReplyListener | null = null;

const sendToBackground = (message: AnyMessage) => {
  chrome.runtime.sendMessage(message, () => {
    void chrome.runtime.lastError;
  });
};

const handleStartLocating = async (message: StartLocatingCommand) => {
  try {
    const locators = await startLocating(
      message.payload.configId,
      message.payload.platformUrl
    );

    // 保留原始消息ID，以便服务端匹配pending请求
    sendToBackground({
      id: message.id,
      type: MessageType.LOCATING_RESULT,
      timestamp: Date.now(),
      payload: {
        configId: message.payload.configId,
        success: true,
        locators
      }
    } as AnyMessage);
  } catch (error) {
    sendToBackground({
      id: message.id,
      type: MessageType.LOCATING_RESULT,
      timestamp: Date.now(),
      payload: {
        configId: message.payload.configId,
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    } as AnyMessage);
  }
};

const handleSendMessage = async (message: SendMessageCommand) => {
  const originalMsgId = message.id; // 保留原始消息ID

  try {
    if (activeListener) {
      activeListener.stopListening();
      activeListener = null;
    }

    const sendResult = await sendMessage(message);
    if (!sendResult.success) {
      throw new Error(sendResult.error || 'Send message failed');
    }

    // 等待 UI 稳定：让上一个回复完成渲染，新回复开始出现
    await delay(1500);

    const replyAreaSelector = message.payload.locators.replyArea.selector;
    if (!replyAreaSelector) {
      throw new Error('Reply area selector is missing');
    }

    const listener = new ReplyListener();
    activeListener = listener;

    listener.onChunk((chunk, fullText, isFirst) => {
      if (!message.payload.stream) return;
      sendToBackground({
        id: originalMsgId,
        type: MessageType.REPLY_CHUNK,
        timestamp: Date.now(),
        payload: {
          configId: message.payload.configId,
          sessionId: message.payload.sessionId,
          chunk,
          fullText,
          isFirst
        }
      } as AnyMessage);
    });

    listener.onComplete((fullText, duration, timedOut) => {
      sendToBackground({
        id: originalMsgId,
        type: MessageType.REPLY_DONE,
        timestamp: Date.now(),
        payload: {
          configId: message.payload.configId,
          sessionId: message.payload.sessionId,
          content: fullText,
          fullText,
          duration,
          timedOut
        }
      } as AnyMessage);
    });

    listener.startListening({
      replyAreaSelector,
      streamMode: Boolean(message.payload.stream),
      chunkInterval: DEFAULT_REPLY_CONFIG.chunkInterval,
      completeTimeout: DEFAULT_REPLY_CONFIG.completeTimeout,
      maxWaitTime: DEFAULT_REPLY_CONFIG.maxWaitTime
    });
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    sendToBackground({
      id: originalMsgId,
      type: MessageType.ERROR,
      timestamp: Date.now(),
      payload: {
        configId: message.payload.configId,
        sessionId: message.payload.sessionId,
        message: errorMsg,
        error: errorMsg,
        details: errorMsg
      }
    } as AnyMessage);
  }
};

chrome.runtime.onMessage.addListener((message: AnyMessage) => {
  if (!message || !message.type) return;

  if (message.type === MessageType.START_LOCATING) {
    handleStartLocating(message as StartLocatingCommand);
  }

  if (message.type === MessageType.SEND_MESSAGE) {
    handleSendMessage(message as SendMessageCommand);
  }

  if (message.type === MessageType.STOP_GENERATION && activeListener) {
    activeListener.stopListening();
    activeListener = null;
  }
});

sendToBackground({
  ...createMessage(InternalMessageType.CONTENT_READY, { url: window.location.href }),
  type: InternalMessageType.CONTENT_READY
});

// 保持后台 Service Worker 活跃（MV3 会在空闲时暂停）
const KEEP_ALIVE_INTERVAL_MS = 20000;
setInterval(() => {
  sendToBackground({
    ...createMessage(InternalMessageType.KEEP_ALIVE, { url: window.location.href }),
    type: InternalMessageType.KEEP_ALIVE
  });
}, KEEP_ALIVE_INTERVAL_MS);

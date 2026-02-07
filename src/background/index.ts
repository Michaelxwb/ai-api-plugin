import {
  AnyMessage,
  InternalMessageType,
  MessageType,
  PluginConfig,
  AuthMessage,
  HeartbeatMessage,
  createMessage
} from '../types/messages';

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'authenticated';

const DEFAULT_CONFIG: PluginConfig = {
  wsEndpoint: '',
  authToken: '',
  heartbeatInterval: 30000
};

class WebSocketManager {
  private ws: WebSocket | null = null;
  private state: ConnectionState = 'disconnected';
  private config: PluginConfig = DEFAULT_CONFIG;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectInterval = 5000;
  private maxReconnectInterval = 60000;
  private pending: AnyMessage[] = [];
  private lastError: string | null = null;

  setConfig(config: PluginConfig): void {
    this.config = config;
  }

  getState(): ConnectionState {
    return this.state;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  connect(): void {
    if (!this.config.wsEndpoint) return;
    if (this.state === 'connecting' || this.state === 'connected' || this.state === 'authenticated') return;

    this.state = 'connecting';
    this.ws = new WebSocket(this.config.wsEndpoint);

    this.ws.onopen = () => {
      this.state = 'connected';
      this.lastError = null;
      this.reconnectInterval = 5000;
      this.authenticate();
      this.startHeartbeat();
      this.flushPending();
    };

    this.ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as AnyMessage;
        handleServerMessage(message);
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error);
      }
    };

    this.ws.onerror = () => {
      this.lastError = 'WebSocket error';
    };

    this.ws.onclose = () => {
      this.state = 'disconnected';
      this.stopHeartbeat();
      this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.stopHeartbeat();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.state = 'disconnected';
  }

  send(message: AnyMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return;
    }

    if (this.pending.length < 100) {
      this.pending.push(message);
    }
  }

  private authenticate(): void {
    if (!this.config.authToken) return;
    const manifest = chrome.runtime.getManifest();
    const authMessage: AuthMessage = {
      ...createMessage('auth', {
        token: this.config.authToken,
        pluginVersion: manifest.version,
        browserInfo: navigator.userAgent
      }),
      type: 'auth'
    };
    this.send(authMessage);
    this.state = 'authenticated';
  }

  private flushPending(): void {
    const queue = [...this.pending];
    this.pending = [];
    queue.forEach((message) => this.send(message));
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(async () => {
      const tabs = await queryTabs({});
      const heartbeat: HeartbeatMessage = {
        ...createMessage('heartbeat', {
          timestamp: Date.now(),
          activeTabsCount: tabs.length
        }),
        type: 'heartbeat'
      };
      this.send(heartbeat);
    }, this.config.heartbeatInterval || 30000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.config.wsEndpoint) return;
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
      this.reconnectInterval = Math.min(this.reconnectInterval * 2, this.maxReconnectInterval);
    }, this.reconnectInterval);
  }
}

const wsManager = new WebSocketManager();
let lastActiveTabId: number | null = null;
let lastActiveUrl: string | null = null;

const sendToContent = (tabId: number, message: AnyMessage) => {
  chrome.tabs.sendMessage(tabId, message, () => {
    void chrome.runtime.lastError;
  });
};

const queryTabs = (queryInfo: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]> => {
  return new Promise((resolve) => {
    chrome.tabs.query(queryInfo, (tabs) => resolve(tabs));
  });
};

const findTargetTab = async (message: AnyMessage): Promise<number | null> => {
  const payload = (message as AnyMessage).payload as { tabId?: number; platformUrl?: string } | undefined;
  if (payload?.tabId) return payload.tabId;

  if (payload?.platformUrl) {
    const queryUrl = payload.platformUrl.endsWith('*') ? payload.platformUrl : `${payload.platformUrl}*`;
    const tabs = await queryTabs({ url: queryUrl });
    if (tabs.length > 0 && tabs[0].id) return tabs[0].id;
  }

  if (lastActiveTabId) return lastActiveTabId;

  const tabs = await queryTabs({ active: true, currentWindow: true });
  if (tabs[0]?.id) return tabs[0].id;

  return null;
};

const handleServerMessage = async (message: AnyMessage) => {
  if (
    message.type !== MessageType.START_LOCATING &&
    message.type !== MessageType.SEND_MESSAGE &&
    message.type !== MessageType.STOP_GENERATION
  ) {
    return;
  }

  const tabId = await findTargetTab(message);
  if (!tabId) return;
  sendToContent(tabId, message);
};

chrome.runtime.onMessage.addListener((message: AnyMessage, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === InternalMessageType.CONTENT_READY) {
    if (sender.tab?.id) {
      lastActiveTabId = sender.tab.id;
      lastActiveUrl = (message.payload as { url: string }).url;
    }
    // 尝试保持连接活跃（MV3 service worker 可能被回收）
    wsManager.connect();
    return false;
  }

  if (message.type === InternalMessageType.KEEP_ALIVE) {
    if (sender.tab?.id) {
      lastActiveTabId = sender.tab.id;
      lastActiveUrl = (message.payload as { url: string }).url;
    }
    wsManager.connect();
    return false;
  }

  if (message.type === InternalMessageType.POPUP_SET_CONFIG) {
    wsManager.setConfig(message.payload as PluginConfig);
    chrome.storage.local.set({ pluginConfig: message.payload }, () => {
      sendResponse({ success: true });
    });
    return true; // 保持通道开放
  }

  if (message.type === InternalMessageType.POPUP_CONNECT) {
    wsManager.connect();
    sendResponse({ success: true, state: wsManager.getState() });
    return true;
  }

  if (message.type === InternalMessageType.POPUP_DISCONNECT) {
    wsManager.disconnect();
    sendResponse({ success: true, state: wsManager.getState() });
    return true;
  }

  if (message.type === InternalMessageType.POPUP_GET_STATUS) {
    sendResponse({
      state: wsManager.getState(),
      lastError: wsManager.getLastError(),
      lastActiveUrl
    });
    return true;
  }

  if (
    message.type === MessageType.LOCATING_RESULT ||
    message.type === MessageType.REPLY_CHUNK ||
    message.type === MessageType.REPLY_DONE ||
    message.type === MessageType.ERROR
  ) {
    wsManager.send(message);
  }

  return false;
});

const getStorage = <T>(key: string): Promise<T | undefined> => {
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (result) => resolve(result[key] as T | undefined));
  });
};

const bootstrap = async () => {
  const storedConfig = await getStorage<PluginConfig>('pluginConfig');
  if (storedConfig) {
    wsManager.setConfig(storedConfig);
  }
  wsManager.connect();
};

bootstrap();

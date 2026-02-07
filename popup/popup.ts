import { InternalMessageType, createMessage, PluginConfig } from '../src/types/messages';

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const endpointInput = byId<HTMLInputElement>('endpoint');
const tokenInput = byId<HTMLInputElement>('token');
const heartbeatInput = byId<HTMLInputElement>('heartbeat');

const statusText = byId<HTMLSpanElement>('statusText');
const errorText = byId<HTMLSpanElement>('errorText');
const urlText = byId<HTMLSpanElement>('urlText');

const stateMap: Record<string, string> = {
  disconnected: '未连接',
  connecting: '连接中',
  connected: '已连接',
  authenticated: '已认证'
};

const normalizeError = (error?: string | null): string => {
  if (!error) return '无';
  if (error === 'WebSocket error') return 'WebSocket 连接错误';
  return error;
};

const sendMessage = <T>(type: InternalMessageType, payload: T, callback?: (response: any) => void) => {
  const msg = { ...createMessage(type, payload), type };
  if (callback) {
    chrome.runtime.sendMessage(msg, callback);
  } else {
    chrome.runtime.sendMessage(msg);
  }
};

const getStorage = <T>(key: string): Promise<T | undefined> => {
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (result) => resolve(result[key] as T | undefined));
  });
};

const loadConfig = async () => {
  const config = await getStorage<PluginConfig>('pluginConfig');
  if (!config) return;
  endpointInput.value = config.wsEndpoint || '';
  tokenInput.value = config.authToken || '';
  heartbeatInput.value = String(config.heartbeatInterval || 30000);
};

const saveConfig = () => {
  const config: PluginConfig = {
    wsEndpoint: endpointInput.value.trim(),
    authToken: tokenInput.value.trim(),
    heartbeatInterval: Number(heartbeatInput.value || 30000)
  };

  const saveBtn = byId<HTMLButtonElement>('save');
  saveBtn.textContent = '保存中...';
  saveBtn.disabled = true;

  sendMessage(InternalMessageType.POPUP_SET_CONFIG, config, (response) => {
    saveBtn.textContent = response?.success ? '已保存' : '保存失败';
    setTimeout(() => {
      saveBtn.textContent = '保存配置';
      saveBtn.disabled = false;
    }, 1000);
  });
};

const refreshStatus = () => {
  sendMessage(InternalMessageType.POPUP_GET_STATUS, {}, (response) => {
    const state = response?.state as string | undefined;
    statusText.textContent = state ? stateMap[state] || state : '未知';
    errorText.textContent = normalizeError(response?.lastError);
    urlText.textContent = response?.lastActiveUrl || '-';
  });
};

byId<HTMLButtonElement>('save').addEventListener('click', () => {
  saveConfig();
});

byId<HTMLButtonElement>('connect').addEventListener('click', () => {
  const btn = byId<HTMLButtonElement>('connect');
  btn.textContent = '连接中...';
  btn.disabled = true;
  sendMessage(InternalMessageType.POPUP_CONNECT, {}, () => {
    btn.textContent = '连接';
    btn.disabled = false;
    refreshStatus();
  });
});

byId<HTMLButtonElement>('disconnect').addEventListener('click', () => {
  const btn = byId<HTMLButtonElement>('disconnect');
  btn.textContent = '断开中...';
  btn.disabled = true;
  sendMessage(InternalMessageType.POPUP_DISCONNECT, {}, () => {
    btn.textContent = '断开';
    btn.disabled = false;
    refreshStatus();
  });
});

byId<HTMLButtonElement>('refresh').addEventListener('click', () => {
  refreshStatus();
});

loadConfig().then(() => refreshStatus());

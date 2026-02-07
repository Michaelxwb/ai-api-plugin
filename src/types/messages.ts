export enum MessageType {
  START_LOCATING = 'start_locating',
  LOCATING_RESULT = 'locating_result',
  SEND_MESSAGE = 'send_message',
  REPLY_CHUNK = 'reply_chunk',
  REPLY_DONE = 'reply_done',
  ERROR = 'error',
  STOP_GENERATION = 'stop_generation'
}

export enum ElementType {
  TEXTAREA = 'textarea',
  INPUT = 'input',
  CONTENTEDITABLE = 'contenteditable',
  BUTTON = 'button',
  DIV = 'div'
}

export interface BaseMessage<TPayload = unknown> {
  id: string;
  type: MessageType | InternalMessageType | 'auth' | 'heartbeat';
  timestamp: number;
  payload: TPayload;
}

export interface PluginConfig {
  wsEndpoint: string;
  authToken: string;
  heartbeatInterval: number;
}

export interface ElementLocator {
  selector: string;
  xpath?: string;
  type: ElementType;
  attributes: Record<string, string>;
  confidence: number;
}

export interface ElementLocators {
  input: ElementLocator;
  sendButton: ElementLocator;
  replyArea: ElementLocator;
  createChat?: ElementLocator;
  platformUrl: string;
  createdAt: number;
}

export interface StartLocatingCommand extends BaseMessage<{
  configId: string;
  platformUrl: string;
}> {
  type: MessageType.START_LOCATING;
}

export interface LocatingResultMessage extends BaseMessage<{
  configId: string;
  success: boolean;
  locators?: ElementLocators;
  error?: string;
}> {
  type: MessageType.LOCATING_RESULT;
}

export interface SendMessageCommand extends BaseMessage<{
  configId: string;
  sessionId?: string;
  text: string;
  locators: ElementLocators;
  startNewChat?: boolean;
  stream?: boolean;
  tabId?: number;
}> {
  type: MessageType.SEND_MESSAGE;
}

export interface ReplyChunkMessage extends BaseMessage<{
  configId: string;
  sessionId?: string;
  chunk: string;
  fullText: string;
  isFirst: boolean;
}> {
  type: MessageType.REPLY_CHUNK;
}

export interface ReplyDoneMessage extends BaseMessage<{
  configId: string;
  sessionId?: string;
  content?: string;
  fullText: string;
  duration: number;
  timedOut?: boolean;
}> {
  type: MessageType.REPLY_DONE;
}

export interface ErrorMessage extends BaseMessage<{
  configId?: string;
  sessionId?: string;
  message?: string;
  error: string;
  details?: string;
}> {
  type: MessageType.ERROR;
}

export interface StopGenerationMessage extends BaseMessage<{
  configId?: string;
  sessionId?: string;
}> {
  type: MessageType.STOP_GENERATION;
}

export enum InternalMessageType {
  CONTENT_READY = 'content_ready',
  KEEP_ALIVE = 'keep_alive',
  POPUP_GET_STATUS = 'popup_get_status',
  POPUP_SET_CONFIG = 'popup_set_config',
  POPUP_CONNECT = 'popup_connect',
  POPUP_DISCONNECT = 'popup_disconnect'
}

export interface InternalContentReadyMessage extends BaseMessage<{
  url: string;
}> {
  type: InternalMessageType.CONTENT_READY;
}

export interface InternalKeepAliveMessage extends BaseMessage<{
  url: string;
}> {
  type: InternalMessageType.KEEP_ALIVE;
}

export interface PopupSetConfigMessage extends BaseMessage<PluginConfig> {
  type: InternalMessageType.POPUP_SET_CONFIG;
}

export interface PopupGetStatusMessage extends BaseMessage<Record<string, never>> {
  type: InternalMessageType.POPUP_GET_STATUS;
}

export interface PopupConnectMessage extends BaseMessage<Record<string, never>> {
  type: InternalMessageType.POPUP_CONNECT;
}

export interface PopupDisconnectMessage extends BaseMessage<Record<string, never>> {
  type: InternalMessageType.POPUP_DISCONNECT;
}

export interface AuthMessage extends BaseMessage<{
  token: string;
  pluginVersion: string;
  browserInfo: string;
}> {
  type: 'auth';
}

export interface HeartbeatMessage extends BaseMessage<{
  timestamp: number;
  activeTabsCount: number;
}> {
  type: 'heartbeat';
}

export type AnyMessage =
  | StartLocatingCommand
  | LocatingResultMessage
  | SendMessageCommand
  | ReplyChunkMessage
  | ReplyDoneMessage
  | ErrorMessage
  | StopGenerationMessage
  | InternalContentReadyMessage
  | InternalKeepAliveMessage
  | PopupSetConfigMessage
  | PopupGetStatusMessage
  | PopupConnectMessage
  | PopupDisconnectMessage
  | AuthMessage
  | HeartbeatMessage;

export const createMessage = <T>(type: AnyMessage['type'], payload: T): BaseMessage<T> => {
  return {
    id: crypto.randomUUID(),
    type,
    timestamp: Date.now(),
    payload
  };
};

import { contextBridge, ipcRenderer } from 'electron';
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type EventChannel,
  type EventChannels,
  type InvokeChannel,
  type InvokeChannels,
} from '@shared/ipc';

/**
 * 렌더러에 노출하는 IPC 브리지 (T031, plan §10.1).
 *
 * `ipcRenderer` 를 통째로 넘기지 않는다. 여기 화이트리스트에 있는 채널만
 * 호출할 수 있고, 채널을 추가하려면 @shared/ipc 의 목록을 함께 고쳐야 한다.
 *
 * 렌더러가 침해당해도 할 수 있는 일이 이 목록을 넘지 못하는 것이 요점이다.
 */

const invokeSet = new Set<string>(INVOKE_CHANNELS);
const eventSet = new Set<string>(EVENT_CHANNELS);

const api = {
  /** 요청-응답 호출 */
  async invoke<C extends InvokeChannel>(
    channel: C,
    payload?: InvokeChannels[C]['request'],
  ): Promise<InvokeChannels[C]['response']> {
    if (!invokeSet.has(channel)) {
      throw new Error(`허용되지 않은 채널입니다: ${channel}`);
    }
    return (await ipcRenderer.invoke(channel, payload)) as InvokeChannels[C]['response'];
  },

  /**
   * main 이 보내는 이벤트 구독.
   * 반환된 함수를 호출하면 구독이 해제된다 — React 의 useEffect 정리에 그대로 쓴다.
   */
  on<C extends EventChannel>(channel: C, listener: (payload: EventChannels[C]) => void): () => void {
    if (!eventSet.has(channel)) {
      throw new Error(`허용되지 않은 채널입니다: ${channel}`);
    }
    const wrapped = (_event: unknown, payload: unknown): void => {
      listener(payload as EventChannels[C]);
    };
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.removeListener(channel, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('api', api);

export type PreloadApi = typeof api;

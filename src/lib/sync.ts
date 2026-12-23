import mqtt, { type MqttClient } from 'mqtt';
import type { WorkspaceDoc } from '../types';
import { decryptEnvelope, deriveWorkspace, encryptDoc, type WorkspaceCrypto } from './crypto';
import { randomHex } from './id';

export const SYNC_BROKER = 'wss://broker.hivemq.com:8884/mqtt';
const RETAINED_WAIT_MS = 1700;

export type EngineStatus = 'connecting' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncCallbacks {
  getDoc(): WorkspaceDoc;
  /** Returns whether local state changed and whether the merged local state should be published. */
  onRemote(remote: WorkspaceDoc, from: string): { localChanged: boolean; needPublish: boolean };
  /** Called when subscription is ready but the broker had no retained document. */
  onNoRemote(): void;
  onStatus(status: EngineStatus, error?: string | null): void;
}

/**
 * Local-first sync transport.
 * Broker keeps one retained, gzip-compressed, AES-256-GCM encrypted document per workspace.
 * Devices merge retained/live documents with CRDT rules and republish only when they know more.
 */
export class SyncEngine {
  private client: MqttClient | null = null;
  private callbacks: SyncCallbacks | null = null;
  private crypto: WorkspaceCrypto | null = null;
  private code = '';
  private instanceId = '';
  private initialized = false;
  private gotRemote = false;
  private generation = 0;
  private noRemoteTimer: ReturnType<typeof setTimeout> | null = null;
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private publishing = false;
  private publishAgain = false;
  private disposed = false;
  private lastError: string | null = null;

  connect(code: string, deviceId: string, callbacks: SyncCallbacks): void {
    this.disposeClient();
    this.disposed = false;
    this.callbacks = callbacks;
    this.code = code;
    this.instanceId = `${deviceId}-${randomHex(3)}`;
    this.initialized = false;
    this.gotRemote = false;
    this.lastError = null;
    const gen = ++this.generation;
    callbacks.onStatus('connecting');

    deriveWorkspace(code)
      .then((crypto) => {
        if (gen !== this.generation || this.disposed) return;
        this.crypto = crypto;
        const client = mqtt.connect(SYNC_BROKER, {
          clientId: `fd_${randomHex(8)}`,
          clean: true,
          keepalive: 30,
          connectTimeout: 9000,
          reconnectPeriod: 2800,
          protocolVersion: 4,
          resubscribe: false,
        });
        this.client = client;

        client.on('connect', () => {
          if (gen !== this.generation) return;
          this.initialized = false;
          this.gotRemote = false;
          client.subscribe(crypto.topic, { qos: 1 }, (err) => {
            if (gen !== this.generation) return;
            if (err) {
              this.lastError = `Не удалось подписаться: ${err.message}`;
              callbacks.onStatus('error', this.lastError);
              return;
            }
            callbacks.onStatus('syncing');
            this.armNoRemoteTimer(gen);
          });
        });

        client.on('message', (topic, payload) => {
          if (gen !== this.generation || topic !== crypto.topic) return;
          void this.handleMessage(payload.toString(), gen);
        });

        client.on('reconnect', () => {
          if (gen !== this.generation) return;
          callbacks.onStatus('connecting');
        });

        client.on('close', () => {
          if (gen !== this.generation) return;
          this.initialized = false;
          this.gotRemote = false;
          this.clearTimers();
          callbacks.onStatus('offline');
        });

        client.on('offline', () => {
          if (gen !== this.generation) return;
          this.initialized = false;
          this.gotRemote = false;
          this.clearTimers();
          callbacks.onStatus('offline');
        });

        client.on('error', (err) => {
          if (gen !== this.generation) return;
          this.lastError = err?.message || 'Нет соединения с relay';
          callbacks.onStatus('offline', this.lastError);
        });
      })
      .catch((err: unknown) => {
        if (gen !== this.generation) return;
        this.lastError = err instanceof Error ? err.message : 'Ошибка синхронизации';
        callbacks.onStatus('error', this.lastError);
      });
  }

  private armNoRemoteTimer(gen: number): void {
    if (this.noRemoteTimer) clearTimeout(this.noRemoteTimer);
    this.noRemoteTimer = setTimeout(() => {
      if (gen !== this.generation || this.gotRemote || this.initialized) return;
      this.initialized = true;
      try {
        this.callbacks?.onNoRemote();
      } catch (err) {
        console.warn('onNoRemote failed', err);
      }
      void this.publishNow();
    }, RETAINED_WAIT_MS);
  }

  private async handleMessage(raw: string, gen: number): Promise<void> {
    if (!this.crypto || gen !== this.generation) return;
    let decrypted: { from: string; ts: number; doc: WorkspaceDoc };
    try {
      decrypted = await decryptEnvelope(raw, this.code);
    } catch (err) {
      // A message we cannot decrypt (foreign/corrupted) is ignored; never overwrite it blindly.
      console.warn('Focus Deck: не удалось расшифровать сообщение синхронизации', err);
      this.lastError = 'Получено сообщение, которое не удалось расшифровать';
      this.callbacks?.onStatus('error', this.lastError);
      return;
    }
    if (gen !== this.generation || decrypted.from === this.instanceId) return;
    this.gotRemote = true;
    this.clearNoRemoteTimer();
    if (!this.initialized) this.initialized = true;
    this.lastError = null;
    let result: { localChanged: boolean; needPublish: boolean };
    try {
      result = this.callbacks!.onRemote(decrypted.doc, decrypted.from);
    } catch (err) {
      console.warn('Focus Deck: merge failed', err);
      return;
    }
    if (result.needPublish) {
      this.schedulePublish(140);
    } else {
      this.callbacks?.onStatus('synced', null);
    }
  }

  /** Called by the app after any local mutation. */
  notifyLocalChange(): void {
    if (!this.client?.connected) return;
    this.callbacks?.onStatus('syncing', null);
    if (!this.initialized) return; // initial exchange will publish the full local doc
    this.schedulePublish(380);
  }

  private schedulePublish(delay: number): void {
    if (this.publishTimer) clearTimeout(this.publishTimer);
    this.publishTimer = setTimeout(() => {
      this.publishTimer = null;
      void this.publishNow();
    }, delay);
  }

  async publishNow(): Promise<void> {
    if (this.publishing) {
      this.publishAgain = true;
      return;
    }
    const client = this.client;
    if (!client?.connected || !this.crypto || this.disposed || !this.callbacks) return;
    const gen = this.generation;
    this.publishing = true;
    this.publishAgain = false;
    try {
      const doc = this.callbacks.getDoc();
      const payload = await encryptDoc(doc, this.code, this.instanceId);
      if (gen !== this.generation || !this.client?.connected) return;
      await new Promise<void>((resolve, reject) => {
        client.publish(
          this.crypto!.topic,
          payload,
          { qos: 1, retain: true },
          (err) => (err ? reject(err) : resolve()),
        );
      });
      if (gen !== this.generation) return;
      this.lastError = null;
      this.callbacks.onStatus('synced', null);
    } catch (err) {
      if (gen !== this.generation) return;
      this.lastError = err instanceof Error ? err.message : 'Не удалось опубликовать изменения';
      this.callbacks.onStatus('error', this.lastError);
    } finally {
      this.publishing = false;
      if (this.publishAgain && gen === this.generation && !this.disposed) {
        this.publishAgain = false;
        this.schedulePublish(120);
      }
    }
  }

  private clearNoRemoteTimer(): void {
    if (this.noRemoteTimer) {
      clearTimeout(this.noRemoteTimer);
      this.noRemoteTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearNoRemoteTimer();
    if (this.publishTimer) {
      clearTimeout(this.publishTimer);
      this.publishTimer = null;
    }
  }

  private disposeClient(): void {
    this.generation += 1;
    this.clearTimers();
    if (this.client) {
      const old = this.client;
      this.client = null;
      old.removeAllListeners();
      try {
        old.end(true);
      } catch {
        // ignore
      }
    }
  }

  /** Disconnect and clear pending work, e.g. before changing workspace. */
  stop(): void {
    this.disposed = true;
    this.generation += 1;
    this.clearTimers();
    if (this.client) {
      const old = this.client;
      this.client = null;
      old.removeAllListeners();
      try {
        old.end(true);
      } catch {
        // ignore
      }
    }
  }

  disconnect(): void {
    this.disposeClient();
  }

  get topicSuffix(): string {
    return this.crypto ? this.crypto.topic.split('/').pop() || '' : '';
  }
}

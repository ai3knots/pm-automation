import "server-only";

import { EventEmitter } from "node:events";
import { Client } from "pg";

export type NotificationBusEvent = {
  id: string;
  recipientId: string;
  kind: string;
};

const CHANNEL = "crm_notifications";

class NotificationBus {
  private readonly emitter = new EventEmitter();
  private client: Client | null = null;
  private connecting = false;
  private subscriberCount = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 1000;

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  private async ensureConnected() {
    if (this.client || this.connecting || this.subscriberCount === 0) return;
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) return;

    this.connecting = true;
    const client = new Client({ connectionString });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      this.backoffMs = 1000;
      client.on("notification", (msg) => {
        if (msg.channel !== CHANNEL || !msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload) as NotificationBusEvent;
          if (parsed?.recipientId) {
            this.emitter.emit(`recipient:${parsed.recipientId}`, parsed);
          }
        } catch {
          // Ignore malformed payloads
        }
      });
      client.on("error", () => {
        this.scheduleReconnect();
      });
      client.on("end", () => {
        if (this.client === client) {
          this.client = null;
          this.scheduleReconnect();
        }
      });
      this.client = client;
    } catch {
      await client.end().catch(() => {});
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private scheduleReconnect() {
    if (this.client) {
      const old = this.client;
      this.client = null;
      void old.end().catch(() => {});
    }
    if (this.subscriberCount === 0 || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.ensureConnected();
    }, delay);
  }

  subscribe(recipientId: string, listener: (event: NotificationBusEvent) => void): () => void {
    const channel = `recipient:${recipientId}`;
    this.emitter.on(channel, listener);
    this.subscriberCount += 1;
    void this.ensureConnected();

    return () => {
      this.emitter.off(channel, listener);
      this.subscriberCount = Math.max(0, this.subscriberCount - 1);
      if (this.subscriberCount === 0) {
        void this.close();
      }
    };
  }

  publishLocal(event: NotificationBusEvent) {
    this.emitter.emit(`recipient:${event.recipientId}`, event);
  }

  async close() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const client = this.client;
    this.client = null;
    if (client) {
      await client.end().catch(() => {});
    }
  }
}

const globalForBus = globalThis as unknown as { notificationBus?: NotificationBus };
const bus = globalForBus.notificationBus ?? new NotificationBus();
if (process.env.NODE_ENV !== "production") globalForBus.notificationBus = bus;

export function subscribeNotifications(
  recipientId: string,
  listener: (event: NotificationBusEvent) => void,
) {
  return bus.subscribe(recipientId, listener);
}

export function publishLocalNotification(event: NotificationBusEvent) {
  bus.publishLocal(event);
}

export function closeNotificationBus() {
  return bus.close();
}

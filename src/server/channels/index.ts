/**
 * Channel adapter interface.
 * Implement this to connect external messaging platforms to the daemon.
 */
export interface Channel {
  /** Unique channel identifier. */
  name: string;
  /** Start listening for messages. */
  start(): Promise<void>;
  /** Stop the channel. */
  stop(): Promise<void>;
  /** Send a message out through the channel. */
  sendMessage(target: string, text: string): Promise<void>;
}

/**
 * Channel registry for managing multiple channel adapters.
 */
export class ChannelRegistry {
  private channels = new Map<string, Channel>();

  register(channel: Channel): void {
    this.channels.set(channel.name, channel);
  }

  get(name: string): Channel | undefined {
    return this.channels.get(name);
  }

  async startAll(): Promise<void> {
    for (const channel of this.channels.values()) {
      await channel.start();
      console.log(`[channel] ${channel.name} started`);
    }
  }

  async stopAll(): Promise<void> {
    for (const channel of this.channels.values()) {
      await channel.stop();
    }
  }

  list(): string[] {
    return [...this.channels.keys()];
  }
}

/**
 * Example: Telegram channel adapter stub.
 * Implement the actual Bot API calls for production use.
 */
export class TelegramChannel implements Channel {
  name = "telegram";
  private botToken: string;
  private onMessage: (sender: string, text: string) => void;

  constructor(botToken: string, onMessage: (sender: string, text: string) => void) {
    this.botToken = botToken;
    this.onMessage = onMessage;
  }

  async start(): Promise<void> {
    // TODO: Implement Telegram Bot polling or webhook
    console.log("[telegram] channel registered (not yet implemented)");
  }

  async stop(): Promise<void> {
    // TODO: Cleanup
  }

  async sendMessage(chatId: string, text: string): Promise<void> {
    // TODO: Call Telegram sendMessage API
    console.log(`[telegram] send to ${chatId}: ${text.slice(0, 80)}`);
  }
}

import {
  getNewMessages,
  advanceCursor,
  markProcessed,
  getScheduledTasks,
  updateTaskRun,
  type StoredMessage,
} from "./db.ts";

export interface SchedulerConfig {
  /** Polling interval in ms (default: 5000) */
  pollInterval?: number;
  /** Handler called when new messages are found. */
  onMessages: (channel: string, messages: StoredMessage[]) => Promise<void>;
  /** Handler called when a scheduled task fires. */
  onScheduledTask: (taskId: number, prompt: string, channel: string) => Promise<void>;
}

/**
 * Async scheduler using setTimeout recursion.
 * Replaces blocking while(true) loops.
 */
export function createScheduler(config: SchedulerConfig) {
  const pollInterval = config.pollInterval ?? 5000;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const channels = new Set<string>(["default"]);

  /** Register a channel to poll. */
  function addChannel(channel: string): void {
    channels.add(channel);
  }

  /** Single poll iteration. */
  async function poll(): Promise<void> {
    if (!running) return;

    try {
      // Poll messages for each channel
      for (const channel of channels) {
        const messages = await getNewMessages(channel);
        if (messages.length > 0) {
          await config.onMessages(channel, messages);
          const lastId = messages[messages.length - 1]!.id;
          await advanceCursor(channel, lastId);
          for (const msg of messages) {
            await markProcessed(msg.id);
          }
        }
      }

      // Check scheduled tasks
      const tasks = await getScheduledTasks();
      const now = new Date();
      for (const task of tasks) {
        const nextRun = new Date(task.nextRunAt);
        if (nextRun <= now) {
          await config.onScheduledTask(task.id, task.prompt, task.channel);
          // Simple next run calculation: add 1 hour (proper cron parsing can be added)
          const nextRunAt = new Date(
            now.getTime() + 3600_000
          ).toISOString();
          await updateTaskRun(task.id, nextRunAt);
        }
      }
    } catch (err) {
      console.error("[scheduler] poll error:", err);
    }

    // Schedule next poll
    if (running) {
      timer = setTimeout(poll, pollInterval);
    }
  }

  return {
    /** Start the scheduler. */
    start(): void {
      if (running) return;
      running = true;
      console.log(`[scheduler] started (interval: ${pollInterval}ms)`);
      // Start first poll immediately
      poll();
    },

    /** Stop the scheduler. */
    stop(): void {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      console.log("[scheduler] stopped");
    },

    /** Add a channel to poll. */
    addChannel,

    /** Check if running. */
    isRunning(): boolean {
      return running;
    },
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;

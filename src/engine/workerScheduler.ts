/**
 * Single-Worker cooperative priority scheduler.
 *
 * Keeps GPU/TF.js execution strictly serial while allowing `interactive`
 * requests (e.g. drill retry fast eval) to preempt background `normal` work
 * at quiescent batch boundaries without reloading or duplicating models.
 */

export type WorkerTaskPriority = 'control' | 'interactive' | 'normal';

export function yieldMacrotask(): Promise<void> {
  if (typeof MessageChannel === 'function') {
    return new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.onmessage = null;
        ch.port1.close();
        ch.port2.close();
        resolve();
      };
      ch.port2.postMessage(undefined);
    });
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

export interface WorkerPrioritySchedulerOptions<T extends { id: string }> {
  runTask: (task: T, priority: WorkerTaskPriority) => Promise<void>;
  onCancelled: (id: string) => void;
  onError: (id: string, err: unknown) => void;
  onAfterTask?: (task: T, priority: WorkerTaskPriority) => void;
  yieldTurn?: () => Promise<void>;
  now?: () => number;
}

export class WorkerPriorityScheduler<T extends { id: string }> {
  private readonly controlQueue: T[] = [];
  private readonly interactiveQueue: T[] = [];
  private readonly normalQueue: T[] = [];
  private readonly cancelledIds = new Set<string>();
  private readonly runTask: (task: T, priority: WorkerTaskPriority) => Promise<void>;
  private readonly onCancelled: (id: string) => void;
  private readonly onError: (id: string, err: unknown) => void;
  private readonly onAfterTask?: (task: T, priority: WorkerTaskPriority) => void;
  private readonly yieldTurn: () => Promise<void>;
  private readonly now: () => number;
  private running = false;
  private drainingInteractive = false;

  constructor(opts: WorkerPrioritySchedulerOptions<T>) {
    this.runTask = opts.runTask;
    this.onCancelled = opts.onCancelled;
    this.onError = opts.onError;
    this.onAfterTask = opts.onAfterTask;
    this.yieldTurn = opts.yieldTurn ?? yieldMacrotask;
    this.now = opts.now ?? (() => performance.now());
  }

  enqueue(task: T, priority: WorkerTaskPriority): void {
    const queue =
      priority === 'control'
        ? this.controlQueue
        : priority === 'interactive'
          ? this.interactiveQueue
          : this.normalQueue;
    queue.push(task);
    void this.pump();
  }

  cancel(id: string): void {
    if (this.removeQueued(this.interactiveQueue, id) || this.removeQueued(this.normalQueue, id)) {
      this.cancelledIds.delete(id);
      this.onCancelled(id);
      return;
    }
    this.cancelledIds.add(id);
  }

  isCancelled(id: string): boolean {
    return this.cancelledIds.has(id);
  }

  consumeCancellation(id: string): boolean {
    if (!this.cancelledIds.has(id)) return false;
    this.cancelledIds.delete(id);
    this.onCancelled(id);
    return true;
  }

  clearCancellation(id: string): void {
    this.cancelledIds.delete(id);
  }

  private removeQueued(queue: T[], id: string): boolean {
    const idx = queue.findIndex((item) => item.id === id);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    return true;
  }

  private dequeueNext(): { task: T; priority: WorkerTaskPriority } | null {
    if (this.controlQueue.length > 0) {
      return { task: this.controlQueue.shift()!, priority: 'control' };
    }
    if (this.interactiveQueue.length > 0) {
      return { task: this.interactiveQueue.shift()!, priority: 'interactive' };
    }
    if (this.normalQueue.length > 0) {
      return { task: this.normalQueue.shift()!, priority: 'normal' };
    }
    return null;
  }

  private async executeOne(task: T, priority: WorkerTaskPriority): Promise<void> {
    if (this.consumeCancellation(task.id)) return;
    try {
      await this.runTask(task, priority);
      if (!this.isCancelled(task.id)) {
        this.onAfterTask?.(task, priority);
      }
    } catch (err) {
      this.onError(task.id, err);
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (true) {
        const next = this.dequeueNext();
        if (!next) break;
        await this.executeOne(next.task, next.priority);
      }
    } finally {
      this.running = false;
      // Re-arm if anything arrived synchronously during teardown.
      if (
        this.controlQueue.length > 0 ||
        this.interactiveQueue.length > 0 ||
        this.normalQueue.length > 0
      ) {
        void this.pump();
      }
    }
  }

  /**
   * Yield to the event loop at a quiescent GPU batch boundary so newly posted
   * `cancel` or `interactive` messages are received and drained serially.
   * Returns total paused milliseconds so callers can exclude preemption time.
   */
  async yieldToInteractive(callerId: string, onResume?: () => void): Promise<number> {
    const pauseStartMs = this.now();
    await this.yieldTurn();

    let preempted = false;
    if (!this.drainingInteractive && this.interactiveQueue.length > 0) {
      this.drainingInteractive = true;
      try {
        while (this.interactiveQueue.length > 0) {
          preempted = true;
          const next = this.interactiveQueue.shift()!;
          await this.executeOne(next, 'interactive');
        }
      } finally {
        this.drainingInteractive = false;
      }
    }

    if (preempted && !this.isCancelled(callerId)) {
      onResume?.();
    }
    return Math.max(0, this.now() - pauseStartMs);
  }
}

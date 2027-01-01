/**
 * 主线程 KataGo Worker 异步客户端封装
 */
import { checkpoint, reportDiagnostic } from '../platform/diagnostics';
import type { StoneNumColor } from '../core/board19';
import type { FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import type { PositionRecipe19 } from '../core/sgf';
import type { EngineWorkerRequest, EngineWorkerResponse } from './katagoWorker';
import type { ModelLoadProgress } from './modelCache';
import type { ScanGameCruxResult19 } from './quickReads19';

export interface EngineReadyStatus {
  backend: string;
  mainModelName: string;
  humanModelName: string | null;
}

export interface AnalyzeFourWayOptions {
  interactive?: boolean;
  onTiming?: (timing: { totalMs: number; computeMs: number }) => void;
}

export class EngineRequestCancelledError extends Error {
  readonly requestId: string;
  constructor(requestId: string) {
    super(`引擎请求已取消 (${requestId})`);
    this.name = 'EngineRequestCancelledError';
    this.requestId = requestId;
  }
}

export function isEngineCancelledError(err: unknown): boolean {
  return err instanceof EngineRequestCancelledError || (err instanceof Error && err.name === 'EngineRequestCancelledError');
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type EngineWorkerReqType = Exclude<EngineWorkerRequest['type'], 'cancel'>;

export class KataGoClient19 {
  private worker: Worker | null = null;
  private reqCounter = 0;
  private lastPhase?: ModelLoadProgress['phase'];
  private pending = new Map<
    string,
    {
      reqType: EngineWorkerReqType;
      sentAt: number;
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      onScanProgress?: (completed: number, total: number) => void;
      onTiming?: (timing: { totalMs: number; computeMs: number }) => void;
    }
  >();
  private progressListeners = new Set<(p: ModelLoadProgress) => void>();

  private failAllPendingAndReset(err: Error): void {
    const active = this.worker;
    this.worker = null;
    if (active) {
      active.onmessage = null;
      active.onerror = null;
      active.onmessageerror = null;
      active.terminate();
    }
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./katagoWorker.ts', import.meta.url), { type: 'module' });
    w.onerror = (e) => {
      reportDiagnostic('worker', e?.message, e?.lineno, e?.colno);
      checkpoint({ phase: 'idle' });
      this.failAllPendingAndReset(new Error('对弈推理 Worker 异常退出，请重试'));
    };
    w.onmessageerror = () => {
      reportDiagnostic('message');
      checkpoint({ phase: 'idle' });
      this.failAllPendingAndReset(new Error('对弈推理 Worker 通信异常，请重试'));
    };
    w.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'backend') {
        checkpoint({ backend: msg.backend });
        return;
      }
      if (msg.type === 'task') {
        checkpoint({ phase: msg.phase });
        return;
      }
      if (msg.type === 'memory') {
        checkpoint({ tensors: msg.tensors, tensorMiB: msg.tensorMiB, gpuMiB: msg.gpuMiB });
        return;
      }
      if (msg.type === 'gpu_lost') {
        reportDiagnostic('gpu_lost');
        return;
      }
      if (msg.type === 'progress') {
        if (msg.progress.phase !== this.lastPhase) {
          this.lastPhase = msg.progress.phase;
          checkpoint({ phase: msg.progress.phase });
        }
        for (const cb of this.progressListeners) cb(msg.progress);
        return;
      }
      if (msg.type === 'scan_progress') {
        this.pending.get(msg.id)?.onScanProgress?.(msg.completed, msg.total);
        return;
      }
      if (msg.type === 'error') reportDiagnostic('engine', msg.message);
      if (msg.type === 'cancelled') {
        const item = this.pending.get(msg.id);
        if (item) {
          this.pending.delete(msg.id);
          item.reject(new EngineRequestCancelledError(msg.id));
        }
        if (this.pending.size === 0) checkpoint({ phase: 'idle' });
        return;
      }
      if (msg.type === 'error') {
        if (msg.id && this.pending.has(msg.id)) {
          const item = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          item.reject(new Error(msg.message));
        }
        if (this.pending.size === 0) checkpoint({ phase: 'idle' });
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) {
        if (this.pending.size === 0) checkpoint({ phase: 'idle' });
        return;
      }
      this.pending.delete(msg.id);
      if (this.pending.size === 0) checkpoint({ phase: 'idle' });
      if (msg.type === 'ready') {
        entry.resolve({
          backend: msg.backend,
          mainModelName: msg.mainModelName,
          humanModelName: msg.humanModelName,
        } satisfies EngineReadyStatus);
      } else if (msg.type === 'bot_move_done') {
        entry.resolve({ move: msg.move, analysis: msg.analysis });
      } else if (msg.type === 'analyze_done') {
        entry.resolve(msg.analysis);
      } else if (msg.type === 'four_way_done') {
        const totalMs = Math.max(0, Math.round(performance.now() - entry.sentAt));
        const computeMs = Math.max(0, Math.min(totalMs, Math.round(msg.computeMs ?? totalMs)));
        entry.onTiming?.({ totalMs, computeMs });
        entry.resolve(msg.reads);
      } else if (msg.type === 'scan_game_crux_done') {
        entry.resolve({ candidates: msg.candidates, curve: msg.curve } satisfies ScanGameCruxResult19);
      }
    };
    this.worker = w;
    return w;
  }

  onProgress(cb: (p: ModelLoadProgress) => void): () => void {
    this.progressListeners.add(cb);
    return () => this.progressListeners.delete(cb);
  }

  private sendRequest<T>(
    payload: DistributiveOmit<Exclude<EngineWorkerRequest, { type: 'cancel' }>, 'id'>,
    callbacks?: {
      onScanProgress?: (completed: number, total: number) => void;
      onTiming?: (timing: { totalMs: number; computeMs: number }) => void;
    },
  ): { id: string; promise: Promise<T> } {
    const w = this.ensureWorker();
    const id = `req_${++this.reqCounter}`;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        reqType: payload.type,
        sentAt: performance.now(),
        resolve: (val) => resolve(val as T),
        reject,
        onScanProgress: callbacks?.onScanProgress,
        onTiming: callbacks?.onTiming,
      });
      w.postMessage({ ...payload, id } as EngineWorkerRequest);
    });
    return { id, promise };
  }

  init(opts: { enableDualNet?: boolean; mainUrls?: string[]; humanUrls?: string[] } = {}): Promise<EngineReadyStatus> {
    return this.sendRequest<EngineReadyStatus>({ type: 'init', ...opts }).promise;
  }

  uploadCustomModel(slot: 'main' | 'human', bytes: Uint8Array): Promise<EngineReadyStatus> {
    return this.sendRequest<EngineReadyStatus>({ type: 'upload_model', slot, bytes }).promise;
  }

  selectBotMove(recipe: PositionRecipe19, kyu: number): Promise<{ move: number; analysis: PositionAnalysis19 }> {
    return this.sendRequest<{ move: number; analysis: PositionAnalysis19 }>({
      type: 'bot_move',
      recipe,
      kyu,
    }).promise;
  }

  analyzePosition(recipe: PositionRecipe19, visits = 80, kyu?: number): { id: string; promise: Promise<PositionAnalysis19> } {
    return this.sendRequest<PositionAnalysis19>({
      type: 'analyze',
      recipe,
      visits,
      kyu,
    });
  }

  analyzeFourWay(
    beforeRecipe: PositionRecipe19,
    move: number,
    visits = 80,
    kyu = 15,
    fast = false,
    withBestBranch = false,
    options?: AnalyzeFourWayOptions,
  ): { id: string; promise: Promise<FourWayReads19> } {
    return this.sendRequest<FourWayReads19>(
      {
        type: 'analyze_four_way',
        beforeRecipe,
        move,
        visits,
        kyu,
        fast,
        withBestBranch,
        ...(options?.interactive ? { interactive: true } : {}),
      },
      options?.onTiming ? { onTiming: options.onTiming } : undefined,
    );
  }

  scanGameCrux(
    recipe: PositionRecipe19,
    targetColor: StoneNumColor | 'both',
    onScanProgress?: (completed: number, total: number) => void,
  ): { id: string; promise: Promise<ScanGameCruxResult19> } {
    return this.sendRequest<ScanGameCruxResult19>(
      {
        type: 'scan_game_crux',
        recipe,
        targetColor,
      },
      { onScanProgress },
    );
  }

  cancel(targetId: string): void {
    const item = this.pending.get(targetId);
    if (item) {
      this.pending.delete(targetId);
      item.reject(new EngineRequestCancelledError(targetId));
    }
    this.worker?.postMessage({ type: 'cancel', targetId } satisfies EngineWorkerRequest);
  }

  cancelActiveAnalyses(): void {
    const toCancel: string[] = [];
    for (const [id, entry] of this.pending.entries()) {
      if (entry.reqType !== 'init' && entry.reqType !== 'upload_model') {
        toCancel.push(id);
      }
    }
    for (const id of toCancel) {
      this.cancel(id);
    }
  }

  dispose(): void {
    this.failAllPendingAndReset(new Error('对弈引擎已重置，请重试当前操作'));
  }
}

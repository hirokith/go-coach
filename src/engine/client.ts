/**
 * 主线程 KataGo Worker 异步客户端封装
 */
import type { WorkerBenchmarkPayload } from '../../shared/benchmark';
import type { StoneNumColor } from '../core/board19';
import type { FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import type { PositionRecipe19 } from '../core/sgf';
import type { EngineWorkerRequest, EngineWorkerResponse } from './katagoWorker';
import type { ScanGameCruxResult19 } from './mcts19';
import type { ModelLoadProgress } from './modelCache';

export interface EngineReadyStatus {
  backend: string;
  mainModelName: string;
  humanModelName: string | null;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export class KataGoClient19 {
  private worker: Worker | null = null;
  private reqCounter = 0;
  private pending = new Map<
    string,
    {
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      onScanProgress?: (completed: number, total: number) => void;
      onBenchProgress?: (stage: string, detail?: string) => void;
    }
  >();
  private progressListeners = new Set<(p: ModelLoadProgress) => void>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./katagoWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        for (const cb of this.progressListeners) cb(msg.progress);
        return;
      }
      if (msg.type === 'scan_progress') {
        this.pending.get(msg.id)?.onScanProgress?.(msg.completed, msg.total);
        return;
      }
      if (msg.type === 'benchmark_progress') {
        this.pending.get(msg.id)?.onBenchProgress?.(msg.stage, msg.detail);
        return;
      }
      if (msg.type === 'error') {
        if (msg.id && this.pending.has(msg.id)) {
          const item = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          item.reject(new Error(msg.message));
        }
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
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
        entry.resolve(msg.reads);
      } else if (msg.type === 'scan_game_crux_done') {
        entry.resolve({ candidates: msg.candidates, curve: msg.curve } satisfies ScanGameCruxResult19);
      } else if (msg.type === 'benchmark_done') {
        entry.resolve(msg.result);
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
      onBenchProgress?: (stage: string, detail?: string) => void;
    },
  ): { id: string; promise: Promise<T> } {
    const w = this.ensureWorker();
    const id = `req_${++this.reqCounter}`;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        onScanProgress: callbacks?.onScanProgress,
        onBenchProgress: callbacks?.onBenchProgress,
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
  ): { id: string; promise: Promise<FourWayReads19> } {
    return this.sendRequest<FourWayReads19>({
      type: 'analyze_four_way',
      beforeRecipe,
      move,
      visits,
      kyu,
      fast,
    });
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

  runBenchmark(
    onBenchProgress?: (stage: string, detail?: string) => void,
  ): Promise<WorkerBenchmarkPayload> {
    return this.sendRequest<WorkerBenchmarkPayload>(
      { type: 'benchmark' },
      { onBenchProgress },
    ).promise;
  }

  cancel(targetId: string): void {
    this.worker?.postMessage({ type: 'cancel', targetId } satisfies EngineWorkerRequest);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

/**
 * 主线程 KataGo Worker 异步客户端封装
 */
import type { FourWayReads19, PositionAnalysis19 } from '../core/explain19';
import type { PositionRecipe19 } from '../core/sgf';
import type { EngineWorkerRequest, EngineWorkerResponse } from './katagoWorker';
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
    { resolve: (val: any) => void; reject: (err: Error) => void }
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
  ): { id: string; promise: Promise<T> } {
    const w = this.ensureWorker();
    const id = `req_${++this.reqCounter}`;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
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
  ): { id: string; promise: Promise<FourWayReads19> } {
    return this.sendRequest<FourWayReads19>({
      type: 'analyze_four_way',
      beforeRecipe,
      move,
      visits,
      kyu,
    });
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

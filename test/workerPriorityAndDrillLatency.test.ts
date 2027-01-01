// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AREA, BLACK, coordToPt, PASS, toFlatIndex } from '../src/core/board19';
import type { DrillSessionState } from '../src/core/drillSession';
import { GameTree19 } from '../src/core/sgf';
import type { KataGoClient19 } from '../src/engine/client';
import type { KataGoTfNet19, NetEvalOutput19 } from '../src/engine/katagoTfNet';
import {
  BatchedNetEvaluator19,
  buildPositionFromRecipe19,
  fastAnalyzeFourWay19,
  MctsSearch19,
  scanGameCrux19,
} from '../src/engine/mcts19';
import { WorkerPriorityScheduler } from '../src/engine/workerScheduler';
import { useDrillSession } from '../src/hooks/useDrillSession';
import * as diagnostics from '../src/platform/diagnostics';

function makeDeterministicNet(
  delayMs: number,
  hooks?: {
    onEnterBatch?: () => void;
    onExitBatch?: () => void;
  },
): KataGoTfNet19 {
  const bestFlat = toFlatIndex(coordToPt('Q16')!);
  return {
    hasMetaEncoder: false,
    async evaluateBatch(
      _spatial: Float32Array,
      _global: Float32Array,
      toPlays: number[],
    ): Promise<NetEvalOutput19[]> {
      hooks?.onEnterBatch?.();
      try {
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        return toPlays.map(() => {
          const policyLogits = new Float32Array(AREA + 1);
          policyLogits.fill(-4);
          policyLogits[bestFlat] = 5;
          policyLogits[toFlatIndex(coordToPt('D4')!)] = 3.2;
          return {
            policyLogits,
            blackWinProb: 0.56,
            blackLossProb: 0.44,
            noResultProb: 0,
            blackScoreLead: 1.5,
            blackOwnership: new Float32Array(AREA),
          };
        });
      } finally {
        hooks?.onExitBatch?.();
      }
    },
  } as unknown as KataGoTfNet19;
}

describe('WorkerPriorityScheduler & cooperative preemption', () => {
  it('preempts a normal task at batch boundaries while staying strictly serial', async () => {
    const order: string[] = [];
    const cancelled: string[] = [];
    const resumed: string[] = [];
    const errors: Array<{ id: string; err: unknown }> = [];
    let activeBatchOps = 0;
    let maxConcurrentBatches = 0;

    type Task = { id: string; kind: 'control' | 'interactive' | 'normal'; batches?: number; fail?: boolean };

    const scheduler = new WorkerPriorityScheduler<Task>({
      yieldTurn: () => new Promise((r) => setTimeout(r, 0)),
      onCancelled: (id) => cancelled.push(id),
      onError: (id, err) => errors.push({ id, err }),
      runTask: async (task, priority) => {
        if (priority === 'normal') {
          const total = task.batches ?? 4;
          for (let i = 0; i < total; i++) {
            await scheduler.yieldToInteractive(task.id, () => resumed.push(`${task.id}:b${i}`));
            if (scheduler.consumeCancellation(task.id)) return;
            activeBatchOps += 1;
            maxConcurrentBatches = Math.max(maxConcurrentBatches, activeBatchOps);
            try {
              order.push(`${task.id}:b${i}`);
              await new Promise((r) => setTimeout(r, 2));
              if (i === 0) {
                scheduler.enqueue({ id: 'retry_err', kind: 'interactive', fail: true }, 'interactive');
                scheduler.enqueue({ id: 'retry_ok', kind: 'interactive' }, 'interactive');
              }
            } finally {
              activeBatchOps -= 1;
            }
          }
          order.push(`${task.id}:done`);
          return;
        }
        activeBatchOps += 1;
        maxConcurrentBatches = Math.max(maxConcurrentBatches, activeBatchOps);
        try {
          if (task.fail) {
            order.push(`${task.id}:boom`);
            throw new Error('interactive failure');
          }
          order.push(`${task.id}:done`);
        } finally {
          activeBatchOps -= 1;
        }
      },
    });

    scheduler.enqueue({ id: 'deep', kind: 'normal', batches: 4 }, 'normal');
    await new Promise((r) => setTimeout(r, 40));

    expect(maxConcurrentBatches).toBe(1);
    expect(resumed).toEqual(['deep:b1']);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.id).toBe('retry_err');
    expect(order.indexOf('retry_ok:done')).toBeLessThan(order.indexOf('deep:b1'));
    expect(order.at(-1)).toBe('deep:done');
    expect(cancelled).toEqual([]);
  });

  it('orders control before interactive before normal and removes cancelled queued tasks', async () => {
    const order: string[] = [];
    const cancelled: string[] = [];

    type Task = { id: string };
    const scheduler = new WorkerPriorityScheduler<Task>({
      yieldTurn: () => Promise.resolve(),
      onCancelled: (id) => cancelled.push(id),
      onError: () => {},
      runTask: async (task) => {
        order.push(task.id);
        await new Promise((r) => setTimeout(r, 5));
      },
    });

    scheduler.enqueue({ id: 'init' }, 'control');
    scheduler.enqueue({ id: 'normal_1' }, 'normal');
    scheduler.enqueue({ id: 'normal_cancel' }, 'normal');
    scheduler.enqueue({ id: 'inter_1' }, 'interactive');
    scheduler.enqueue({ id: 'inter_cancel' }, 'interactive');
    scheduler.cancel('normal_cancel');
    scheduler.cancel('inter_cancel');

    await new Promise((r) => setTimeout(r, 40));
    expect(order).toEqual(['init', 'inter_1', 'normal_1']);
    expect(cancelled).toEqual(['normal_cancel', 'inter_cancel']);
  });

  it('aborts a paused normal task immediately when cancelled during interactive preemption', async () => {
    const order: string[] = [];
    const cancelled: string[] = [];
    const resumed: string[] = [];

    type Task = { id: string };
    const scheduler = new WorkerPriorityScheduler<Task>({
      yieldTurn: () => Promise.resolve(),
      onCancelled: (id) => cancelled.push(id),
      onError: () => {},
      runTask: async (task, priority) => {
        if (priority === 'normal') {
          order.push('normal:b0');
          scheduler.enqueue({ id: 'inter' }, 'interactive');
          scheduler.cancel(task.id);
          await scheduler.yieldToInteractive(task.id, () => resumed.push(task.id));
          if (scheduler.consumeCancellation(task.id)) return;
          order.push('normal:b1');
          return;
        }
        order.push('inter:done');
      },
    });

    scheduler.enqueue({ id: 'normal' }, 'normal');
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['normal:b0', 'inter:done']);
    expect(cancelled).toEqual(['normal']);
    expect(resumed).toEqual([]);
  });

  it('lets fastAnalyzeFourWay19 preempt a 32-visit MctsSearch19 without losing visits or changing score lead', async () => {
    let concurrent = 0;
    let maxConcurrent = 0;
    const net = makeDeterministicNet(8, {
      onEnterBatch: () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
      },
      onExitBatch: () => {
        concurrent -= 1;
      },
    });
    const evaluator = new BatchedNetEvaluator19(net, 8, 2000);
    const recipe = { setup: [], whiteFirst: false, moves: [], komi: 7.5, resetPasses: false };
    const built = buildPositionFromRecipe19(recipe);

    let retryFinishedBeforeDeep = false;
    let deepDone = false;
    let resolveDeep!: () => void;
    const deepFinished = new Promise<void>((r) => {
      resolveDeep = r;
    });
    let retryReads: Awaited<ReturnType<typeof fastAnalyzeFourWay19>> | null = null;
    const order: string[] = [];
    const scheduler = new WorkerPriorityScheduler<{ id: string; kind: 'deep' | 'retry' }>({
      yieldTurn: () => new Promise((r) => setTimeout(r, 0)),
      onCancelled: () => {},
      onError: (_id, err) => {
        throw err;
      },
      runTask: async (task, priority) => {
        if (task.kind === 'deep') {
          const search = new MctsSearch19(built, { komi: 7.5, evaluator });
          await search.runPlayouts(32, {
            // Very tight budget proves pause time is excluded from maxTimeMs.
            maxTimeMs: 1000,
            beforeBatch: () => scheduler.yieldToInteractive(task.id),
          });
          deepDone = true;
          order.push(`deep:${search.visits}`);
          expect(search.visits).toBe(32);
          const analysis = search.toAnalysis(5);
          expect(analysis.moves[0]?.move).toBe(coordToPt('Q16'));
          expect(analysis.blackScoreLead).toBeCloseTo(1.5, 4);
          resolveDeep();
        } else {
          expect(priority).toBe('interactive');
          retryReads = await fastAnalyzeFourWay19({
            beforeRecipe: recipe,
            move: coordToPt('D4')!,
            evaluator,
          });
          retryFinishedBeforeDeep = !deepDone;
          order.push('retry:done');
        }
      },
    });

    scheduler.enqueue({ id: 'deep', kind: 'deep' }, 'normal');
    await new Promise((r) => setTimeout(r, 12));
    scheduler.enqueue({ id: 'retry', kind: 'retry' }, 'interactive');
    await deepFinished;

    expect(maxConcurrent).toBe(1);
    expect(retryFinishedBeforeDeep).toBe(true);
    expect(deepDone).toBe(true);
    expect(order).toEqual(['retry:done', 'deep:32']);
    expect(retryReads!.before.moves[0]?.move).toBe(coordToPt('Q16'));
    expect(retryReads!.before.blackScoreLead).toBeCloseTo(1.5, 4);
  });

  it('yields between scanGameCrux19 chunks so interactive requests do not wait for the entire scan', async () => {
    const net = makeDeterministicNet(2);
    const evaluator = new BatchedNetEvaluator19(net, 4, 2000);
    const moves: Array<[number, 1 | 2]> = [
      [coordToPt('D4')!, 1],
      [coordToPt('Q16')!, 2],
      [coordToPt('D16')!, 1],
      [coordToPt('Q4')!, 2],
      [coordToPt('K10')!, 1],
      [coordToPt('K4')!, 2],
    ];
    const recipe = { setup: [], whiteFirst: false, moves, komi: 7.5, resetPasses: false };
    let yieldCalls = 0;
    const res = await scanGameCrux19({
      recipe,
      evaluator,
      targetColor: 'both',
      beforeBatch: async () => {
        yieldCalls += 1;
        return 0;
      },
    });
    expect(yieldCalls).toBeGreaterThanOrEqual(2);
    expect(res.curve.length).toBe(moves.length + 1);
  });
});

describe('useDrillSession interactive priority, cancellation & slow_drill reporting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes interactive + onTiming, cancels deep & retry requests on exit, and reports slow_drill', async () => {
    const tree = new GameTree19();
    const rootNode = tree.root;
    const r14 = coordToPt('R14')!;
    tree.play(r14);
    const mistakeNode = tree.current;

    const deepSignals: AbortSignal[] = [];
    const evaluateMoveNodeRef = {
      current: vi.fn(async (_nodeId: string, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) deepSignals.push(opts.signal);
        return new Promise<null>(() => {});
      }),
    };

    const cancelledIds: string[] = [];
    let capturedOpts: { interactive?: boolean; onTiming?: (t: { totalMs: number; computeMs: number }) => void } | undefined;
    let resolveRetry!: (reads: Awaited<ReturnType<typeof fastAnalyzeFourWay19>>) => void;

    const engineStub = {
      analyzeFourWay: vi.fn(
        (
          _recipe,
          _move,
          _visits,
          _kyu,
          _fast,
          _withBestBranch,
          opts?: { interactive?: boolean; onTiming?: (t: { totalMs: number; computeMs: number }) => void },
        ) => {
          capturedOpts = opts;
          return {
            id: 'retry_req_1',
            promise: new Promise((resolve) => {
              resolveRetry = resolve;
            }),
          };
        },
      ),
      cancel: vi.fn((id: string) => {
        cancelledIds.push(id);
      }),
    } as unknown as KataGoClient19;

    const slowSpy = vi.spyOn(diagnostics, 'reportSlowDrill').mockImplementation(() => {});

    const initialDrillState: DrillSessionState = {
      mode: 'book_drill',
      mistakeGameId: 'g_test',
      mistakeMoveNum: 1,
      mistakeNodeId: mistakeNode.id,
      parentNodeId: rootNode.id,
      gameTitle: 'Test Drill',
      mover: 'black',
      expectedCoord: 'Q16',
      topCoords: ['Q16'],
      playedCoord: 'R14',
      bestPv: ['Q16'],
      playedPv: ['R14'],
      ptLoss: 5.0,
      gradeLabelZh: '失误',
      tacticalTags: [],
      status: 'trying',
      hintLevel: 0,
      wrongAttemptCount: 0,
      triedCoords: [],
      attempts: [],
      feedback: null,
      returnTo: { view: 'review', nodeId: mistakeNode.id, moveNum: 1 },
    };

    const { result, unmount } = renderHook(() =>
      useDrillSession({
        initialDrillState,
        mistakes: [],
        setMistakes: vi.fn(),
        treeRef: { current: tree },
        engineRef: { current: engineStub },
        engineReady: { backend: 'webgpu', mainModelName: 'b18', humanModelName: null },
        evaluateMoveNodeRef,
        speculativeDeepDelayMs: 0,
        gameId: 'g_test',
        activeView: 'review',
        studyMode: false,
        activeFact: null,
        factsMapRef: { current: new Map() },
        presentationState: null,
        currentKyuRef: { current: 15 },
        abortAiInFlight: vi.fn(),
        bumpTree: vi.fn(),
        getCurrentGameTitle: () => 'Test Drill',
        setActiveView: vi.fn(),
        setActiveFact: vi.fn(),
        setPresentationState: vi.fn(),
        setBoardDemo: vi.fn(),
        setSpotlightCoord: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        launchPresentationSlides: vi.fn(),
      }),
    );

    expect(deepSignals).toHaveLength(1);
    expect(deepSignals[0]!.aborted).toBe(false);

    // Start non-first-choice retry (D4 != Q16)
    let playPromise!: Promise<void>;
    act(() => {
      playPromise = result.current.handleDrillPlayPoint(coordToPt('D4')!);
    });
    expect(capturedOpts?.interactive).toBe(true);
    expect(typeof capturedOpts?.onTiming).toBe('function');

    // Resolve retry with slow totalMs vs fast computeMs
    capturedOpts?.onTiming?.({ totalMs: 1850, computeMs: 92 });
    const dummyAnalysis = {
      toPlay: BLACK,
      visits: 1,
      blackWinrate: 0.5,
      blackScoreLead: 0,
      blackOwnership: new Float32Array(AREA),
      moves: [{ move: coordToPt('Q16')!, visits: 1, winrate: 0.5, blackWinrate: 0.5, blackScoreLead: 0, prior: 0.8, pv: [] }],
      policy: new Float32Array(AREA + 1),
    };
    await act(async () => {
      resolveRetry({ before: dummyAnalysis, after: dummyAnalysis, threat: null, baseline: null });
      await playPromise;
    });
    expect(slowSpy).toHaveBeenCalledWith(1850, 92);

    // Trigger another in-flight retry then exit -> must cancel both retry and deep search
    act(() => {
      void result.current.handleDrillPlayPoint(coordToPt('D16')!);
    });
    act(() => {
      result.current.handleReturnFromDrill();
    });
    expect(cancelledIds).toContain('retry_req_1');
    expect(deepSignals[0]!.aborted).toBe(true);

    unmount();
    expect(PASS).toBeDefined();
  });
});

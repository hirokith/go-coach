// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLACK, pt, WHITE } from '../src/core/board19';
import { GameTree19 } from '../src/core/sgf';
import { useEngineBoot } from '../src/hooks/useEngineBoot';
import { usePwa } from '../src/hooks/usePwa';
import { useScoringAndJudgment } from '../src/hooks/useScoringAndJudgment';
import { useSmartHint } from '../src/hooks/useSmartHint';
import type { KataGoClient19 } from '../src/engine/client';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useEngineBoot', () => {
  it('boots dual-net, updates progress, uploads custom model, enables human net, and clears cache', async () => {
    const progressListeners: Array<(p: unknown) => void> = [];
    const initMock = vi.fn().mockResolvedValue({
      backend: 'webgpu',
      mainModelName: 'b18',
      humanModelName: 'h0',
    });
    const uploadMock = vi.fn().mockResolvedValue({
      backend: 'webgpu',
      mainModelName: 'b18',
      humanModelName: 'custom-h',
    });
    const disposeMock = vi.fn();

    vi.stubGlobal(
      'Worker',
      class {
        postMessage() {}
        terminate() {}
      },
    );

    const clientModule = await import('../src/engine/client');
    const origProto = clientModule.KataGoClient19.prototype;
    vi.spyOn(origProto, 'onProgress').mockImplementation((cb) => {
      progressListeners.push(cb as (p: unknown) => void);
      return () => {};
    });
    vi.spyOn(origProto, 'init').mockImplementation(initMock);
    vi.spyOn(origProto, 'uploadCustomModel').mockImplementation(uploadMock);
    vi.spyOn(origProto, 'dispose').mockImplementation(disposeMock);

    const showToast = vi.fn();
    const { result } = renderHook(() => useEngineBoot({ showToast }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.dualEngineReady).toBe(true);
    expect(result.current.engineError).toBeNull();

    // Progress callback
    act(() => {
      progressListeners[0]?.({
        modelKey: 'kata1-b18c384nbt-v1',
        phase: 'downloading',
        loadedBytes: 50,
        totalBytes: 100,
      });
    });
    expect(result.current.bootProgress.main.phase).toBe('downloading');

    // Upload custom model
    await act(async () => {
      await result.current.handleUploadModelFile(
        'human',
        new File([new Uint8Array([1, 2, 3])], 'custom.bin.gz'),
      );
    });
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('模型导入并缓存成功！');

    // Enable human net
    await act(async () => {
      await result.current.handleEnableHumanNet();
    });
    expect(showToast).toHaveBeenCalledWith('拟真棋风模型已启用');

    // Clear cache & reboot
    const beforeReboot = vi.fn();
    await act(async () => {
      await result.current.handleClearModelCache(beforeReboot);
    });
    expect(beforeReboot).toHaveBeenCalledTimes(1);
    expect(disposeMock).toHaveBeenCalledTimes(1);
  });

  it('handles boot failure and non-dual status', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        postMessage() {}
        terminate() {}
      },
    );
    const clientModule = await import('../src/engine/client');
    vi.spyOn(clientModule.KataGoClient19.prototype, 'onProgress').mockReturnValue(() => {});
    vi.spyOn(clientModule.KataGoClient19.prototype, 'init')
      .mockResolvedValueOnce({ backend: 'webgpu', mainModelName: 'b18', humanModelName: null })
      .mockRejectedValueOnce(new Error('network down'));

    const showToast = vi.fn();
    const { result } = renderHook(() => useEngineBoot({ showToast }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.dualEngineReady).toBe(false);
    expect(result.current.engineError).toContain('尚未就绪');

    await act(async () => {
      await result.current.startDualEngineBoot(true);
    });
    expect(result.current.engineError).toBe('network down');
  });
});

describe('useScoringAndJudgment', () => {
  function makeOpts(engine: KataGoClient19 | null) {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    tree.play(pt(15, 15));
    return {
      initialScoringState: null,
      treeRef: { current: tree },
      engineRef: { current: engine },
      engineReady: engine ? { backend: 'mock', mainModelName: 'm', humanModelName: 'h' } : null,
      gameId: 'g-score-1',
      playerColor: 'black' as const,
      playerNumColor: BLACK,
      opponentModeRef: { current: 'ai' as 'ai' | 'human' },
      isWorkbenchView: true,
      boardVersion: 1,
      currentKyuRef: { current: 15 },
      activeViewRef: { current: 'play' as const },
      factsMapRef: { current: new Map() },
      settledGamesRef: { current: new Set<string>() },
      abortAiInFlight: vi.fn(),
      bumpTree: vi.fn(),
      getCurrentGameTitle: () => '测试局',
      syncGame: vi.fn(),
      recordOutcome: vi.fn(),
      setProfile: vi.fn(),
      profile: {
        currentKyu: 15,
        wins: 0,
        losses: 0,
        streak: 0,
        bestKyu: null,
        mistakeTagCounts: {},
      },
      triggerLevelBanner: vi.fn(),
      setRecentGames: vi.fn(),
      gameEpochRef: { current: 1 },
      setAnalyzingMove: vi.fn(),
      onClearBoardOverlays: vi.fn(),
      onSnapshotSaved: vi.fn(),
    };
  }

  it('toggles territory judgment with engine refinement and handles reset', async () => {
    const ownership = new Float32Array(361).fill(0.4);
    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'j1',
        promise: Promise.resolve({
          toPlay: BLACK,
          visits: 16,
          blackWinrate: 0.62,
          blackScoreLead: 4.5,
          blackOwnership: ownership,
          moves: [],
          policy: new Float32Array(362),
        }),
      })),
      cancel: vi.fn(),
    } as unknown as KataGoClient19;

    const opts = makeOpts(engine);
    const { result } = renderHook(() => useScoringAndJudgment(opts));

    await act(async () => {
      result.current.handleToggleTerritoryJudgment();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.judgmentOpen).toBe(true);
    expect(result.current.judgmentData?.fromEngine).toBe(true);

    // Toggle off
    act(() => {
      result.current.handleToggleTerritoryJudgment();
    });
    expect(result.current.judgmentOpen).toBe(false);

    // Reset clears data
    act(() => {
      result.current.resetJudgmentForGameSwitch();
    });
    expect(result.current.judgmentData).toBeNull();
  });

  it('opens manual counting, toggles dead stone chain, confirms score, and handles resign', async () => {
    const ownership = new Float32Array(361).fill(0.2);
    const engine = {
      analyzePosition: vi.fn(() => ({
        id: 'c1',
        promise: Promise.resolve({
          toPlay: BLACK,
          visits: 24,
          blackWinrate: 0.55,
          blackScoreLead: 2.0,
          blackOwnership: ownership,
          moves: [],
          policy: new Float32Array(362),
        }),
      })),
      cancel: vi.fn(),
    } as unknown as KataGoClient19;

    const opts = makeOpts(engine);
    const { result } = renderHook(() => useScoringAndJudgment(opts));

    await act(async () => {
      await result.current.handleOpenManualCounting();
    });
    expect(result.current.scoringState?.mode).toBe('confirming');

    // Toggle dead stone chain on D16 (pt(3,3))
    act(() => {
      result.current.handleToggleDeadStoneChain(pt(3, 3));
    });
    expect(result.current.scoringState?.deadStones.has(pt(3, 3))).toBe(true);
    act(() => {
      result.current.handleToggleDeadStoneChain(pt(3, 3));
    });
    expect(result.current.scoringState?.deadStones.has(pt(3, 3))).toBe(false);

    // Confirm score
    act(() => {
      result.current.handleConfirmManualScore();
    });
    expect(result.current.scoringState?.mode).toBe('finished');
    expect(opts.recordOutcome).toHaveBeenCalledTimes(1);
    expect(opts.setProfile).toHaveBeenCalledTimes(1);

    // Manual resign in human mode
    opts.opponentModeRef.current = 'human';
    act(() => {
      result.current.handleManualResign();
    });
    expect(result.current.scoringState?.headlineZh).toContain('认输');

    // Manual resign in AI mode
    opts.opponentModeRef.current = 'ai';
    act(() => {
      result.current.handleManualResign();
    });
    expect(result.current.scoringState?.winner).toBe(WHITE);
  });
});

describe('usePwa', () => {
  it('handles online/offline, beforeinstallprompt, installApp, and appinstalled', async () => {
    const promptFn = vi.fn().mockResolvedValue(undefined);
    const fakePrompt = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: promptFn,
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    });

    const { result } = renderHook(() => usePwa());

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.isOffline).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current.isOffline).toBe(false);

    act(() => {
      window.dispatchEvent(fakePrompt);
    });
    expect(result.current.canInstall).toBe(true);

    let outcome: string = '';
    await act(async () => {
      outcome = await result.current.installApp();
    });
    expect(outcome).toBe('installed');
    expect(promptFn).toHaveBeenCalledTimes(1);
    expect(result.current.isStandalone).toBe(true);

    act(() => {
      result.current.dismissUpdate();
    });
    expect(result.current.updateDismissed).toBe(true);
  });
});

describe('useSmartHint handleOpenCurrentReviewOverlay', () => {
  it('uses cached factSheet when available and falls back to evaluateMoveNode', async () => {
    const tree = new GameTree19();
    tree.play(pt(3, 3));
    const nodeId = tree.current.id;
    const fact = {
      moveNum: 1,
      beforeNodeId: tree.root.id,
      mover: 'black' as const,
      phase: 'opening' as const,
      playedCoord: 'D16',
      bestCoord: 'Q16',
      grade: 'mistake' as const,
      gradeLabelZh: '问题手',
      ptLoss: 3.5,
      wrLossPct: 10,
      blackWinrateBefore: 0.5,
      blackWinrateAfter: 0.4,
      scoreLeadBefore: 0,
      scoreLeadAfter: -3.5,
      playedPv: ['D16'],
      bestPv: ['Q16', 'Q14'],
      tacticalTags: [],
      tacticalNotesZh: ['偏缓'],
    };

    const showTacticalOverlay = vi.fn();
    const setActiveFact = vi.fn();
    const evaluateMoveNode = vi.fn().mockResolvedValue(fact);

    const { result } = renderHook(() =>
      useSmartHint({
        engineRef: { current: null },
        treeRef: { current: tree },
        factsMapRef: { current: new Map() },
        gameEpochRef: { current: 1 },
        engineReady: { backend: 'mock', mainModelName: 'm', humanModelName: 'h' },
        activeFact: null,
        canHumanPlayNow: false,
        studyMode: true,
        tacticalOverlay: null,
        setTacticalOverlay: vi.fn(),
        setActiveFact,
        evaluateMoveNode,
        showTacticalOverlay,
        showToast: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.handleOpenCurrentReviewOverlay();
    });
    expect(evaluateMoveNode).toHaveBeenCalledWith(nodeId, { fast: true });
    expect(setActiveFact).toHaveBeenCalledWith(fact);
    expect(showTacticalOverlay).toHaveBeenCalledTimes(1);
  });
});

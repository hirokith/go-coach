// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUserProfile } from '../shared/account';
import type { FeedbackContext } from '../shared/feedback';
import zhCN from '../shared/locales/zh-CN';
import { AccountModal } from '../src/components/AccountModal';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { FeedbackModal } from '../src/components/FeedbackModal';
import { GoBowlBadge } from '../src/components/GoBowlBadge';
import { HomeView } from '../src/components/HomeView';
import { MistakeRetryCard } from '../src/components/MistakeRetryCard';
import { SettingsDialog } from '../src/components/SettingsDialog';
import { VenueHeader } from '../src/components/VenueHeader';
import { GameTableHeader } from '../src/components/game-table/GameTableHeader';
import { DesktopWhisperBar, MobileWhisperFab } from '../src/components/game-table/GameTableWhisperBar';
import { IconButton } from '../src/components/ui/TouchControls';
import { BLACK, Board19 } from '../src/core/board19';
import { createInitialProfile } from '../src/core/rankLadder';
import { GameTree19 } from '../src/core/sgf';
import { useAdminFeedback } from '../src/hooks/useAdminFeedback';
import { resolveFeedbackContext, useFeedback } from '../src/hooks/useFeedback';
import { useWorkbenchNavigation } from '../src/hooks/useWorkbenchNavigation';
import * as feedbackCapture from '../src/platform/feedbackCapture';
import {
  encodeCanvasWithinBudget,
  isVisuallyHiddenElement,
  prepareSvgCloneForRasterization,
  resolveSemanticGradientFallback,
} from '../src/platform/feedbackCapture';

const SAMPLE_CONTEXT: FeedbackContext = {
  view: 'play',
  submode: 'ai_match',
  move: 18,
  locale: 'zh-CN',
  theme: 'night',
  appMode: 'standalone',
  device: 'ipad',
  viewport: 'tablet',
  captureMode: 'auto',
  build: '0.1.0',
};

const NORMAL_USER: AuthUserProfile = {
  id: 'u_normal',
  email: 'player@example.com',
  displayName: '普通棋手',
  effectiveDisplayName: '普通棋手',
  hasCustomAvatar: false,
  avatarUrl: null,
  role: 'user',
  canUseCloudAi: false,
};

const ADMIN_USER: AuthUserProfile = {
  ...NORMAL_USER,
  id: 'u_admin',
  email: 'admin@example.com',
  displayName: '管理员',
  effectiveDisplayName: '管理员',
  role: 'admin',
  canUseCloudAi: true,
  isUnlimitedAi: true,
};

function AdminFeedbackAccountHarness() {
  const adminFeedback = useAdminFeedback(ADMIN_USER.id, true);
  return (
    <AccountModal
      open
      initialTab="feedback"
      user={ADMIN_USER}
      authEnabled
      turnstileSiteKey={null}
      onClose={vi.fn()}
      onSendOtp={vi.fn()}
      onVerifyOtp={vi.fn()}
      onLogout={vi.fn()}
      onUpdateDisplayName={vi.fn()}
      onUploadAvatar={vi.fn()}
      onResetAvatar={vi.fn()}
      adminFeedback={adminFeedback}
    />
  );
}

function makeListItem(id: string, status: 'open' | 'in_progress' | 'resolved', code: string) {
  return {
    id,
    reportCode: code,
    status,
    descriptionPreview: `${status} item`,
    view: 'play' as const,
    submode: 'ai_match' as const,
    moveNum: 12,
    locale: 'zh-CN' as const,
    device: 'ipad' as const,
    appMode: 'standalone' as const,
    buildVersion: '0.1.0',
    captureMode: 'none' as const,
    hasScreenshot: false,
    screenshotBytes: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => 'blob:mock-preview'),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Feedback entry points, privacy redaction, and compact header layout', () => {
  it('renders restrained excluded feedback buttons and redacts account/avatar/nickname/whisper surfaces', () => {
    const onOpenFeedback = vi.fn();
    const profile = createInitialProfile(15);

    const { unmount: unmountHome } = render(
      <HomeView
        profile={profile}
        recentGames={[]}
        mistakes={[]}
        themeMode="night"
        soundEnabled
        accountLoggedIn
        accountLabel="测试admin"
        accountCreditsBadge="∞"
        accountAvatarUrl="/api/me/avatar?v=1"
        onOpenAccount={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleSound={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenFeedback={onOpenFeedback}
        onStartQuickGame={vi.fn()}
        onOpenPlay={vi.fn()}
        onOpenReview={vi.fn()}
        onPracticeMistake={vi.fn()}
        onOpenPhotoImport={vi.fn()}
        onImportSgfClick={vi.fn()}
        onOpenGamesLibrary={vi.fn()}
        onOpenDrillsBook={vi.fn()}
        onOpenStats={vi.fn()}
      />,
    );
    const homeBtn = screen.getByRole('button', { name: '问题反馈' });
    expect(homeBtn.getAttribute('data-feedback-exclude')).toBe('true');
    const homeAccountBtn = screen.getByRole('button', { name: /测试admin/ });
    expect(homeAccountBtn.getAttribute('data-feedback-redact')).toBe('true');
    fireEvent.click(homeBtn);
    expect(onOpenFeedback).toHaveBeenCalledTimes(1);
    unmountHome();

    const { unmount: unmountVenue } = render(
      <VenueHeader
        title="战谱馆"
        activeView="games"
        themeMode="night"
        soundEnabled
        authUserLoggedIn
        playerDisplayName="测试admin"
        playerAvatarUrl="/api/me/avatar?v=1"
        accountCreditsBadge="∞"
        onOpenStandalonePage={vi.fn()}
        onToggleTheme={vi.fn()}
        onToggleSound={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenFeedback={onOpenFeedback}
        onOpenAccount={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /测试admin/ }).getAttribute('data-feedback-redact')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '问题反馈' }));
    expect(onOpenFeedback).toHaveBeenCalledTimes(2);
    unmountVenue();

    const { unmount: unmountBowl } = render(
      <GoBowlBadge
        color={BLACK}
        label="测试admin"
        avatarCharacter="hikaru"
        customAvatarUrl="/api/me/avatar?v=1"
        captures={2}
        active
      />,
    );
    const seatLabel = screen.getByText('测试admin');
    expect(seatLabel.closest('[data-feedback-redact="true"]')).toBeTruthy();
    unmountBowl();

    const { unmount: unmountWhisper } = render(
      <>
        <DesktopWhisperBar
          spiritMood="calm"
          whisper={{ id: 'w1', text: '测试admin，看 Q16', tone: 'normal', coord: null, autoSpotlight: false }}
          showWhisper
          aiThinking={false}
          studyMode={false}
          onHoverChange={vi.fn()}
          onOpenDrawer={vi.fn()}
          onDismiss={vi.fn()}
        />
        <MobileWhisperFab
          spiritMood="calm"
          whisper={{ id: 'w2', text: '测试admin，注意气紧', tone: 'warn', coord: null, autoSpotlight: false }}
          showWhisper
          onHoverChange={vi.fn()}
          onOpenDrawer={vi.fn()}
          onDismiss={vi.fn()}
        />
      </>,
    );
    expect(screen.getByText(/Q16/).closest('[data-feedback-redact="true"]')).toBeTruthy();
    expect(screen.getByText(/注意气紧/).closest('[data-feedback-redact="true"]')).toBeTruthy();
    unmountWhisper();

    const { unmount: unmountHeader } = render(
      <GameTableHeader
        game={{
          gameId: 'g1',
          gameTitle: '对战',
          currentKyu: 15,
          studyMode: false,
          opponentMode: 'ai',
          playGuidanceMode: 'match',
          playerColor: 'black',
          playerNumColor: BLACK,
        }}
        board={{
          currentBoard: new Board19(),
          currentDepth: 10,
          currentMove: 0,
          currentMoveIsPass: false,
          currentMoveColor: BLACK,
          hasChildren: false,
          hasParent: true,
          hasSetup: false,
          totalMainLineMoves: 10,
          isPlayFinished: false,
          isCountingConfirm: false,
          aiThinking: false,
          engineReady: true,
          canHumanPlayNow: true,
        }}
        setupActive={false}
        drill={{
          state: null,
          displayBoard: null,
          displayLastMove: -1,
          unsolvedMistakeCount: 0,
          prevMistake: null,
          nextMistake: null,
        }}
        drillActions={{
          onOpenMistake: vi.fn(),
          onBackToBook: vi.fn(),
          onRetry: vi.fn(),
          onPlaySolution: vi.fn(),
          onReturnFromDrill: vi.fn(),
          onStartDrill: vi.fn(),
          onPracticeActiveTacticalMove: vi.fn(),
        }}
        preferences={{
          themeMode: 'night',
          soundEnabled: true,
          boardPerspective: 'pedestal',
          confirmTap: false,
          showLiberties: false,
        }}
        preferenceActions={{
          onToggleTheme: vi.fn(),
          onToggleSound: vi.fn(),
          onToggleBoardPerspective: vi.fn(),
        }}
        navigation={{
          onBackHome: vi.fn(),
          onSwitchPlay: vi.fn(),
          onContinuePlay: vi.fn(),
          onSwitchReview: vi.fn(),
          onExportSgf: vi.fn(),
          onImportSgfClick: vi.fn(),
          onOpenPhotoImport: vi.fn(),
          onShareLink: vi.fn(),
          onOpenNewGame: vi.fn(),
          onOpenSettings: vi.fn(),
          onOpenFeedback,
        }}
        onChangeKyu={vi.fn()}
        onEnterSetupMode={vi.fn()}
        spiritMood="calm"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '问题反馈' }));
    expect(onOpenFeedback).toHaveBeenCalledTimes(3);
    unmountHeader();

    const { unmount: unmountSettings } = render(
      <SettingsDialog
        open
        passcode=""
        confirmTap={false}
        showLiberties={false}
        themeMode="night"
        boardPerspective="pedestal"
        soundEnabled
        engineSummary="ready"
        onChangeTheme={vi.fn()}
        onChangePerspective={vi.fn()}
        onToggleSound={vi.fn()}
        onClose={vi.fn()}
        onOpenFeedback={onOpenFeedback}
        onChangePasscode={vi.fn()}
        onToggleConfirmTap={vi.fn()}
        onToggleShowLiberties={vi.fn()}
        onUploadModelFile={vi.fn()}
        onClearModelCache={vi.fn()}
      />,
    );
    expect(document.querySelector('[data-feedback-sensitive-surface="true"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '问题反馈' }));
    expect(onOpenFeedback).toHaveBeenCalledTimes(4);
    unmountSettings();

    render(
      <BoardScoringOverlay
        mode="finished"
        playerNumColor={BLACK}
        playerDisplayName="测试admin"
        headlineZh="黑方中盘胜"
        resultCode="B+R"
        onOpenFeedback={onOpenFeedback}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/测试admin/).closest('[data-feedback-redact="true"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '问题反馈' }));
    expect(onOpenFeedback).toHaveBeenCalledTimes(5);
    cleanup();

    const { unmount: unmountRetrySolved } = render(
      <MistakeRetryCard
        drillState={{
          mode: 'book_drill',
          status: 'solved',
          mistakeGameId: 'g1',
          mistakeMoveNum: 12,
          mistakeNodeId: 'n1',
          parentNodeId: 'n0',
          gameTitle: '测试对局',
          mover: 'black',
          playedCoord: 'D4',
          expectedCoord: 'Q16',
          topCoords: ['Q16'],
          bestPv: ['Q16'],
          playedPv: ['D4'],
          gradeLabelZh: '失误',
          ptLoss: 4.5,
          tacticalTags: [],
          triedCoords: ['Q16'],
          wrongAttemptCount: 0,
          hintLevel: 0,
          attempts: [],
          solvedCoord: 'Q16',
          feedback: '测试admin，改得漂亮！',
        }}
        unsolvedMistakeCount={0}
        hasNextDrill={false}
        playerDisplayName="测试admin"
      />,
    );
    expect(screen.getByText('测试admin，改得漂亮！').closest('[data-feedback-redact="true"]')).toBeTruthy();
    unmountRetrySolved();

    render(
      <MistakeRetryCard
        drillState={{
          mode: 'book_drill',
          status: 'trying',
          mistakeGameId: 'g1',
          mistakeMoveNum: 12,
          mistakeNodeId: 'n1',
          parentNodeId: 'n0',
          gameTitle: '测试对局',
          mover: 'black',
          playedCoord: 'D4',
          expectedCoord: 'Q16',
          topCoords: ['Q16'],
          bestPv: ['Q16'],
          playedPv: ['D4'],
          gradeLabelZh: '失误',
          ptLoss: 4.5,
          tacticalTags: [],
          triedCoords: ['E5'],
          wrongAttemptCount: 1,
          hintLevel: 0,
          attempts: [],
          feedback: '测试admin，这一手还偏缓',
        }}
        unsolvedMistakeCount={1}
        hasNextDrill={false}
        playerDisplayName="测试admin"
      />,
    );
    expect(screen.getByText('测试admin，这一手还偏缓').closest('[data-feedback-redact="true"]')).toBeTruthy();
  });

  it('prevents IconButton base inline-flex from overriding responsive hidden sm:inline-flex', () => {
    render(
      <IconButton aria-label="切换棋盘视角" className="hidden sm:inline-flex">
        <span />
      </IconButton>,
    );
    const btn = screen.getByRole('button', { name: '切换棋盘视角' });
    const classes = btn.className.split(/\s+/);
    expect(classes).toContain('hidden');
    expect(classes).toContain('sm:inline-flex');
    expect(classes).not.toContain('inline-flex');
  });

  it('does not claim players can query progress by report code', () => {
    expect(zhCN.feedback.successDesc).not.toContain('查询');
    expect(zhCN.feedback.successDesc).toContain('编号');
  });
});

describe('resolveFeedbackContext accuracy', () => {
  const base = {
    moveDepth: 36,
    scoringMode: null as 'confirming' | 'finished' | null,
    scoringOverlayVisible: false,
    judgmentOpen: false,
    setupActive: false,
    drillMode: null as 'book_drill' | 'live_mistake' | null,
    opponentMode: 'ai' as const,
    playGuidanceMode: 'guided' as const,
    locale: 'zh-CN' as const,
    theme: 'night' as const,
    appMode: 'standalone' as const,
    device: 'ipad' as const,
    viewport: 'tablet' as const,
    build: '0.1.0',
  };

  it('zeroes move count on non-table screens and distinguishes confirming/review/settlement accurately', () => {
    for (const view of ['home', 'games', 'drills', 'stats'] as const) {
      const ctx = resolveFeedbackContext({ ...base, activeView: view });
      expect(ctx.view).toBe(view);
      expect(ctx.move).toBe(0);
      expect(ctx.submode).toBe('none');
    }

    const settingsCtx = resolveFeedbackContext({ ...base, source: 'settings', activeView: 'play' });
    expect(settingsCtx.view).toBe('settings');
    expect(settingsCtx.move).toBe(0);
    expect(settingsCtx.submode).toBe('none');

    const confirmCtx = resolveFeedbackContext({
      ...base,
      activeView: 'play',
      scoringMode: 'confirming',
      scoringOverlayVisible: true,
    });
    expect(confirmCtx.view).toBe('play');
    expect(confirmCtx.submode).toBe('scoring_confirm');
    expect(confirmCtx.move).toBe(36);

    const reviewFinishedCtx = resolveFeedbackContext({
      ...base,
      activeView: 'review',
      scoringMode: 'finished',
      scoringOverlayVisible: false,
    });
    expect(reviewFinishedCtx.view).toBe('review');
    expect(reviewFinishedCtx.submode).toBe('none');

    const settlementCtx = resolveFeedbackContext({
      ...base,
      source: 'settlement',
      activeView: 'play',
      scoringMode: 'finished',
      scoringOverlayVisible: true,
    });
    expect(settlementCtx.view).toBe('settlement');
    expect(settlementCtx.submode).toBe('scoring_finished');
  });
});

describe('FeedbackModal & useFeedback draft/retry/race lifecycle', () => {
  it('blocks blank submission, shows sensitive/failure notices, supports remove, disables during replace, and displays report code', () => {
    const onSubmit = vi.fn();
    const onRemove = vi.fn();
    const { rerender } = render(
      <FeedbackModal
        open
        captureStatus="failed"
        screenshot={null}
        previewUrl={null}
        description="   "
        imageError={null}
        context={SAMPLE_CONTEXT}
        submitting={false}
        submitError={null}
        submittedReport={null}
        onClose={vi.fn()}
        onChangeDescription={vi.fn()}
        onRemoveScreenshot={onRemove}
        onReplaceScreenshot={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(/自动截图未能完成/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '提交反馈' }) as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <FeedbackModal
        open
        captureStatus="skipped_sensitive"
        screenshot={{
          blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
          contentType: 'image/png',
          width: 800,
          height: 600,
          byteLength: 4096,
        }}
        previewUrl="blob:mock-preview"
        description=""
        imageError={null}
        context={SAMPLE_CONTEXT}
        submitting={false}
        replacingImage
        submitError={null}
        submittedReport={null}
        onClose={vi.fn()}
        onChangeDescription={vi.fn()}
        onRemoveScreenshot={onRemove}
        onReplaceScreenshot={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(/已跳过自动截图/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '提交反馈' }) as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <FeedbackModal
        open
        captureStatus="ready"
        screenshot={{
          blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
          contentType: 'image/png',
          width: 800,
          height: 600,
          byteLength: 4096,
        }}
        previewUrl="blob:mock-preview"
        description=""
        imageError={null}
        context={SAMPLE_CONTEXT}
        submitting={false}
        replacingImage={false}
        submitError={null}
        submittedReport={null}
        onClose={vi.fn()}
        onChangeDescription={vi.fn()}
        onRemoveScreenshot={onRemove}
        onReplaceScreenshot={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect((screen.getByRole('button', { name: '提交反馈' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '移除截图' }));
    expect(onRemove).toHaveBeenCalledTimes(1);

    rerender(
      <FeedbackModal
        open
        captureStatus="ready"
        screenshot={null}
        previewUrl={null}
        description="test"
        imageError={null}
        context={SAMPLE_CONTEXT}
        submitting={false}
        submitError={null}
        submittedReport={{ id: 'fb_1', reportCode: 'FB-270102-ABCDEF' }}
        onClose={vi.fn()}
        onChangeDescription={vi.fn()}
        onRemoveScreenshot={onRemove}
        onReplaceScreenshot={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByTestId('feedback-report-code').textContent).toBe('FB-270102-ABCDEF');
  });

  it('preserves draft and reuses clientRequestId across network failure retries', async () => {
    const sentRequestIds: string[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { clientRequestId: string };
        sentRequestIds.push(body.clientRequestId);
        throw new TypeError('network down');
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { clientRequestId: string };
        sentRequestIds.push(body.clientRequestId);
        return Response.json(
          {
            ok: true,
            id: 'fb_retry_1',
            reportCode: 'FB-270102-RETRY1',
            status: 'open',
            createdAt: Date.now(),
          },
          { status: 201 },
        );
      });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useFeedback());
    await act(async () => {
      await result.current.openFeedback({ context: SAMPLE_CONTEXT, sensitive: true });
    });
    act(() => {
      result.current.setDescription('棋盘显示异常');
    });
    await act(async () => {
      const ok = await result.current.submit();
      expect(ok).toBe(false);
    });
    expect(result.current.description).toBe('棋盘显示异常');
    expect(result.current.submitError).toBeTruthy();

    await act(async () => {
      const ok = await result.current.submit();
      expect(ok).toBe(true);
    });
    expect(sentRequestIds.length).toBe(2);
    expect(sentRequestIds[0]).toBe(sentRequestIds[1]);
    expect(result.current.submittedReport?.reportCode).toBe('FB-270102-RETRY1');
  });

  it('guards against stale submit on close/reopen, stale replaceImage, double-click open, and mid-capture sensitive surface', async () => {
    // 1. Mid-capture sensitive surface discards screenshot & double-click is ignored
    const shotDef = deferred<feedbackCapture.CapturedScreenshot>();
    let sensitiveFlag = false;
    vi.spyOn(feedbackCapture, 'captureAppScreenshot').mockImplementation(() => shotDef.promise);

    const { result } = renderHook(() => useFeedback());
    let firstOpen!: Promise<boolean>;
    let dupOpen!: Promise<boolean>;
    await act(async () => {
      firstOpen = result.current.openFeedback({
        context: SAMPLE_CONTEXT,
        sensitive: false,
        isSensitiveNow: () => sensitiveFlag,
      });
      dupOpen = result.current.openFeedback({
        context: SAMPLE_CONTEXT,
        sensitive: false,
        isSensitiveNow: () => sensitiveFlag,
      });
      expect(await dupOpen).toBe(false);
      sensitiveFlag = true;
      shotDef.resolve({
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        contentType: 'image/png',
        width: 400,
        height: 300,
        byteLength: 1024,
      });
      expect(await firstOpen).toBe(true);
    });
    expect(result.current.captureStatus).toBe('skipped_sensitive');
    expect(result.current.screenshot).toBeNull();

    // 2. Replacing image blocks submit while in-flight, and removal discards stale image
    const compressDef = deferred<feedbackCapture.CapturedScreenshot>();
    vi.spyOn(feedbackCapture, 'compressFeedbackImageFile').mockImplementation(
      () => compressDef.promise,
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    act(() => {
      result.current.setDescription('文字说明');
    });
    let replacePromise!: Promise<void>;
    act(() => {
      replacePromise = result.current.replaceScreenshot(
        new File([new Uint8Array([1])], 'new.png', { type: 'image/png' }),
      );
    });
    expect(result.current.replacingImage).toBe(true);
    await act(async () => {
      const blocked = await result.current.submit();
      expect(blocked).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      // Remove before compression finishes -> stale image must be discarded
      result.current.removeScreenshot();
      compressDef.resolve({
        blob: new Blob([new Uint8Array([9, 9])], { type: 'image/png' }),
        contentType: 'image/png',
        width: 200,
        height: 200,
        byteLength: 512,
      });
      await replacePromise;
    });
    expect(result.current.screenshot).toBeNull();
    expect(result.current.replacingImage).toBe(false);

    // 3. Closing & reopening while submit is in-flight prevents stale success leaking into new draft
    const submitDef = deferred<Response>();
    fetchMock.mockImplementationOnce(() => submitDef.promise);
    let submitPromise!: Promise<boolean>;
    await act(async () => {
      submitPromise = result.current.submit();
      result.current.closeFeedback();
      await result.current.openFeedback({ context: SAMPLE_CONTEXT, sensitive: true });
      submitDef.resolve(
        Response.json(
          { ok: true, id: 'old_id', reportCode: 'FB-OLD-000001', status: 'open', createdAt: 1 },
          { status: 201 },
        ),
      );
      expect(await submitPromise).toBe(false);
    });
    expect(result.current.submittedReport).toBeNull();

    // 4. View/dialog switching during capture discards screenshot and returns false (no focus hijack)
    const switchShotDef = deferred<feedbackCapture.CapturedScreenshot>();
    let validNow = true;
    vi.spyOn(feedbackCapture, 'captureAppScreenshot').mockImplementationOnce(
      () => switchShotDef.promise,
    );
    let switchOpenPromise!: Promise<boolean>;
    await act(async () => {
      switchOpenPromise = result.current.openFeedback({
        context: SAMPLE_CONTEXT,
        sensitive: false,
        isContextStillValid: () => validNow,
      });
      validNow = false;
      switchShotDef.resolve({
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
        contentType: 'image/png',
        width: 400,
        height: 300,
        byteLength: 1024,
      });
      expect(await switchOpenPromise).toBe(false);
    });
    expect(result.current.screenshot).toBeNull();
  });
});

describe('Keyboard shortcut isolation while FeedbackModal is open', () => {
  it('does not undo or step moves on ArrowLeft/ArrowRight when settingsOpen (feedback modal) is true', () => {
    const tree = new GameTree19();
    tree.play(10);
    tree.play(11);
    const depthBefore = tree.current.depth;
    const bumpTree = vi.fn();

    renderHook(() =>
      useWorkbenchNavigation({
        treeRef: { current: tree },
        gameId: 'g_kbd',
        activeView: 'review',
        isWorkbenchView: true,
        boardVersion: 0,
        playerColor: 'black',
        opponentMode: 'ai',
        setOpponentMode: vi.fn(),
        setupDraft: null,
        setSetupDraft: vi.fn(),
        currentKyu: 15,
        recentGames: [],
        mistakesRef: { current: [] },
        factsMapRef: { current: new Map() },
        settledGamesRef: { current: new Set() },
        lastSavedSgfRef: { current: new Map() },
        pendingInitialSyncGameRef: { current: null },
        pendingRouteJumpRef: { current: null },
        photoModalOpen: false,
        newGameOpen: false,
        settingsOpen: true,
        drillState: null,
        setDrillState: vi.fn(),
        presentationState: null,
        activePresentationFrameCount: 0,
        setPresentationState: vi.fn(),
        selectPresentationStep: vi.fn(),
        scoringState: null,
        setScoringState: vi.fn(),
        judgmentOpen: false,
        setJudgmentOpen: vi.fn(),
        resetJudgmentForGameSwitch: vi.fn(),
        abortAiInFlight: vi.fn(),
        clearBoardOverlays: vi.fn(),
        bumpTree,
        getCurrentGameTitle: () => 't',
        handleStartNewGame: vi.fn(),
        setActiveView: vi.fn(),
        setGameId: vi.fn(),
        setPlayerColor: vi.fn(),
        setActiveFact: vi.fn(),
        setKeyMoments: vi.fn(),
        setWinrateCurve: vi.fn(),
        setBoardDemo: vi.fn(),
        setSelectedPoints: vi.fn(),
        setAnnotateMode: vi.fn(),
        setMobileNavOpen: vi.fn(),
        setReviewTask: vi.fn(),
        setRecentGames: vi.fn(),
      }),
    );

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(tree.current.depth).toBe(depthBefore);
    expect(bumpTree).not.toHaveBeenCalled();
  });
});

describe('AccountModal admin feedback tab RBAC, XSS safety & out-of-order race protection', () => {
  it('hides the feedback management tab from normal users', () => {
    render(
      <AccountModal
        open
        initialTab="feedback"
        user={NORMAL_USER}
        authEnabled
        turnstileSiteKey={null}
        onClose={vi.fn()}
        onSendOtp={vi.fn()}
        onVerifyOtp={vi.fn()}
        onLogout={vi.fn()}
        onUpdateDisplayName={vi.fn()}
        onUploadAvatar={vi.fn()}
        onResetAvatar={vi.fn()}
      />,
    );
    expect(screen.queryByRole('tab', { name: '问题反馈' })).toBeNull();
    expect(screen.queryByTestId('admin-feedback-list')).toBeNull();
  });

  it('lets admins browse list, view detail with screenshot, render HTML literally as text, and update status', async () => {
    const xssText = '<img src=x onerror=alert(1)> 测试换行\n第二行';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/admin/feedback/fb_1/screenshot')) {
        return new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.includes('/api/admin/feedback/fb_1') && init?.method === 'PATCH') {
        return Response.json({
          ok: true,
          id: 'fb_1',
          status: 'resolved',
          updatedAt: Date.now(),
        });
      }
      if (url.includes('/api/admin/feedback/fb_1')) {
        return Response.json({
          ok: true,
          report: {
            id: 'fb_1',
            reportCode: 'FB-270102-ADMIN1',
            status: 'open',
            description: xssText,
            context: SAMPLE_CONTEXT,
            hasScreenshot: true,
            screenshotMime: 'image/png',
            screenshotBytes: 2048,
            screenshotWidth: 800,
            screenshotHeight: 600,
            screenshotCleaned: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        });
      }
      if (url.includes('/api/admin/feedback')) {
        return Response.json({
          ok: true,
          items: [
            {
              id: 'fb_1',
              reportCode: 'FB-270102-ADMIN1',
              status: 'open',
              descriptionPreview: xssText,
              view: 'play',
              submode: 'ai_match',
              moveNum: 18,
              locale: 'zh-CN',
              device: 'ipad',
              appMode: 'standalone',
              buildVersion: '0.1.0',
              captureMode: 'auto',
              hasScreenshot: true,
              screenshotBytes: 2048,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ],
          hasMore: false,
          nextCursor: null,
          counts: { all: 1, open: 1, in_progress: 0, resolved: 0 },
        });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminFeedbackAccountHarness />);
    expect(screen.getByRole('tab', { name: '问题反馈' })).toBeTruthy();

    await waitFor(() => expect(screen.getByText('FB-270102-ADMIN1')).toBeTruthy());
    fireEvent.click(screen.getByText('FB-270102-ADMIN1'));

    await waitFor(() => expect(screen.getByTestId('admin-feedback-description')).toBeTruthy());
    const descEl = screen.getByTestId('admin-feedback-description');
    expect(descEl.textContent).toBe(xssText);
    expect(descEl.querySelector('img')).toBeNull();
    expect(descEl.querySelector('script')).toBeNull();

    await waitFor(() => expect(screen.getByAltText('附带截图')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '已解决' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/feedback/fb_1'),
        expect.objectContaining({ method: 'PATCH' }),
      ),
    );
  });

  it('ignores stale out-of-order filter responses and invalidates in-flight requests on logout', async () => {
    const openDef = deferred<Response>();
    const resolvedDef = deferred<Response>();
    const detailDef = deferred<Response>();
    const listAfterLogoutDef = deferred<Response>();

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/admin/feedback/fb_stale')) return detailDef.promise;
      if (url.includes('status=open')) return openDef.promise;
      if (url.includes('status=resolved')) return resolvedDef.promise;
      return listAfterLogoutDef.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, rerender } = renderHook(
      ({ userId, isAdmin }: { userId: string | null; isAdmin: boolean }) =>
        useAdminFeedback(userId, isAdmin),
      { initialProps: { userId: 'u_admin' as string | null, isAdmin: true } },
    );

    let openReq!: Promise<void>;
    let resolvedReq!: Promise<void>;
    await act(async () => {
      openReq = result.current.loadList({ status: 'open', reset: true });
      resolvedReq = result.current.loadList({ status: 'resolved', reset: true });

      // Resolved responds FIRST with 3 items
      resolvedDef.resolve(
        Response.json({
          ok: true,
          items: [
            makeListItem('res_1', 'resolved', 'FB-RES-1'),
            makeListItem('res_2', 'resolved', 'FB-RES-2'),
            makeListItem('res_3', 'resolved', 'FB-RES-3'),
          ],
          hasMore: false,
          nextCursor: null,
          counts: { all: 9, open: 6, in_progress: 0, resolved: 3 },
        }),
      );
      await resolvedReq;
    });

    expect(result.current.statusFilter).toBe('resolved');
    expect(result.current.items.map((i) => i.reportCode)).toEqual([
      'FB-RES-1',
      'FB-RES-2',
      'FB-RES-3',
    ]);
    expect(result.current.listLoading).toBe(false);

    // Delayed open response arrives AFTER resolved -> must NOT overwrite items, counts, or loading
    await act(async () => {
      openDef.resolve(
        Response.json({
          ok: true,
          items: [makeListItem('open_1', 'open', 'FB-OPEN-1')],
          hasMore: true,
          nextCursor: 'stale_cursor',
          counts: { all: 6, open: 6, in_progress: 0, resolved: 0 },
        }),
      );
      await openReq;
    });
    expect(result.current.items.map((i) => i.reportCode)).toEqual([
      'FB-RES-1',
      'FB-RES-2',
      'FB-RES-3',
    ]);
    expect(result.current.counts.resolved).toBe(3);
    expect(result.current.hasMore).toBe(false);

    // Account logout invalidates in-flight detail & list requests
    let pendingList!: Promise<void>;
    let pendingDetail!: Promise<void>;
    await act(async () => {
      pendingList = result.current.loadList({ status: 'all', reset: true });
      pendingDetail = result.current.openDetail('fb_stale');
      rerender({ userId: null, isAdmin: false });
      listAfterLogoutDef.resolve(
        Response.json({
          ok: true,
          items: [makeListItem('leak_1', 'open', 'FB-LEAK-1')],
          hasMore: false,
          nextCursor: null,
          counts: { all: 1, open: 1, in_progress: 0, resolved: 0 },
        }),
      );
      detailDef.resolve(
        Response.json({
          ok: true,
          report: {
            id: 'fb_stale',
            reportCode: 'FB-STALE-1',
            status: 'open',
            description: 'should never appear',
            context: SAMPLE_CONTEXT,
            hasScreenshot: false,
            screenshotMime: null,
            screenshotBytes: 0,
            screenshotWidth: 0,
            screenshotHeight: 0,
            screenshotCleaned: false,
            createdAt: 1,
            updatedAt: 1,
          },
        }),
      );
      await Promise.all([pendingList, pendingDetail]);
    });
    expect(result.current.items).toEqual([]);
    expect(result.current.detail).toBeNull();
    expect(result.current.selectedId).toBeNull();
  });

  it('keeps counts accurate under StrictMode on consecutive open -> in_progress -> resolved -> open transitions', async () => {
    const patchDef1 = deferred<Response>();
    const patchDef2 = deferred<Response>();
    const patchDef3 = deferred<Response>();
    let patchCount = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        patchCount += 1;
        return patchCount === 1 ? patchDef1.promise : patchCount === 2 ? patchDef2.promise : patchDef3.promise;
      }
      if (url.includes('/api/admin/feedback/fb_1')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            report: {
              id: 'fb_1',
              reportCode: 'FB-1',
              status: 'open',
              description: 'issue 1',
              context: SAMPLE_CONTEXT,
              hasScreenshot: false,
              screenshotMime: null,
              screenshotBytes: 0,
              screenshotWidth: 0,
              screenshotHeight: 0,
              screenshotCleaned: false,
              createdAt: 2000,
              updatedAt: 2000,
            },
          }),
        );
      }
      return Promise.resolve(
        Response.json({
          ok: true,
          items: [
            { ...makeListItem('fb_1', 'open', 'FB-1'), createdAt: 2000 },
            { ...makeListItem('fb_2', 'open', 'FB-2'), createdAt: 1000 },
          ],
          hasMore: false,
          nextCursor: null,
          counts: { all: 2, open: 2, in_progress: 0, resolved: 0 },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    );
    const { result } = renderHook(() => useAdminFeedback('admin_1', true), { wrapper });

    await act(async () => {
      await result.current.loadList({ status: 'open', reset: true });
      await result.current.openDetail('fb_1');
    });
    expect(result.current.counts).toEqual({ all: 2, open: 2, in_progress: 0, resolved: 0 });

    // open -> in_progress (removes fb_1 from 'open' filtered list)
    let p1!: Promise<void>;
    await act(async () => {
      p1 = result.current.updateStatus('fb_1', 'in_progress');
      patchDef1.resolve(Response.json({ ok: true, id: 'fb_1', status: 'in_progress', updatedAt: 3000 }));
      await p1;
    });
    expect(result.current.counts).toEqual({ all: 2, open: 1, in_progress: 1, resolved: 0 });
    expect(result.current.items.map((i) => i.id)).toEqual(['fb_2']);

    // in_progress -> resolved (fb_1 is no longer in items, must still decrement in_progress -> 0!)
    let p2!: Promise<void>;
    await act(async () => {
      p2 = result.current.updateStatus('fb_1', 'resolved');
      patchDef2.resolve(Response.json({ ok: true, id: 'fb_1', status: 'resolved', updatedAt: 4000 }));
      await p2;
    });
    expect(result.current.counts).toEqual({ all: 2, open: 1, in_progress: 0, resolved: 1 });
    expect(result.current.items.map((i) => i.id)).toEqual(['fb_2']);

    // resolved -> open (restores fb_1 back into 'open' filtered list in reverse-chronological order)
    let p3!: Promise<void>;
    await act(async () => {
      p3 = result.current.updateStatus('fb_1', 'open');
      patchDef3.resolve(Response.json({ ok: true, id: 'fb_1', status: 'open', updatedAt: 5000 }));
      await p3;
    });
    expect(result.current.counts).toEqual({ all: 2, open: 2, in_progress: 0, resolved: 0 });
    expect(result.current.items.map((i) => i.id)).toEqual(['fb_1', 'fb_2']);
  });

  it('clears state when switching between two admin identities, ignores stale PATCH after close, and exits screenshot loading on network error', async () => {
    const patchDef = deferred<Response>();
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PATCH') return patchDef.promise;
      if (url.includes('/api/admin/feedback/fb_img/screenshot')) {
        return Promise.reject(new TypeError('screenshot network failed'));
      }
      if (url.includes('/api/admin/feedback/fb_img')) {
        return Promise.resolve(
          Response.json({
            ok: true,
            report: {
              id: 'fb_img',
              reportCode: 'FB-IMG',
              status: 'open',
              description: 'has image',
              context: SAMPLE_CONTEXT,
              hasScreenshot: true,
              screenshotMime: 'image/png',
              screenshotBytes: 1024,
              screenshotWidth: 400,
              screenshotHeight: 300,
              screenshotCleaned: false,
              createdAt: 1000,
              updatedAt: 1000,
            },
          }),
        );
      }
      return Promise.resolve(
        Response.json({
          ok: true,
          items: [makeListItem('fb_img', 'open', 'FB-IMG')],
          hasMore: false,
          nextCursor: null,
          counts: { all: 1, open: 1, in_progress: 0, resolved: 0 },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, rerender } = renderHook(
      ({ userId, isAdmin }: { userId: string | null; isAdmin: boolean }) =>
        useAdminFeedback(userId, isAdmin),
      { initialProps: { userId: 'admin_a' as string | null, isAdmin: true } },
    );

    await act(async () => {
      await result.current.loadList({ status: 'open', reset: true });
      await result.current.openDetail('fb_img');
    });
    // Network error on screenshot exits loading cleanly and preserves report detail
    expect(result.current.screenshotState).toBe('error');
    expect(result.current.detail?.reportCode).toBe('FB-IMG');

    // Start PATCH, then leave detail and refresh list -> stale PATCH must not overwrite list/detail
    let patchPromise!: Promise<void>;
    await act(async () => {
      patchPromise = result.current.updateStatus('fb_img', 'resolved');
      result.current.closeDetail();
      await result.current.loadList({ status: 'all', reset: true });
      patchDef.resolve(Response.json({ ok: true, id: 'fb_img', status: 'resolved', updatedAt: 9999 }));
      await patchPromise;
    });
    expect(result.current.detail).toBeNull();
    expect(result.current.items[0]?.status).toBe('open');

    // Switching from admin_a to admin_b clears all previous admin data immediately
    rerender({ userId: 'admin_b', isAdmin: true });
    expect(result.current.items).toEqual([]);
    expect(result.current.counts).toEqual({ all: 0, open: 0, in_progress: 0, resolved: 0 });
    expect(result.current.statusFilter).toBe('all');
    expect(result.current.selectedId).toBeNull();
  });
});

describe('feedbackCapture WebKit SVG, hidden-text, gradient, and JPEG fallback helpers', () => {
  it('normalizes SVG with xmlns/dimensions, resolves CSS vars, and removes transient animation ripples', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'color: rgb(255, 200, 120); --go-font-display: Georgia;');
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('font-family', 'var(--go-font-display)');
    text.setAttribute('fill', 'currentColor');
    text.textContent = '12';
    const ripple = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    ripple.setAttribute('class', 'go-impact-ripple');
    svg.appendChild(text);
    svg.appendChild(ripple);
    document.body.appendChild(svg);

    try {
      const xml = prepareSvgCloneForRasterization(svg, 400, 400);
      expect(xml).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(xml).toContain('width="400"');
      expect(xml).toContain('height="400"');
      expect(xml).toContain('Georgia');
      expect(xml).not.toContain('var(--go-font-display)');
      expect(xml).not.toContain('go-impact-ripple');
    } finally {
      svg.remove();
    }
  });

  it('skips .sr-only and visually-hidden elements and only paints semantic UI control gradients', () => {
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    expect(
      isVisuallyHiddenElement(sr, { clipPath: 'none', clip: 'auto', overflow: 'visible' } as CSSStyleDeclaration, { width: 10, height: 10 }),
    ).toBe(true);

    const clipped = document.createElement('span');
    expect(
      isVisuallyHiddenElement(clipped, { clipPath: 'none', clip: 'rect(0px, 0px, 0px, 0px)', overflow: 'hidden' } as CSSStyleDeclaration, { width: 1, height: 1 }),
    ).toBe(true);

    const primaryBtn = document.createElement('button');
    primaryBtn.className = 'go-btn-primary';
    expect(resolveSemanticGradientFallback(primaryBtn, true)).toEqual([
      '#ffca73',
      '#ff9933',
      '#e07615',
    ]);
    expect(resolveSemanticGradientFallback(primaryBtn, false)).toEqual([
      '#3c332b',
      '#241e19',
      '#16120f',
    ]);

    const vignette = document.createElement('div');
    vignette.className = 'go-vr-vignette';
    expect(resolveSemanticGradientFallback(vignette, true)).toBeNull();

    const genericDecor = document.createElement('div');
    genericDecor.style.backgroundImage = 'radial-gradient(circle, rgba(0,0,0,0.8), transparent)';
    expect(resolveSemanticGradientFallback(genericDecor, true)).toBeNull();
  });

  it('falls back from WebKit silent PNG return to JPEG within byte budget', async () => {
    const fakeCanvas = {
      width: 640,
      height: 480,
      toBlob: vi.fn((cb: BlobCallback, type?: string) => {
        if (type === 'image/webp') {
          cb(new Blob([new Uint8Array(600000)], { type: 'image/png' }));
          return;
        }
        cb(new Blob([new Uint8Array(40000)], { type: 'image/jpeg' }));
      }),
    } as unknown as HTMLCanvasElement;

    const encoded = await encodeCanvasWithinBudget(fakeCanvas, 360 * 1024);
    expect(encoded.contentType).toBe('image/jpeg');
    expect(encoded.byteLength).toBe(40000);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, Board19, WHITE } from '../src/core/board19';
import {
  getSeatCharacterMeta,
  getSgfPlayerNames,
} from '../src/core/characters';
import { buildDrillStateFromMistake } from '../src/core/drillSession';
import { buildDirectionHint19 } from '../src/core/progressiveHint19';
import { buildTacticalOverlayFromFact19 } from '../src/core/tacticalOverlay19';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { BoardTacticalCard } from '../src/components/BoardTacticalCard';
import { CoachPanel } from '../src/components/CoachPanel';
import { GameTableView } from '../src/components/GameTableView';
import { HomeView } from '../src/components/HomeView';
import { MistakeRetryCard } from '../src/components/MistakeRetryCard';
import { GoBowlBadge } from '../src/components/GoBowlBadge';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function isValidWebp(filePath: string): boolean {
  const buf = fs.readFileSync(filePath);
  return (
    buf.byteLength > 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

function createFactFixture(): MoveFactSheet {
  return {
    moveNum: 3,
    beforeNodeId: 'n_2',
    mover: 'black',
    playerRankLabel: '10级',
    coachTier: 'improving',
    phase: 'opening',
    playedCoord: 'D4',
    bestCoord: 'Q16',
    grade: 'mistake',
    gradeLabelZh: '失误',
    ptLoss: 5.4,
    wrLossPct: 12.2,
    blackWinrateAfter: 0.42,
    blackScoreLeadAfter: -5.4,
    playedPv: ['D4', 'Q16', 'R14'],
    bestPv: ['Q16', 'R14', 'P17'],
    tacticalTags: [],
    tacticalNotesZh: ['右上角是大场要点'],
  };
}

const noop = () => {};

describe('《棋魂》近藤光与藤原佐为角色主题', () => {
  it('3 张 WebP 角色资产存在、文件头合法且总体积小于 260KB', () => {
    const charDir = path.join(ROOT_DIR, 'src/assets/characters');
    const files = ['hikaru-avatar.webp', 'sai-avatar.webp', 'sai-spirit.webp'];
    let totalBytes = 0;

    for (const name of files) {
      const full = path.join(charDir, name);
      expect(fs.existsSync(full), `${name} 不存在`).toBe(true);
      expect(isValidWebp(full), `${name} 不是合法 WEBP`).toBe(true);
      totalBytes += fs.statSync(full).size;
    }

    expect(totalBytes).toBeLessThan(260 * 1024);

    // 校验全高大背景立绘为高分辨率原图（解析 WebP VP8/VP8L/VP8X 尺寸头至少满足宽 >= 700, 高 >= 900）
    const spiritBuf = fs.readFileSync(path.join(charDir, 'sai-spirit.webp'));
    const chunk = spiritBuf.subarray(12, 16).toString('ascii');
    let width = 0;
    let height = 0;
    if (chunk === 'VP8X') {
      width = 1 + spiritBuf.readUIntLE(24, 3);
      height = 1 + spiritBuf.readUIntLE(27, 3);
    } else if (chunk === 'VP8 ') {
      width = spiritBuf.readUInt16LE(26) & 0x3fff;
      height = spiritBuf.readUInt16LE(28) & 0x3fff;
    } else if (chunk === 'VP8L') {
      const bits = spiritBuf.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
    expect(width).toBeGreaterThanOrEqual(700);
    expect(height).toBeGreaterThanOrEqual(900);
  });

  it('getSeatCharacterMeta 与 getSgfPlayerNames 正确区分人机指导棋与双人博弈', () => {
    // 人机执黑
    const blackHuman = getSeatCharacterMeta({
      color: BLACK,
      opponentMode: 'ai',
      playerColor: 'black',
      currentKyu: 10,
    });
    const whiteSai = getSeatCharacterMeta({
      color: WHITE,
      opponentMode: 'ai',
      playerColor: 'black',
      currentKyu: 10,
    });
    expect(blackHuman).toEqual({
      character: 'hikaru',
      label: '近藤光',
      compactLabel: '近藤光',
      subtitle: '执黑',
    });
    expect(whiteSai).toEqual({
      character: 'sai',
      label: '藤原佐为',
      compactLabel: '佐为',
      subtitle: '10级',
    });

    // 人机执白
    expect(
      getSeatCharacterMeta({
        color: BLACK,
        opponentMode: 'ai',
        playerColor: 'white',
        currentKyu: 0,
      }),
    ).toMatchObject({ character: 'sai', label: '藤原佐为', subtitle: '1段' });
    expect(
      getSeatCharacterMeta({
        color: WHITE,
        opponentMode: 'ai',
        playerColor: 'white',
        currentKyu: 0,
      }),
    ).toMatchObject({ character: 'hikaru', label: '近藤光', subtitle: '执白' });

    // 双人博弈
    expect(
      getSeatCharacterMeta({
        color: BLACK,
        opponentMode: 'human',
        playerColor: 'black',
        currentKyu: 10,
      }),
    ).toEqual({ label: '黑方', compactLabel: '黑方' });

    // SGF 导出名称
    expect(
      getSgfPlayerNames({ opponentMode: 'ai', playerColor: 'black', currentKyu: 5 }),
    ).toEqual({
      blackName: '近藤光',
      whiteName: '藤原佐为 (5级)',
    });
    expect(
      getSgfPlayerNames({ opponentMode: 'human', playerColor: 'black', currentKyu: 5 }),
    ).toEqual({
      blackName: '黑方',
      whiteName: '白方',
    });
  });

  it('HomeView 与 GoBowlBadge 展示近藤光/藤原佐为角色头像（双人模式保留木盒）', () => {
    const homeHtml = renderToStaticMarkup(
      React.createElement(HomeView, {
        profile: {
          currentKyu: 12,
          wins: 3,
          losses: 1,
          streak: 2,
          bestKyu: 10,
          mistakeTagCounts: {},
        },
        recentGames: [],
        mistakes: [],
        themeMode: 'night',
        soundEnabled: true,
        onToggleTheme: noop,
        onToggleSound: noop,
        onOpenSettings: noop,
        onStartQuickGame: noop,
        onOpenPlay: noop,
        onOpenReview: noop,
        onPracticeMistake: noop,
        onOpenPhotoImport: noop,
        onImportSgfClick: noop,
        onOpenGamesLibrary: noop,
        onOpenDrillsBook: noop,
        onOpenStats: noop,
      }),
    );
    expect(homeHtml).toContain('viewBox="0 0 64 64"');
    expect(homeHtml).not.toContain('go-orb-core');
    expect(homeHtml).toContain('弈境');
    expect(homeHtml).not.toContain('棋魂');
    expect(homeHtml).not.toContain('近藤光');
    expect(homeHtml).not.toContain('弈灵');
    expect(homeHtml).not.toContain('data-character-avatar=');

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    expect(indexHtml).toContain('<title>弈境</title>');
    expect(indexHtml).toContain('content="弈境"');
    expect(indexHtml).not.toContain('弈灵');

    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'public/manifest.json'), 'utf8'),
    ) as { name?: string; short_name?: string };
    expect(manifest.name).toBe('弈境');
    expect(manifest.short_name).toBe('弈境');

    const hikaruSeatHtml = renderToStaticMarkup(
      React.createElement(GoBowlBadge, {
        color: BLACK,
        label: '近藤光',
        captures: 0,
        active: false,
        avatarCharacter: 'hikaru',
      }),
    );
    expect(hikaruSeatHtml).toContain('data-character-avatar="hikaru"');

    const aiSeatHtml = renderToStaticMarkup(
      React.createElement(GoBowlBadge, {
        color: WHITE,
        label: '藤原佐为',
        subtitle: '10级',
        captures: 0,
        active: true,
        avatarCharacter: 'sai',
        avatarMood: 'calm',
      }),
    );
    expect(aiSeatHtml).toContain('data-character-avatar="sai"');

    const humanSeatHtml = renderToStaticMarkup(
      React.createElement(GoBowlBadge, {
        color: BLACK,
        label: '黑方',
        captures: 0,
        active: false,
      }),
    );
    expect(humanSeatHtml).not.toContain('data-character-avatar');
  });

  it('佐为身形只在 3/7 方向提示、改对好手、战术卡片与对话空态优雅现身', () => {
    const baseDrill = buildDrillStateFromMistake(
      {
        id: 'g_1:3',
        gameId: 'g_1',
        gameTitle: '指导棋',
        moveNum: 3,
        mover: 'black',
        playerRankLabel: '10级',
        grade: 'mistake',
        gradeLabelZh: '失误',
        playedCoord: 'D4',
        bestCoord: 'Q16',
        bestPv: ['Q16', 'D16', 'Q4'],
        playedPv: ['R14'],
        ptLoss: 5.4,
        tacticalTags: ['direction'],
        noteZh: '右上角更大',
        createdAt: 1,
        updatedAt: 1,
        solvedCount: 0,
      },
      'n_2',
    );

    const trying0Html = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: { ...baseDrill, wrongAttemptCount: 0 },
        unsolvedMistakeCount: 1,
        hasNextDrill: false,
      }),
    );
    expect(trying0Html).not.toContain('data-sai-spirit');
    expect(trying0Html).toContain('小光');

    const hint3Html = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: {
          ...baseDrill,
          wrongAttemptCount: 3,
          hintLevel: 1,
          directionHint: buildDirectionHint19({
            beforeBoard: new Board19(),
            expectedCoord: 'Q16',
            playedCoord: 'D4',
          }),
        },
        unsolvedMistakeCount: 1,
        hasNextDrill: false,
      }),
    );
    expect(hint3Html).toContain('data-sai-spirit="mobile_banner"');
    expect(hint3Html).toContain('佐为指点');
    expect(hint3Html).not.toContain('Q16');

    const solvedHtml = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: {
          ...baseDrill,
          status: 'solved',
          solvedCoord: 'Q16',
          solvedQuality: 'best',
        },
        unsolvedMistakeCount: 0,
        hasNextDrill: false,
      }),
    );
    expect(solvedHtml).toContain('data-sai-spirit="mobile_banner"');
    expect(solvedHtml).toContain('data-tone="praise"');

    const overlayModel = buildTacticalOverlayFromFact19({
      id: 'overlay_m3',
      baseBoard: new Board19(),
      fact: createFactFixture(),
      source: 'mistake_alert',
    });
    expect(overlayModel).not.toBeNull();
    const tacticalHtml = renderToStaticMarkup(
      React.createElement(BoardTacticalCard, {
        model: overlayModel!,
        activeOptionId: overlayModel!.options[0]!.id,
        highlightedStep: null,
        onSelectOption: noop,
        onHighlightStep: noop,
        onAskCoachDetail: noop,
        onClose: noop,
      }),
    );
    expect(tacticalHtml).toContain('data-sai-spirit="mobile_banner"');
    expect(tacticalHtml).toContain('请佐为细讲');

    // 验证桌面端 GameTableView 右栏全高佐为漫画大背景按状态触发（0/7 不显示，3/7 与支招显示）
    const renderTable = (extra: Record<string, unknown>) =>
      renderToStaticMarkup(
        React.createElement(GameTableView, {
          activeView: 'play',
          gameId: 'g_1',
          gameTitle: '指导棋',
          currentKyu: 15,
          onChangeKyu: noop,
          studyMode: false,
          opponentMode: 'ai',
          setupDraft: null,
          setupPreviewBoard: null,
          setupStoneCounts: { black: 0, white: 0 },
          onEnterSetupMode: noop,
          onChangeSetupTool: noop,
          onChangeSetupToPlay: noop,
          onClearSetupStones: noop,
          onCancelSetupMode: noop,
          onCommitSetupMode: noop,
          playerColor: 'black',
          playerNumColor: BLACK,
          currentBoard: new Board19(),
          currentDepth: 2,
          currentMove: -1,
          currentMoveIsPass: false,
          currentMoveColor: 0,
          hasChildren: false,
          hasParent: true,
          hasSetup: false,
          totalMainLineMoves: 2,
          isPlayFinished: false,
          isCountingConfirm: false,
          aiThinking: false,
          engineReady: true,
          canHumanPlayNow: true,
          confirmTap: false,
          showLiberties: false,
          hintCoord: null,
          hintLoading: false,
          spotlightCoord: null,
          boardDemo: null,
          demoBaseBoard: null,
          annotateMode: false,
          selectedPoints: [],
          liveSelectionContext: null,
          tacticalOverlay: null,
          onSelectTacticalOption: noop,
          onHighlightTacticalStep: noop,
          onCommitTacticalMove: noop,
          onUndoAndPlayBest: noop,
          onCloseTacticalOverlay: noop,
          onOpenCurrentReviewOverlay: noop,
          presentationState: null,
          activePresentationBranch: null,
          activeSlideMoveNum: null,
          onSelectStep: noop,
          onToggleBranch: noop,
          scoringState: null,
          judgmentOpen: false,
          judgmentData: null,
          judgmentLoading: false,
          onToggleJudgment: noop,
          onDismissJudgment: noop,
          onEnterCountingFromJudgment: noop,
          onToggleDeadStoneChain: noop,
          onConfirmManualScore: noop,
          onCancelConfirmScore: noop,
          onCloseScoringOverlay: noop,
          onToggleScoringOverlay: noop,
          onRequestManualCounting: noop,
          onRequestResign: noop,
          drillState: null,
          drillDisplayBoard: null,
          drillDisplayLastMove: -1,
          unsolvedMistakeCount: 1,
          prevDrillMistake: null,
          nextDrillMistake: null,
          onOpenDrillMistake: noop,
          onBackToDrillsBook: noop,
          onDrillHint: noop,
          onDrillReveal: noop,
          onDrillRetry: noop,
          onDrillPlaySolution: noop,
          onReturnFromDrill: noop,
          onStartDrill: noop,
          onPracticeActiveTacticalMove: noop,
          onBackHome: noop,
          onSwitchPlay: noop,
          onContinuePlay: noop,
          onSwitchReview: noop,
          onExportSgf: noop,
          onImportSgfClick: noop,
          onOpenPhotoImport: noop,
          onShareLink: noop,
          onOpenNewGame: noop,
          onOpenSettings: noop,
          onPlayPoint: noop,
          onChangeSelectedPoints: noop,
          onExitAnnotateMode: noop,
          onExitDemoPreview: noop,
          onJumpMoveNumber: noop,
          onStepBy: noop,
          onUndo: noop,
          onHint: noop,
          onPass: noop,
          coachDrawerOpen: false,
          onSetCoachDrawerOpen: noop,
          connected: false,
          llmConfigured: false,
          messages: [],
          activeFact: null,
          keyMoments: [],
          winrateCurve: [],
          analyzingMove: false,
          reviewTask: null,
          runningToolLabel: null,
          speechSupported: false,
          autoSpeak: false,
          speakingId: null,
          onDismissReviewError: noop,
          onToggleAnnotateMode: noop,
          onClearSelection: noop,
          onToggleAutoSpeak: noop,
          onSpeakMessage: noop,
          onStopSpeaking: noop,
          onOpenLatestFactPresentation: noop,
          onOpenMomentSlide: noop,
          onOpenMovePresentation: noop,
          onOpenMessagePresentation: noop,
          onAskMoveWhy: noop,
          onRequestGameSummary: noop,
          onJumpToNode: noop,
          onCoachJumpToMoveNumber: noop,
          onSpotlightCoord: noop,
          onSendQuestion: noop,
          themeMode: 'night',
          soundEnabled: true,
          boardPerspective: 'pedestal',
          onToggleTheme: noop,
          onToggleSound: noop,
          onToggleBoardPerspective: noop,
          ...extra,
        }),
      );

    expect(renderTable({ drillState: { ...baseDrill, wrongAttemptCount: 0 } })).not.toContain(
      'data-sai-spirit="rail_backdrop"',
    );
    const tableHint3Html = renderTable({
      drillState: {
        ...baseDrill,
        wrongAttemptCount: 3,
        hintLevel: 1,
        directionHint: buildDirectionHint19({
          beforeBoard: new Board19(),
          expectedCoord: 'Q16',
          playedCoord: 'D4',
        }),
      },
    });
    expect(tableHint3Html).toContain('data-sai-spirit="rail_backdrop"');
    expect(tableHint3Html).toContain('data-tone="hint"');
    expect(
      renderTable({
        tacticalOverlay: {
          model: overlayModel!,
          activeOptionId: overlayModel!.options[0]!.id,
          highlightedStep: null,
        },
      }),
    ).toContain('data-sai-spirit="rail_backdrop"');

    const coachEmptyHtml = renderToStaticMarkup(
      React.createElement(CoachPanel, {
        connected: false,
        llmConfigured: false,
        messages: [],
        latestFact: null,
        keyMoments: [],
        winrateCurve: [],
        currentMoveNum: 0,
        totalMoves: 0,
        playerColor: 'black',
        activeSpotlightCoord: null,
        presentationOpen: false,
        activeSlideMoveNum: null,
        analyzingMove: false,
        reviewTask: null,
        runningToolLabel: null,
        speechSupported: false,
        autoSpeak: false,
        speakingId: null,
        annotateMode: false,
        selectionContext: null,
        onDismissReviewError: noop,
        onToggleAnnotateMode: noop,
        onClearSelection: noop,
        onToggleAutoSpeak: noop,
        onSpeakMessage: noop,
        onStopSpeaking: noop,
        onStartDrill: noop,
        onOpenLatestFactPresentation: noop,
        onOpenMomentSlide: noop,
        onOpenMovePresentation: noop,
        onOpenMessagePresentation: noop,
        onAskMoveWhy: noop,
        onRequestGameSummary: noop,
        onJumpToNode: noop,
        onJumpToMoveNumber: noop,
        onSpotlightCoord: noop,
        onSendQuestion: noop,
      }),
    );
    expect(coachEmptyHtml).toContain('data-sai-spirit="empty_stage"');
    expect(coachEmptyHtml).toContain('藤原佐为');
  });

  it('BoardScoringOverlay 在人机结算时展示近藤光/佐为，双人模式保留黑棋/白棋', () => {
    const score = {
      black: 185,
      white: 180.5,
      komi: 7.5,
      bonus: 0,
      margin: 4.5,
      winner: BLACK,
      resultCode: 'B+4.5',
      resultZh: '黑胜 4.5 目',
      deadCount: 0,
    };

    const aiScoringHtml = renderToStaticMarkup(
      React.createElement(BoardScoringOverlay, {
        mode: 'finished',
        opponentMode: 'ai',
        playerNumColor: BLACK,
        headlineZh: '黑胜 4.5 目',
        score,
        onClose: noop,
      }),
    );
    expect(aiScoringHtml).toContain('近藤光');
    expect(aiScoringHtml).toContain('藤原佐为');
    expect(aiScoringHtml).toContain('data-character-avatar="hikaru"');
    expect(aiScoringHtml).toContain('data-character-avatar="sai"');

    const humanScoringHtml = renderToStaticMarkup(
      React.createElement(BoardScoringOverlay, {
        mode: 'finished',
        opponentMode: 'human',
        playerNumColor: BLACK,
        headlineZh: '黑胜 4.5 目',
        score,
        onClose: noop,
      }),
    );
    expect(humanScoringHtml).toContain('黑棋');
    expect(humanScoringHtml).toContain('白棋');
    expect(humanScoringHtml).not.toContain('data-character-avatar');
  });
});

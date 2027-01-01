import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MoveFactSheet } from '../shared/types';
import { BLACK, Board19, coordToPt, WHITE } from '../src/core/board19';
import {
  getSeatCharacterMeta,
  getSgfPlayerNames,
} from '../src/core/characters';
import { buildDrillStateFromMistake, type DrillSessionState } from '../src/core/drillSession';
import { buildDirectionHint19 } from '../src/core/progressiveHint19';
import { buildTacticalOverlayFromFact19 } from '../src/core/tacticalOverlay19';
import { Board19Svg } from '../src/components/Board19Svg';
import { BoardScoringOverlay } from '../src/components/BoardScoringOverlay';
import { BoardTacticalCard } from '../src/components/BoardTacticalCard';
import { CharacterAvatar } from '../src/components/CharacterAvatar';
import { CoachPanel } from '../src/components/CoachPanel';
import { GameTableView } from '../src/components/GameTableView';
import { HomeView } from '../src/components/HomeView';
import { MistakeRetryCard } from '../src/components/MistakeRetryCard';
import { computeAiThinkRemainingMs } from '../src/hooks/useGamePlayActions';
import { GoBowlBadge } from '../src/components/GoBowlBadge';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseWebpDimensions(filePath: string): { width: number; height: number } | null {
  const buf = fs.readFileSync(filePath);
  if (
    buf.byteLength < 30 ||
    buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buf.readUInt32LE(4) + 8 !== buf.byteLength ||
    buf.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return null;
  }

  let off = 12;
  let firstChunk: string | null = null;
  let width = 0;
  let height = 0;
  let hasImagePayload = false;

  while (off + 8 <= buf.byteLength) {
    const id = buf.subarray(off, off + 4).toString('ascii');
    const size = buf.readUInt32LE(off + 4);
    const dataStart = off + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > buf.byteLength) return null;

    if (firstChunk === null) {
      firstChunk = id;
      if (id === 'VP8 ') {
        if (
          size < 10 ||
          buf[dataStart + 3] !== 0x9d ||
          buf[dataStart + 4] !== 0x01 ||
          buf[dataStart + 5] !== 0x2a
        ) {
          return null;
        }
        width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
        height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
        hasImagePayload = true;
      } else if (id === 'VP8L') {
        if (size < 5 || buf[dataStart] !== 0x2f) return null;
        const bits = buf.readUInt32LE(dataStart + 1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
        hasImagePayload = true;
      } else if (id === 'VP8X') {
        if (size !== 10) return null;
        width = 1 + buf.readUIntLE(dataStart + 4, 3);
        height = 1 + buf.readUIntLE(dataStart + 7, 3);
      } else {
        return null;
      }
    } else if (id === 'VP8 ' || id === 'VP8L' || id === 'ANMF') {
      hasImagePayload = true;
    }

    off = dataEnd + (size & 1);
  }

  if (off !== buf.byteLength || !hasImagePayload || width <= 0 || height <= 0) {
    return null;
  }

  return { width, height };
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
  it('3 张 WebP 角色资产存在、结构合法且总体积小于 260KB', () => {
    const charDir = path.join(ROOT_DIR, 'src/assets/characters');
    const files = ['hikaru-avatar.webp', 'sai-avatar.webp', 'sai-spirit.webp'];
    let totalBytes = 0;
    const dimensions = new Map<string, { width: number; height: number }>();

    for (const name of files) {
      const full = path.join(charDir, name);
      expect(fs.existsSync(full), `${name} 不存在`).toBe(true);
      const dim = parseWebpDimensions(full);
      expect(dim, `${name} 不是合法 WEBP`).not.toBeNull();
      dimensions.set(name, dim!);
      totalBytes += fs.statSync(full).size;
    }

    expect(totalBytes).toBeLessThan(260 * 1024);

    for (const avatarName of ['hikaru-avatar.webp', 'sai-avatar.webp']) {
      const dim = dimensions.get(avatarName)!;
      expect(dim.width).toBeGreaterThanOrEqual(256);
      expect(dim.height).toBeGreaterThanOrEqual(256);
    }

    const spiritDim = dimensions.get('sai-spirit.webp')!;
    expect(spiritDim.width).toBeGreaterThanOrEqual(700);
    expect(spiritDim.height).toBeGreaterThanOrEqual(900);
  });

  it('getSeatCharacterMeta 与 getSgfPlayerNames 正确区分人机指导棋与双人博弈', () => {
    // 人机执黑
    const blackHuman = getSeatCharacterMeta({
      color: BLACK,
      opponentMode: 'ai',
      playerColor: 'black',
    });
    const whiteSai = getSeatCharacterMeta({
      color: WHITE,
      opponentMode: 'ai',
      playerColor: 'black',
    });
    expect(blackHuman).toEqual({
      character: 'hikaru',
      label: '近藤光',
      compactLabel: '近藤光',
    });
    expect(whiteSai).toEqual({
      character: 'sai',
      label: '藤原佐为',
      compactLabel: '佐为',
    });

    // 人机执白
    expect(
      getSeatCharacterMeta({
        color: BLACK,
        opponentMode: 'ai',
        playerColor: 'white',
      }),
    ).toEqual({ character: 'sai', label: '藤原佐为', compactLabel: '佐为' });
    expect(
      getSeatCharacterMeta({
        color: WHITE,
        opponentMode: 'ai',
        playerColor: 'white',
      }),
    ).toEqual({ character: 'hikaru', label: '近藤光', compactLabel: '近藤光' });

    // 双人博弈
    expect(
      getSeatCharacterMeta({
        color: BLACK,
        opponentMode: 'human',
        playerColor: 'black',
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
      getSgfPlayerNames({ opponentMode: 'ai', playerColor: 'white', currentKyu: 0 }),
    ).toEqual({
      blackName: '藤原佐为 (1段)',
      whiteName: '近藤光',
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

    // 验证小尺寸头像使用合法 ring-[1.5px]，且 active 优先于 mood 保留高亮环与阴影
    const avatarActiveMoodHtml = renderToStaticMarkup(
      React.createElement(CharacterAvatar, {
        character: 'sai',
        size: 'sm',
        mood: 'calm',
        active: true,
      }),
    );
    expect(avatarActiveMoodHtml).toContain('ring-[1.5px]');
    expect(avatarActiveMoodHtml).not.toContain('ring-1.5');
    expect(avatarActiveMoodHtml).toContain('shadow-[0_0_14px_-2px_rgba(255,168,72,0.5)]');
    expect(avatarActiveMoodHtml).not.toContain('ring-[var(--go-accent-border)]/70');
  });

  it('佐为身形在失误反思全程、战术卡片与对话空态优雅现身，常态对局保持留白', () => {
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
    expect(trying0Html).toContain('data-sai-spirit="mobile_banner"');
    expect(trying0Html).toContain('data-tone="calm"');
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

    const revealedHtml = renderToStaticMarkup(
      React.createElement(MistakeRetryCard, {
        drillState: {
          ...baseDrill,
          status: 'revealed',
          hintLevel: 2,
          wrongAttemptCount: 7,
        },
        unsolvedMistakeCount: 1,
        hasNextDrill: false,
      }),
    );
    expect(revealedHtml).toContain('data-sai-spirit="mobile_banner"');
    expect(revealedHtml).toContain('data-tone="reveal"');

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
    const renderTable = (extra: {
      drillState?: DrillSessionState | null;
      tacticalOverlay?: React.ComponentProps<typeof GameTableView>['tacticalOverlay'];
      opponentMode?: 'ai' | 'human';
    }) =>
      renderToStaticMarkup(
        React.createElement(GameTableView, {
          game: {
            gameId: 'g_1',
            gameTitle: '指导棋',
            currentKyu: 15,
            studyMode: false,
            opponentMode: extra.opponentMode ?? 'ai',
            playerColor: 'black',
            playerNumColor: BLACK,
          },
          board: {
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
          },
          boardActions: {
            onPlayPoint: noop,
            onJumpMoveNumber: noop,
            onStepBy: noop,
            onUndo: noop,
            onHint: noop,
            onPass: noop,
            onChangeKyu: noop,
          },
          interaction: {
            hintLoading: false,
            spotlightCoord: null,
            boardDemo: null,
            demoBaseBoard: null,
            annotateMode: false,
            selectedPoints: [],
            liveSelectionContext: null,
          },
          interactionActions: {
            onChangeSelectedPoints: noop,
            onToggleAnnotateMode: noop,
            onClearSelection: noop,
            onExitAnnotateMode: noop,
            onExitDemoPreview: noop,
          },
          setup: {
            draft: null,
            previewBoard: null,
            stoneCounts: { black: 0, white: 0 },
          },
          setupActions: {
            onEnter: noop,
            onChangeTool: noop,
            onChangeToPlay: noop,
            onClearStones: noop,
            onCancel: noop,
            onCommit: noop,
          },
          tacticalOverlay: extra.tacticalOverlay ?? null,
          tacticalActions: {
            onSelectOption: noop,
            onHighlightStep: noop,
            onCommitMove: noop,
            onUndoAndPlayBest: noop,
            onClose: noop,
            onOpenCurrentReview: noop,
          },
          presentation: {
            state: null,
            activeBranch: null,
            activeSlideMoveNum: null,
          },
          presentationActions: {
            onSelectStep: noop,
            onToggleBranch: noop,
          },
          scoring: {
            scoringState: null,
            judgmentOpen: false,
            judgmentData: null,
            judgmentLoading: false,
          },
          scoringActions: {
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
          },
          drill: {
            state: extra.drillState ?? null,
            displayBoard: null,
            displayLastMove: -1,
            unsolvedMistakeCount: 1,
            prevMistake: null,
            nextMistake: null,
          },
          drillActions: {
            onOpenMistake: noop,
            onBackToBook: noop,
            onRetry: noop,
            onPlaySolution: noop,
            onReturnFromDrill: noop,
            onStartDrill: noop,
            onPracticeActiveTacticalMove: noop,
          },
          coach: {
            drawerOpen: false,
            connected: false,
            llmConfigured: false,
            messages: [],
            activeFact: null,
            keyMoments: [],
            winrateCurve: [],
            analyzingMove: false,
            reviewTask: null,
            runningToolLabel: null,
          },
          coachActions: {
            onSetDrawerOpen: noop,
            onDismissReviewError: noop,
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
          },
          speech: {
            supported: false,
            autoSpeak: false,
            speakingId: null,
            onToggleAutoSpeak: noop,
            onSpeakMessage: noop,
            onStopSpeaking: noop,
          },
          preferences: {
            themeMode: 'night',
            soundEnabled: true,
            boardPerspective: 'pedestal',
            confirmTap: false,
            showLiberties: false,
          },
          preferenceActions: {
            onToggleTheme: noop,
            onToggleSound: noop,
            onToggleBoardPerspective: noop,
          },
          navigation: {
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
          },
        }),
      );

    expect(renderTable({})).not.toContain('data-sai-spirit="rail_backdrop"');
    const tableTrying0Html = renderTable({ drillState: { ...baseDrill, wrongAttemptCount: 0 } });
    expect(tableTrying0Html).toContain('data-sai-spirit="rail_backdrop"');
    expect(tableTrying0Html).toContain('data-tone="calm"');
    expect(tableTrying0Html).toContain('lg:pt-[clamp(150px,25vh,236px)]');

    // 回归：实战失误试改（live_mistake）期间顶栏保持稳定与最小高度，不隐藏对峙条与模式切换
    const liveMistakeTableHtml = renderTable({
      drillState: { ...baseDrill, mode: 'live_mistake', wrongAttemptCount: 0 },
    });
    expect(liveMistakeTableHtml).toContain('<header');
    expect(liveMistakeTableHtml).toContain('min-h-[52px]');
    expect(liveMistakeTableHtml).toContain('指导棋 · 15级');
    expect(liveMistakeTableHtml.match(/data-character-avatar="hikaru"/g) ?? []).toHaveLength(2);
    const compactBarIdx = liveMistakeTableHtml.indexOf(
      'flex shrink-0 items-center justify-center gap-1.5 lg:hidden',
    );
    expect(compactBarIdx).toBeGreaterThan(-1);
    const compactBarSlice = liveMistakeTableHtml.slice(compactBarIdx, compactBarIdx + 3500);
    expect(compactBarSlice).toContain('data-character-avatar="hikaru"');
    expect(compactBarSlice).toContain('data-character-avatar="sai"');
    expect(liveMistakeTableHtml).toContain('对弈');
    expect(liveMistakeTableHtml).toContain('复盘');
    expect(liveMistakeTableHtml).not.toContain('手试改');

    const bookDrillTableHtml = renderTable({
      drillState: { ...baseDrill, mode: 'book_drill', wrongAttemptCount: 0 },
    });
    expect(bookDrillTableHtml).toContain('min-h-[52px]');
    expect(bookDrillTableHtml).toContain('破局');
    expect(bookDrillTableHtml).toContain('上一关');
    expect(bookDrillTableHtml).toContain('下一关');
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
    expect(tableHint3Html).toContain('lg:pt-[clamp(150px,25vh,236px)]');
    expect(
      renderTable({
        tacticalOverlay: {
          model: overlayModel!,
          activeOptionId: overlayModel!.options[0]!.id,
          highlightedStep: null,
        },
      }),
    ).toContain('data-sai-spirit="rail_backdrop"');

    const humanTableHtml = renderTable({ opponentMode: 'human' });
    expect(humanTableHtml).toContain('黑方');
    expect(humanTableHtml).toContain('白方');
    expect(humanTableHtml).toContain('id="bowl-');
    expect(humanTableHtml).not.toContain('近藤光');
    expect(humanTableHtml).not.toContain('data-character-avatar="hikaru"');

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

  it('最新落子标记使用单枚温润朱砂印点，且 AI 思考节奏计算正确', () => {
    const whiteLastBoard = new Board19();
    const d4 = coordToPt('D4')!;
    const q16 = coordToPt('Q16')!;
    whiteLastBoard.play(d4);
    whiteLastBoard.play(q16);

    const renderBoard = (
      board: Board19,
      lastMove: number,
      themeMode: 'night' | 'day',
      showLiberties = false,
    ) =>
      renderToStaticMarkup(
        React.createElement(Board19Svg, {
          board,
          lastMove,
          interactive: true,
          confirmTap: false,
          showLiberties,
          onPlayPoint: noop,
          themeMode,
        }),
      );

    const whiteNightHtml = renderBoard(whiteLastBoard, q16, 'night');
    expect(whiteNightHtml).toContain('data-last-move-marker="true"');
    expect(whiteNightHtml).toContain('fill="#cf3a3a"');
    expect(whiteNightHtml).toContain('r="6"');
    expect(whiteNightHtml).not.toContain('r="26.4"');
    expect(whiteNightHtml).not.toContain('r="10.8"');
    expect(whiteNightHtml).not.toContain('stroke="#ffb454"');

    const whiteWithLibsHtml = renderBoard(whiteLastBoard, q16, 'night', true);
    expect(whiteWithLibsHtml).toContain('data-last-move-marker="true"');
    expect(whiteWithLibsHtml).toContain('r="6"');

    const blackLastBoard = new Board19();
    blackLastBoard.play(d4);
    const blackNightHtml = renderBoard(blackLastBoard, d4, 'night');
    expect(blackNightHtml).toContain('fill="#f05d54"');

    const blackDayHtml = renderBoard(blackLastBoard, d4, 'day');
    expect(blackDayHtml).toContain('fill="#e04840"');

    expect(computeAiThinkRemainingMs(120, 700)).toBe(580);
    expect(computeAiThinkRemainingMs(900, 700)).toBe(0);
  });
});

/**
 * 19×19 棋理多语言文案渲染层（支持 zh-CN / ja / ko / en 四语种）
 *
 * 将 `tactics/facts.ts` 产出的纯结构化事实渲染为自然语言文案，确保判定逻辑与文案彻底解耦。
 */
import type { AppLocale } from '../../../shared/i18n';
import type {
  AreaPurposeFact,
  BoardRegion19,
  GameReviewOverview,
  GameStageSummary,
  MoveFactSheet,
  MoveGrade,
  OwnershipLedgerFact,
  OwnershipLedgerItem,
  RefutationFact,
  SenteThreatFact,
} from '../../../shared/types';
import { getActiveLocale, i18n } from '../../i18n';
import type {
  AreaPurposeData,
  BestMoveReasonFact,
  GameReviewOverviewData,
  ImmediateTacticAnalysis19,
  ImmediateTacticFact,
  LookaheadNoteFact,
  MoveTacticalAnalysis19,
  OwnershipLedgerData,
  OwnershipLedgerItemData,
  RefutationConsequenceData,
  RefutationData,
  ReviewHabitKind,
  RootCauseActionKind,
  RootCauseFact,
  RootCauseFootnoteKind,
  SenteThreatData,
} from './facts';
import { OVERVIEW_THRESHOLDS } from './thresholds';

export const REGION_ZH: Record<BoardRegion19, string> = {
  top_left: '左上角',
  top_side: '上边',
  top_right: '右上角',
  left_side: '左边',
  center: '中腹',
  right_side: '右边',
  bottom_left: '左下角',
  bottom_side: '下边',
  bottom_right: '右下角',
};

export const GRADE_ZH: Record<MoveGrade, string> = {
  best: '最佳选点',
  good: '稳健',
  inaccuracy: '缓手',
  mistake: '失误',
  blunder: '恶手',
};

export interface ImmediateTacticResult19 {
  /** 正面/中性战术动作（提子、提劫、救子、打吃/双打吃、征子、有效联络、停一手） */
  positiveTags: string[];
  positiveNotes: string[];
  /** 棋形或致命缺陷（空三角、重复实粘、仅剩 2 气、过早一线、自撞一气、强逃被征、填自眼） */
  flawTags: string[];
  flawNotes: string[];
  /** 致命安全标签（self_atari / ladder_escape_fails / fills_own_eye），供试改判定做安全拦截 */
  fatalTags: string[];
  /** 正面 + 缺陷完整标签合集 */
  tags: string[];
  /** 正面 + 缺陷完整说明合集 */
  notes: string[];
  rescuedStones: number[];
  capturedCount: number;
  cutTargets: number[];
}

export function getRegionLabel(region: BoardRegion19, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`regions.${region}`);
}

export function getGradeLabel(grade: MoveGrade, locale?: AppLocale): string {
  return i18n.getFixedT(locale ?? getActiveLocale())(`grades.${grade}`);
}

export function formatLocalizedRefutationClause(
  refutation: Pick<RefutationFact, 'replyCoord' | 'consequenceZh'>,
  prefixKind: 'opponent' | 'opponentNext' | 'rival' = 'opponentNext',
  locale?: AppLocale,
): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const prefix =
    prefixKind === 'opponent'
      ? t('explain.refutation.prefixOpponent')
      : prefixKind === 'rival'
        ? t('explain.refutation.prefixRival')
        : t('explain.refutation.prefixOpponentNext');
  const coord = refutation.replyCoord.trim();
  const cons = refutation.consequenceZh.trim();
  if (!cons) {
    return coord
      ? t('explain.refutation.fallbackCounterCoord', { prefix, coord })
      : t('explain.refutation.fallbackCounter', { prefix });
  }
  if (coord && cons.toUpperCase().split(/[^A-Z0-9]+/).includes(coord.toUpperCase())) {
    return `${prefix}${cons}`;
  }
  return coord ? t('explain.refutation.withCoord', { prefix, coord, cons }) : `${prefix}${cons}`;
}

/** 渲染单条即时战术事实 */
export function renderImmediateTacticFact(
  fact: ImmediateTacticFact,
  perspective: 'self' | 'opponent' = 'self',
  locale?: AppLocale,
): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const isOpp = perspective === 'opponent';

  switch (fact.kind) {
    case 'pass':
      return t('explain.tactics.pass');
    case 'ko':
      return t(isOpp ? 'explain.tactics.koOpp' : 'explain.tactics.ko', {
        coord: fact.coord,
        captured: fact.capturedCoord,
      });
    case 'capture':
      return t(isOpp ? 'explain.tactics.captureOpp' : 'explain.tactics.capture', {
        count: fact.count,
        coord: fact.coord,
      });
    case 'ladder_escape_fails':
      return t(
        isOpp ? 'explain.tactics.ladderEscapeFailsOpp' : 'explain.tactics.ladderEscapeFails',
        { coord: fact.coord },
      );
    case 'rescue':
      return t(isOpp ? 'explain.tactics.rescueOpp' : 'explain.tactics.rescue', {
        count: fact.count,
        libs: fact.libs,
      });
    case 'still_in_atari':
      return t('explain.tactics.stillInAtari');
    case 'double_atari':
      return t(isOpp ? 'explain.tactics.doubleAtariOpp' : 'explain.tactics.doubleAtari');
    case 'atari_ladder':
      return t(isOpp ? 'explain.tactics.atariLadderOpp' : 'explain.tactics.atariLadder', {
        coord: fact.coord,
        count: fact.count,
      });
    case 'atari_capture':
      return t(isOpp ? 'explain.tactics.atariCaptureOpp' : 'explain.tactics.atariCapture', {
        coord: fact.coord,
        count: fact.count,
      });
    case 'atari':
      return t(isOpp ? 'explain.tactics.atariOpp' : 'explain.tactics.atari', {
        coord: fact.coord,
        count: fact.count,
      });
    case 'redundant_connect':
      return t(
        fact.linkKind === 'bamboo'
          ? 'explain.tactics.redundantConnectBamboo'
          : 'explain.tactics.redundantConnectTiger',
      );
    case 'connect':
      return t(isOpp ? 'explain.tactics.connectOpp' : 'explain.tactics.connect', {
        count: fact.count,
      });
    case 'self_atari':
      return t('explain.tactics.selfAtari', { count: fact.count });
    case 'low_liberties':
      return t('explain.tactics.lowLiberties', { count: fact.count });
    case 'fills_own_eye':
      return t('explain.tactics.fillsOwnEye');
    case 'empty_triangle':
      return t('explain.tactics.emptyTriangle');
    case 'early_first_line':
      return t('explain.tactics.earlyFirstLine');
  }
}

/** 渲染完整即时战术分析结果（与旧版 describeImmediateTacticZh 返回结构完全一致） */
export function renderImmediateTacticResult(
  analysis: ImmediateTacticAnalysis19,
  perspective: 'self' | 'opponent' = 'self',
  locale?: AppLocale,
): ImmediateTacticResult19 {
  const positiveNotes = analysis.positiveFacts.map((fact) =>
    renderImmediateTacticFact(fact, perspective, locale),
  );
  const flawNotes = analysis.flawFacts.map((fact) =>
    renderImmediateTacticFact(fact, perspective, locale),
  );
  return {
    positiveTags: [...analysis.positiveTags],
    positiveNotes,
    flawTags: [...analysis.flawTags],
    flawNotes,
    fatalTags: [...analysis.fatalTags],
    tags: [...analysis.tags],
    notes: [...positiveNotes, ...flawNotes],
    rescuedStones: [...analysis.rescuedStones],
    capturedCount: analysis.capturedCount,
    cutTargets: [...analysis.cutTargets],
  };
}

/** 渲染单条双分支归属权账本项 */
export function renderOwnershipLedgerItem(
  item: OwnershipLedgerItemData,
  locale?: AppLocale,
): OwnershipLedgerItem {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const regionZh = t(`regions.${item.region}`);
  let summaryZh: string;

  switch (item.kind) {
    case 'own_group_died':
      summaryZh = t('explain.impact.ownGroupDropSevere', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        bestPct: item.aliveBestPct ?? 0,
        playedPct: item.alivePlayedPct ?? 0,
        pts: item.pts,
      });
      break;
    case 'own_group_weakened':
      summaryZh = t('explain.impact.ownGroupDrop', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        bestPct: item.aliveBestPct ?? 0,
        playedPct: item.alivePlayedPct ?? 0,
        pts: item.pts,
      });
      break;
    case 'own_group_saved':
      summaryZh = t('explain.impact.ownGroupGain', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        bestPct: item.aliveBestPct ?? 0,
        playedPct: item.alivePlayedPct ?? 0,
        pts: Math.abs(item.pts),
      });
      break;
    case 'enemy_group_lived':
      summaryZh = t('explain.impact.enemyGroupRiseAlive', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        bestPct: item.aliveBestPct ?? 0,
        playedPct: item.alivePlayedPct ?? 0,
        pts: item.pts,
      });
      break;
    case 'enemy_group_strengthened':
      summaryZh = t('explain.impact.enemyGroupRise', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        bestPct: item.aliveBestPct ?? 0,
        playedPct: item.alivePlayedPct ?? 0,
        pts: item.pts,
      });
      break;
    case 'enemy_group_captured':
      summaryZh = t('explain.impact.enemyGroupGain', {
        region: regionZh,
        coord: item.repCoord,
        count: item.stoneCount ?? 0,
        pts: Math.abs(item.pts),
      });
      break;
    case 'territory_lost':
      summaryZh = t('explain.impact.territoryLoss', {
        region: regionZh,
        coord: item.repCoord,
        pts: item.pts,
      });
      break;
    case 'territory_gained':
      summaryZh = t('explain.impact.territoryGain', {
        region: regionZh,
        coord: item.repCoord,
        pts: Math.abs(item.pts),
      });
      break;
  }

  return {
    ...item,
    regionZh,
    summaryZh,
  };
}

/** 渲染完整双分支归属权账本 */
export function renderOwnershipLedger19(
  data: OwnershipLedgerData,
  locale?: AppLocale,
): OwnershipLedgerFact {
  return {
    totalDeltaPts: data.totalDeltaPts,
    ptLoss: data.ptLoss,
    confidence: data.confidence,
    isGote: data.isGote,
    items: data.items.map((it) => renderOwnershipLedgerItem(it, locale)),
    residualPts: data.residualPts,
  };
}

export function renderLookaheadNote(note: LookaheadNoteFact, locale?: AppLocale): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  switch (note.kind) {
    case 'line3':
      return t('explain.notes.line3');
    case 'line4':
      return t('explain.notes.line4');
    case 'kosumi':
      return t('explain.notes.kosumi');
    case 'slow_direction':
      return t('explain.notes.slowDirection', {
        region: t(`regions.${note.region}`),
        coord: note.coord,
      });
    case 'cut_success':
      return t('explain.notes.cutSuccess');
    case 'self_dead':
      return t('explain.notes.selfDead');
    case 'hopeless_rescue':
      return t('explain.notes.hopelessRescue');
    case 'dead_target':
      return t('explain.notes.deadTarget', { coord: note.coord });
    case 'loses_stones':
      return t('explain.notes.losesStones', { coord: note.coord, count: note.count });
  }
}

export function renderSenteThreat(data: SenteThreatData, locale?: AppLocale): SenteThreatFact {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const actionZh = data.actionFact
    ? renderImmediateTacticFact(data.actionFact, 'self', locale)
    : t(
        data.fallbackActionKind === 'severe_cut'
          ? 'explain.notes.severeCut'
          : 'explain.notes.severeAttack',
        { coord: data.threatCoord },
      );
  return {
    threatCoord: data.threatCoord,
    actionZh,
    isForcing: data.isForcing,
    ...(data.expectedReplyCoord ? { expectedReplyCoord: data.expectedReplyCoord } : {}),
  };
}

export function renderAreaPurpose(data: AreaPurposeData, locale?: AppLocale): AreaPurposeFact {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const kindZhMap: Record<AreaPurposeFact['kind'], string> = {
    claims: t('explain.areaKinds.claims'),
    protects: t('explain.areaKinds.protects'),
    reduces: t('explain.areaKinds.reduces'),
    builds: t('explain.areaKinds.builds'),
  };
  return {
    region: data.region,
    regionZh: t(`regions.${data.region}`),
    kind: data.kind,
    kindZh: kindZhMap[data.kind],
    gainPts: data.gainPts,
    isMutualKeyPoint: data.isMutualKeyPoint,
  };
}

function renderRefutationConsequence(
  consequence: RefutationConsequenceData,
  locale?: AppLocale,
): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  switch (consequence.kind) {
    case 'tactic':
      return renderImmediateTacticFact(consequence.fact, 'opponent', locale);
    case 'reply_cut':
      return t('explain.refutation.replyCut', { coord: consequence.coord });
    case 'gote_take':
      return t('explain.refutation.goteTake', {
        region: t(`regions.${consequence.region}`),
        coord: consequence.coord,
        pts: consequence.pts,
      });
    case 'tenuki_take':
      return t('explain.refutation.tenukiTake', {
        region: t(`regions.${consequence.region}`),
        coord: consequence.coord,
      });
    case 'counter_take':
      return t('explain.refutation.counterTake', { coord: consequence.coord });
  }
}

export function renderRefutation(data: RefutationData, locale?: AppLocale): RefutationFact {
  return {
    replyCoord: data.replyCoord,
    consequenceZh: renderRefutationConsequence(data.consequence, locale),
    pv: [...data.pv],
  };
}

function renderFootnote(footnote: RootCauseFootnoteKind | undefined, locale: AppLocale): string {
  if (!footnote) return '';
  const t = i18n.getFixedT(locale);
  const sep = locale === 'en' || locale === 'ko' ? '; ' : '；';
  const keyMap = {
    self_atari: 'explain.rootCause.fnSelfAtari',
    ladder_escape_fails: 'explain.rootCause.fnLadder',
    fills_own_eye: 'explain.rootCause.fnFillsEye',
    dead_target: 'explain.rootCause.fnDeadTarget',
    redundant_connect: 'explain.rootCause.fnRedundantConnect',
  } as const satisfies Record<RootCauseFootnoteKind, string>;
  return `${sep}${t(keyMap[footnote])}`;
}

function renderActionHint(action: RootCauseActionKind, coord: string, locale: AppLocale): string {
  const t = i18n.getFixedT(locale);
  const keyMap = {
    atari: 'explain.rootCause.actionAtari',
    capture: 'explain.rootCause.actionCapture',
    connect: 'explain.rootCause.actionConnect',
    play: 'explain.rootCause.actionPlay',
  } as const satisfies Record<RootCauseActionKind, string>;
  return t(keyMap[action], { coord });
}

export function renderRootCause(fact: RootCauseFact, locale?: AppLocale): string {
  const loc = locale ?? getActiveLocale();
  const t = i18n.getFixedT(loc);

  switch (fact.kind) {
    case 'scattered_with_best':
      return t('explain.rootCause.scatteredWithBest', {
        playedRegion: t(`regions.${fact.playedRegion}`),
        playedCoord: fact.playedCoord,
        ptLoss: fact.ptLoss,
        bestRegion: t(`regions.${fact.bestRegion}`),
        bestCoord: fact.bestCoord,
      });
    case 'scattered':
      return t('explain.rootCause.scattered', { ptLoss: fact.ptLoss });
    case 'gote_loss': {
      const renderedPrimary = renderOwnershipLedgerItem(fact.primaryLoss, loc);
      const comp = fact.localComp
        ? t('explain.rootCause.compSuffix', {
            region: t(`regions.${fact.localComp.region}`),
            pts: Math.abs(fact.localComp.pts),
          })
        : '';
      return t('explain.rootCause.goteLoss', {
        playedRegion: t(`regions.${fact.playedRegion}`),
        playedCoord: fact.playedCoord,
        lossRegion: t(`regions.${fact.lossRegion}`),
        replyCoord: fact.replyCoord,
        summary: renderedPrimary.summaryZh,
        comp,
        footnotes: renderFootnote(fact.footnote, loc),
      });
    }
    case 'superficial_loss': {
      const renderedPrimary = renderOwnershipLedgerItem(fact.primaryLoss, loc);
      const comp = fact.localComp
        ? t('explain.rootCause.compSuffix', {
            region: t(`regions.${fact.localComp.region}`),
            pts: Math.abs(fact.localComp.pts),
          })
        : '';
      return t('explain.rootCause.superficialLoss', {
        action: renderActionHint(fact.action, fact.playedCoord, loc),
        summary: renderedPrimary.summaryZh,
        comp,
        footnotes: renderFootnote(fact.footnote, loc),
      });
    }
    case 'ledger_primary': {
      const renderedPrimary = renderOwnershipLedgerItem(fact.primaryLoss, loc);
      const comp = fact.localComp
        ? t('explain.rootCause.compSuffix', {
            region: t(`regions.${fact.localComp.region}`),
            pts: Math.abs(fact.localComp.pts),
          })
        : '';
      return `${renderedPrimary.summaryZh}${comp}${renderFootnote(fact.footnote, loc)}`;
    }
    case 'dispersed_with_best':
      return t('explain.rootCause.dispersedWithBest', {
        ptLoss: fact.ptLoss,
        bestRegion: t(`regions.${fact.bestRegion}`),
        bestCoord: fact.bestCoord,
      });
    case 'dispersed_no_best':
      return t('explain.rootCause.dispersedNoBest', { ptLoss: fact.ptLoss });
    case 'missed_defense_with_action': {
      const loseNote = t('explain.notes.losesStones', {
        coord: fact.loseCoord,
        count: fact.loseCount,
      });
      return t('explain.rootCause.missedDefenseWithAction', {
        action: renderActionHint(fact.action, fact.playedCoord, loc),
        loseNote,
      });
    }
    case 'missed_defense_no_action': {
      const loseNote = t('explain.notes.losesStones', {
        coord: fact.loseCoord,
        count: fact.loseCount,
      });
      return t('explain.rootCause.missedDefenseNoAction', { loseNote });
    }
    case 'self_atari':
      return fact.fact
        ? renderImmediateTacticFact(fact.fact, 'self', loc)
        : t('explain.rootCause.selfAtariFallback', { coord: fact.coord });
    case 'ladder_escape_fails':
      return fact.fact
        ? renderImmediateTacticFact(fact.fact, 'self', loc)
        : t('explain.rootCause.ladderFallback', { coord: fact.coord });
    case 'hopeless_rescue':
      return t('explain.rootCause.hopelessRescue');
    case 'fills_own_eye':
      return t('explain.rootCause.fillsEye', { coord: fact.coord });
    case 'dead_target': {
      const note = t('explain.notes.deadTarget', { coord: fact.noteCoord });
      return fact.bestRegion && fact.bestCoord
        ? t('explain.rootCause.deadTargetWithBest', {
            note,
            region: t(`regions.${fact.bestRegion}`),
            coord: fact.bestCoord,
          })
        : note;
    }
    case 'redundant_connect':
      return fact.fact
        ? renderImmediateTacticFact(fact.fact, 'self', loc)
        : t('explain.rootCause.redundantConnectFallback', { coord: fact.coord });
    case 'empty_triangle':
      return t('explain.rootCause.emptyTriangle', { coord: fact.coord });
    case 'early_first_line':
      return t('explain.rootCause.earlyFirstLine', { coord: fact.coord });
    case 'low_liberties':
      return fact.fact
        ? renderImmediateTacticFact(fact.fact, 'self', loc)
        : t('explain.rootCause.lowLibertiesFallback', { coord: fact.coord });
    case 'slow_with_best':
      return t('explain.rootCause.slowWithBest', {
        region: t(`regions.${fact.bestRegion}`),
        coord: fact.bestCoord,
      });
    case 'slow_local':
      return t('explain.rootCause.slowLocal', {
        playedRegion: t(`regions.${fact.playedRegion}`),
        playedCoord: fact.playedCoord,
        bestCoord: fact.bestCoord,
      });
    case 'slow_generic':
      return t('explain.rootCause.slowGeneric');
  }
}

export function renderBestMoveReason(fact: BestMoveReasonFact, locale?: AppLocale): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  switch (fact.kind) {
    case 'save_group':
      return t('explain.bestMove.saveGroup', {
        region: t(`regions.${fact.item.region}`),
        coord: fact.item.repCoord,
        count: fact.item.stoneCount ?? 0,
        playedPct: fact.item.alivePlayedPct ?? 0,
        bestPct: fact.item.aliveBestPct ?? 0,
        pts: fact.item.pts,
      });
    case 'press_enemy':
      return t('explain.bestMove.pressEnemy', {
        region: t(`regions.${fact.item.region}`),
        coord: fact.item.repCoord,
        count: fact.item.stoneCount ?? 0,
        playedPct: fact.item.alivePlayedPct ?? 0,
        bestPct: fact.item.aliveBestPct ?? 0,
        pts: fact.item.pts,
      });
    case 'sente_territory':
      return t('explain.bestMove.senteTerritory', {
        region: t(`regions.${fact.item.region}`),
        coord: fact.item.repCoord,
        pts: fact.item.pts,
      });
    case 'guard_territory':
      return t('explain.bestMove.guardTerritory', {
        region: t(`regions.${fact.item.region}`),
        coord: fact.item.repCoord,
        pts: fact.item.pts,
      });
    case 'vital_point':
      return t('explain.bestMove.vitalPoint', { coord: fact.coord });
    case 'double_atari':
      return t('explain.bestMove.doubleAtari');
    case 'rescue':
      return t('explain.bestMove.rescue');
    case 'cut':
      return t('explain.bestMove.cut');
    case 'atari':
      return t('explain.bestMove.atari');
    case 'connect':
      return t('explain.bestMove.connect');
    case 'protect_weak':
      return t('explain.bestMove.protectWeak');
    case 'tenuki':
      return t('explain.bestMove.tenuki', {
        region: t(`regions.${fact.region}`),
        coord: fact.coord,
      });
  }
}

/** 将结构化单手分析渲染为兼容既有契约的 MoveFactSheet */
export function renderMoveFactSheet19(
  analysis: MoveTacticalAnalysis19,
  locale?: AppLocale,
): MoveFactSheet {
  const loc = locale ?? getActiveLocale();
  const tacticalNotesZh = [
    ...analysis.immediateFacts.map((f) => renderImmediateTacticFact(f, 'self', loc)),
    ...analysis.lookaheadNotes.map((n) => renderLookaheadNote(n, loc)),
  ];
  const rootCauseZh = analysis.rootCause ? renderRootCause(analysis.rootCause, loc) : undefined;
  const bestMoveNotesZh = analysis.bestMoveReasons.map((r) => renderBestMoveReason(r, loc));
  const ownershipLedger = analysis.ownershipLedger
    ? renderOwnershipLedger19(analysis.ownershipLedger, loc)
    : undefined;
  const senteThreat = analysis.senteThreat
    ? renderSenteThreat(analysis.senteThreat, loc)
    : undefined;
  const areaPurpose = analysis.areaPurpose
    ? renderAreaPurpose(analysis.areaPurpose, loc)
    : undefined;
  const refutation = analysis.refutation ? renderRefutation(analysis.refutation, loc) : undefined;

  return {
    moveNum: analysis.moveNum,
    ...(analysis.beforeNodeId ? { beforeNodeId: analysis.beforeNodeId } : {}),
    mover: analysis.mover,
    playerRankLabel: analysis.playerRankLabel,
    coachTier: analysis.coachTier,
    phase: analysis.phase,
    playedCoord: analysis.playedCoord,
    bestCoord: analysis.bestCoord,
    grade: analysis.grade,
    gradeLabelZh: getGradeLabel(analysis.grade, loc),
    ptLoss: analysis.ptLoss,
    wrLossPct: analysis.wrLossPct,
    blackWinrateAfter: analysis.blackWinrateAfter,
    blackScoreLeadAfter: analysis.blackScoreLeadAfter,
    playedPv: [...analysis.playedPv],
    bestPv: [...analysis.bestPv],
    tacticalTags: [...analysis.tacticalTags],
    tacticalNotesZh,
    ...(rootCauseZh ? { rootCauseZh } : {}),
    ...(bestMoveNotesZh.length > 0 ? { bestMoveNotesZh } : {}),
    ...(ownershipLedger ? { ownershipLedger } : {}),
    ...(senteThreat ? { senteThreat } : {}),
    ...(areaPurpose ? { areaPurpose } : {}),
    ...(refutation ? { refutation } : {}),
  };
}

export function formatLeadLabel(blackLead: number, locale?: AppLocale): string {
  const t = i18n.getFixedT(locale ?? getActiveLocale());
  const abs = Math.abs(blackLead).toFixed(1);
  if (Math.abs(blackLead) < OVERVIEW_THRESHOLDS.EVEN_LEAD_MAX) {
    return t('explain.overview.even');
  }
  return blackLead > 0
    ? t('explain.overview.blackLead', { abs })
    : t('explain.overview.whiteLead', { abs });
}

function renderHabit(habit: ReviewHabitKind, locale: AppLocale): string {
  const t = i18n.getFixedT(locale);
  const keyMap = {
    loses_stones: 'explain.overview.habitLosesStones',
    shape: 'explain.overview.habitShape',
    dead_waste: 'explain.overview.habitDeadWaste',
    ladder: 'explain.overview.habitLadder',
    volatile: 'explain.overview.habitVolatile',
    close: 'explain.overview.habitClose',
    steady: 'explain.overview.habitSteady',
  } as const satisfies Record<ReviewHabitKind, string>;
  return t(keyMap[habit]);
}

/** 将结构化全局复盘数据渲染为兼容既有契约的 GameReviewOverview */
export function renderGameReviewOverview19(
  data: GameReviewOverviewData,
  locale?: AppLocale,
): GameReviewOverview {
  const loc = locale ?? getActiveLocale();
  const t = i18n.getFixedT(loc);
  const blackName = data.blackName ?? t('common.black');
  const whiteName = data.whiteName ?? t('common.white');

  const phaseLabelMap: Record<GameStageSummary['key'], string> = {
    opening: t('explain.overview.phaseOpening'),
    middlegame: t('explain.overview.phaseMiddlegame'),
    endgame: t('explain.overview.phaseEndgame'),
  };

  const stages: GameStageSummary[] = data.stages.map((st) => {
    const leadText = formatLeadLabel(st.endBlackScoreLead, loc);
    let narrativeZh: string;
    if (Math.abs(st.swing) >= OVERVIEW_THRESHOLDS.STAGE_SWING_MIN_WR) {
      narrativeZh = t(
        st.swing > 0 ? 'explain.overview.narrativeSwingBlack' : 'explain.overview.narrativeSwingWhite',
        { wr: st.endBlackWinratePct, lead: leadText },
      );
    } else if (st.key === 'opening') {
      narrativeZh = t('explain.overview.narrativeOpening', {
        wr: st.endBlackWinratePct,
        lead: leadText,
      });
    } else if (st.key === 'endgame') {
      narrativeZh = t('explain.overview.narrativeEndgame', {
        wr: st.endBlackWinratePct,
        lead: leadText,
      });
    } else {
      narrativeZh = t('explain.overview.narrativeMiddlegame', {
        wr: st.endBlackWinratePct,
        lead: leadText,
      });
    }
    if (st.peak && st.peak.estimatedPtLoss >= OVERVIEW_THRESHOLDS.STAGE_PEAK_MIN_PT_LOSS) {
      const peakSide = st.peak.mover === 1 ? t('common.blackStone') : t('common.whiteStone');
      narrativeZh += t('explain.overview.peakSuffix', {
        moveNum: st.peak.moveNum,
        side: peakSide,
        loss: st.peak.estimatedPtLoss.toFixed(1),
      });
    }

    return {
      key: st.key,
      labelZh: phaseLabelMap[st.key],
      rangeLabelZh: t('explain.overview.rangeLabel', { start: st.startMove, end: st.endMove }),
      startMove: st.startMove,
      endMove: st.endMove,
      startBlackWinratePct: st.startBlackWinratePct,
      endBlackWinratePct: st.endBlackWinratePct,
      startBlackScoreLead: st.startBlackScoreLead,
      endBlackScoreLead: st.endBlackScoreLead,
      ...(st.blackMistakes !== undefined ? { blackMistakes: st.blackMistakes } : {}),
      ...(st.whiteMistakes !== undefined ? { whiteMistakes: st.whiteMistakes } : {}),
      ...(st.peak
        ? {
            peakSwingMove: st.peak.moveNum,
            peakSwingPtLoss: +st.peak.estimatedPtLoss.toFixed(1),
          }
        : {}),
      narrativeZh,
    };
  });

  let headlineZh = t('explain.overview.headline', {
    total: data.totalMoves,
    lead: formatLeadLabel(data.endCurve.blackScoreLead, loc),
    wr: data.endCurve.blackWinratePct.toFixed(1),
  });
  if (data.turning) {
    const turnSide = data.turning.factSheet.mover === 'black' ? blackName : whiteName;
    headlineZh += t('explain.overview.headlineTurning', {
      moveNum: data.turning.moveNum,
      side: turnSide,
      loss: data.turning.ptLoss.toFixed(1),
    });
  }
  if (data.resultText) {
    headlineZh += t('explain.overview.headlineResult', { result: data.resultText });
  }
  headlineZh += loc === 'en' || loc === 'ko' ? '.' : '。';

  return {
    blackName,
    whiteName,
    komi: data.komi,
    totalMoves: data.totalMoves,
    ...(data.resultText ? { resultText: data.resultText } : {}),
    reviewTarget: data.reviewTarget,
    headlineZh,
    stages,
    ...(data.blackMistakeStats ? { blackMistakeStats: data.blackMistakeStats } : {}),
    ...(data.whiteMistakeStats ? { whiteMistakeStats: data.whiteMistakeStats } : {}),
    habitSummaryZh: data.habits
      .slice(0, 2)
      .map((h) => renderHabit(h, loc))
      .join('；'),
  };
}

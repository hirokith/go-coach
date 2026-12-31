/**
 * 未配置 `OPENAI_API_KEY` 时的零打扰本地棋理合成讲解器
 *
 * 直接基于浏览器本地 KataGo b18 产出的 `MoveFactSheet`、`KeyMoments` 与 `BoardSelectionContext`
 * 生成自然中文简评与棋盘动态摆图指令 (`BoardDemoInstruction`)，绝不反复弹出配置报错刷屏。
 */
import type { AppLocale } from '../shared/i18n';
import { formatRulesetNameForLocale } from '../shared/i18n';
import type { ClientToServerMessage } from '../shared/protocol';
import { type BoardDemoInstruction, formatRefutationClauseZh } from '../shared/types';
import { getWorkerT } from './i18n';

export function buildLocalFallbackCoachReply(
  msg: Extract<ClientToServerMessage, { type: 'ask_coach' }>,
  playerNameRaw?: string,
  localeOverride?: AppLocale,
): { text: string; demo?: BoardDemoInstruction } {
  const locale: AppLocale = localeOverride ?? msg.locale ?? 'zh-CN';
  const t = getWorkerT(locale);
  const playerName = (playerNameRaw ?? '').trim() || t('common.characters.hikaruShort');
  const ruleSuffix =
    msg.ruleset && typeof msg.komi === 'number'
      ? `\n${t('fallbackCoach.summaryRuleTag', {
          ruleset: formatRulesetNameForLocale(msg.ruleset, locale),
          komi: msg.komi,
        })}`
      : '';
  // 1. 棋盘手指圈选 / 候选点提问
  if (msg.boardSelection) {
    const sel = msg.boardSelection;
    if (sel.kind === 'single_empty' && sel.candidateMoveFact) {
      const cf = sel.candidateMoveFact;
      const gradeLabel =
        locale === 'zh-CN' && cf.gradeLabelZh ? cf.gradeLabelZh : t(`grades.${cf.grade}`);
      const notes = cf.tacticalNotesZh.length > 0 ? `${cf.tacticalNotesZh.join('；')}。` : '';
      const pvText =
        cf.playedPv.length > 0
          ? t('fallbackCoach.singlePv', { pv: cf.playedPv.slice(0, 4).join(' → ') })
          : '';
      if (cf.grade === 'best' || cf.grade === 'good') {
        return {
          text: `${t(cf.grade === 'best' ? 'fallbackCoach.singleBest' : 'fallbackCoach.singleGood', {
            name: playerName,
            coord: cf.playedCoord,
            grade: gradeLabel,
            notes,
            pv: pvText,
          })}${ruleSuffix}`,
          demo: {
            fromNodeId: msg.nodeId,
            moves: [cf.playedCoord, ...cf.playedPv.slice(0, 3)],
            highlights: [
              {
                coord: cf.playedCoord,
                tone: 'good',
                label: cf.grade === 'best' ? t('fallbackCoach.hlBest') : t('fallbackCoach.hlGood'),
              },
            ],
          },
        };
      }
      return {
        text: `${t('fallbackCoach.singleBad', {
          name: playerName,
          coord: cf.playedCoord,
          grade: gradeLabel,
          loss: cf.ptLoss,
          notes,
          best: cf.bestCoord,
        })}${ruleSuffix}`,
        demo: {
          fromNodeId: msg.nodeId,
          moves: cf.bestPv.slice(0, 4),
          highlights: [
            { coord: cf.bestCoord, tone: 'good', label: t('fallbackCoach.hlRec') },
            { coord: cf.playedCoord, tone: 'bad', label: t('fallbackCoach.hlSlow') },
          ],
        },
      };
    }

    const parts: string[] = [t('fallbackCoach.selectionHeader', { summary: sel.summaryZh })];
    if (sel.chains.length > 0) {
      for (const ch of sel.chains.slice(0, 4)) {
        const colLabel = ch.color === 'black' ? t('common.blackStone') : t('common.whiteStone');
        if (ch.inAtari) {
          parts.push(
            t('fallbackCoach.chainAtari', {
              coord: ch.repCoord,
              color: colLabel,
              count: ch.stoneCount,
            }),
          );
        } else {
          parts.push(
            t('fallbackCoach.chainLiberties', {
              coord: ch.repCoord,
              color: colLabel,
              count: ch.stoneCount,
              libs: ch.liberties,
              survival: ch.survivalZh
                ? t('fallbackCoach.survivalSuffix', { status: ch.survivalZh })
                : '',
            }),
          );
        }
      }
    }

    const inAreaBest = sel.localBestMoves?.find((m) => m.inSelection);
    const globalBest = sel.localBestMoves?.[0];
    let demo: BoardDemoInstruction | undefined;

    if (inAreaBest) {
      parts.push(
        t('fallbackCoach.localBest', {
          coord: inAreaBest.coord,
          pv:
            inAreaBest.pv.length > 0
              ? t('fallbackCoach.pvSuffix', {
                  pv: [inAreaBest.coord, ...inAreaBest.pv.slice(0, 3)].join(' → '),
                })
              : '',
        }),
      );
      demo = {
        fromNodeId: msg.nodeId,
        moves: [inAreaBest.coord, ...inAreaBest.pv.slice(0, 3)],
        highlights: [{ coord: inAreaBest.coord, tone: 'good', label: t('fallbackCoach.hlKey') }],
      };
    } else if (globalBest) {
      parts.push(t('fallbackCoach.globalBest', { coord: globalBest.coord }));
      demo = {
        fromNodeId: msg.nodeId,
        moves: [globalBest.coord, ...globalBest.pv.slice(0, 2)],
        highlights: [{ coord: globalBest.coord, tone: 'good', label: t('fallbackCoach.hlBig') }],
      };
    }

    return { text: `${parts.join('\n')}${ruleSuffix}`, ...(demo ? { demo } : {}) };
  }

  // 2. 赛后整盘关键手复盘（三段式深度棋理报告）
  if (msg.mode === 'game_summary') {
    const kms = msg.keyMoments ?? [];
    const overview = msg.gameOverview;
    const phaseLabelMap: Record<'opening' | 'middlegame' | 'endgame', string> = {
      opening: t('phases.opening'),
      middlegame: t('phases.middlegame'),
      endgame: t('phases.endgame'),
    };

    if (kms.length === 0 && !overview) {
      return {
        text: `${t('fallbackCoach.summaryPerfect', { name: playerName })}${ruleSuffix}`,
      };
    }

    if (locale !== 'zh-CN') {
      const lines: string[] = [];
      if (overview?.headlineZh) lines.push(overview.headlineZh);
      for (const km of kms) {
        const f = km.factSheet;
        lines.push(
          `• ${t('common.moveNumber', { n: km.moveNum })} (${phaseLabelMap[f.phase]} · ${t(`grades.${f.grade}`)}): ${km.playedCoord} (-${km.ptLoss}) → ${km.bestCoord}`,
        );
      }
      const first = kms[0];
      return {
        text: `${lines.join('\n')}${ruleSuffix}`,
        ...(first
          ? {
              demo: {
                fromNodeId: first.factSheet.beforeNodeId ?? first.nodeId,
                moves: first.factSheet.bestPv.slice(0, 4),
                highlights: [
                  { coord: first.bestCoord, tone: 'good', label: t('fallbackCoach.hlBetter') },
                  { coord: first.playedCoord, tone: 'bad', label: t('fallbackCoach.hlActual') },
                ],
              },
            }
          : {}),
      };
    }

    const sections: string[] = [];

    if (overview) {
      const stageLines = overview.stages.map(
        (st) => `• ${st.labelZh}（${st.rangeLabelZh}）：${st.narrativeZh}。`,
      );
      const bStat = overview.blackMistakeStats;
      const wStat = overview.whiteMistakeStats;
      const statParts: string[] = [];
      if (bStat) {
        statParts.push(
          `黑方 缓手 ${bStat.inaccuracies} / 失误 ${bStat.mistakes} / 恶手 ${bStat.blunders}`,
        );
      }
      if (wStat) {
        statParts.push(
          `白方 缓手 ${wStat.inaccuracies} / 失误 ${wStat.mistakes} / 恶手 ${wStat.blunders}`,
        );
      }
      const statLine = statParts.length > 0 ? `失误分布：${statParts.join('；')}。` : '';
      sections.push(
        [`【全局形势脉络】`, overview.headlineZh, ...stageLines, ...(statLine ? [statLine] : [])].join('\n'),
      );
    }

    if (kms.length === 0) {
      sections.push('【关键转折】\n全谱未检测到明显大恶手，双方攻防节奏较为紧凑稳健。');
    } else {
      const detailLines = [`【关键转折深度拆解】（共 ${kms.length} 处核心节点，点击手数可在棋盘逐帧对照）`];
      for (const km of kms) {
        const f = km.factSheet;
        const moverZh = f.mover === 'black' ? '黑' : '白';
        const phaseZh = phaseLabelMap[f.phase];
        const tag = km.isTurningPoint ? '【全场胜负处】' : `【${phaseZh}${f.gradeLabelZh}】`;
        const cause =
          f.rootCauseZh ??
          f.tacticalNotesZh[0] ??
          (f.refutation ? `给了对手在 ${f.refutation.replyCoord} 反击的机会` : '行棋方向偏缓');
        const refutPart = f.refutation
          ? (() => {
              const r = f.refutation;
              const body = formatRefutationClauseZh(r, '可紧接着');
              const pvSuffix =
                r.pv.length > 1
                  ? body.includes('（')
                    ? `，后续参考 ${r.pv.slice(0, 3).join(' → ')}`
                    : `（后续参考 ${r.pv.slice(0, 3).join(' → ')}）`
                  : '';
              return ` 对手惩罚：${body}${pvSuffix}。`;
            })()
          : '';
        const bestWhy =
          f.bestMoveNotesZh && f.bestMoveNotesZh.length > 0
            ? `，${f.bestMoveNotesZh.join('；')}`
            : '';
        const bestSeq = f.bestPv.length > 1 ? `，参考次序 ${f.bestPv.slice(0, 3).join(' → ')}` : '';
        detailLines.push(
          `• 第 ${km.moveNum} 手${tag}（${moverZh}）实战 ${km.playedCoord}（-${km.ptLoss}目${
            f.wrLossPct >= 5 ? `，胜率下滑约 ${f.wrLossPct}%` : ''
          }）\n  病因：${cause}。${refutPart}\n  正解：宜改走 ${km.bestCoord}${bestWhy}${bestSeq}。`,
        );
      }
      sections.push(detailLines.join('\n'));
    }

    if (overview?.habitSummaryZh) {
      sections.push(`【棋风诊断与下局锦囊】\n${overview.habitSummaryZh}。`);
    }

    const first = kms[0];
    return {
      text: sections.join('\n\n'),
      ...(first
        ? {
            demo: {
              fromNodeId: first.factSheet.beforeNodeId ?? first.nodeId,
              moves: first.factSheet.bestPv.slice(0, 4),
              highlights: [
                { coord: first.bestCoord, tone: 'good', label: '正解' },
                { coord: first.playedCoord, tone: 'bad', label: '实战' },
              ],
            },
          }
        : {}),
    };
  }

  // 3. 单手棋理点评
  if (msg.factSheet) {
    const f = msg.factSheet;
    const gradeLabel =
      locale === 'zh-CN' && f.gradeLabelZh ? f.gradeLabelZh : t(`grades.${f.grade}`);
    const notes = f.tacticalNotesZh.length > 0 ? `${f.tacticalNotesZh.slice(0, 2).join('；')}。` : '';
    const area =
      locale === 'zh-CN' && f.areaPurpose
        ? `这步棋在${f.areaPurpose.regionZh}起到“${f.areaPurpose.kindZh}”作用（约 +${f.areaPurpose.gainPts} 目）。`
        : '';

    if (f.grade === 'best') {
      return {
        text: `${t('fallbackCoach.moveBest', {
          name: playerName,
          n: f.moveNum,
          coord: f.playedCoord,
          grade: gradeLabel,
          notes,
        })}${area}${ruleSuffix}`,
      };
    }

    if (f.grade === 'good') {
      return {
        text: `${t('fallbackCoach.moveGood', {
          name: playerName,
          n: f.moveNum,
          coord: f.playedCoord,
          grade: gradeLabel,
          notes,
        })}${area}${ruleSuffix}`,
      };
    }

    const rootCause = locale === 'zh-CN' && f.rootCauseZh ? `${f.rootCauseZh}。` : notes;
    const refut =
      locale === 'zh-CN' && f.refutation
        ? `实战走后${formatRefutationClauseZh(f.refutation, '对手可紧接着')}。`
        : '';
    const bestWhy =
      locale === 'zh-CN' && f.bestMoveNotesZh && f.bestMoveNotesZh.length > 0
        ? `（${f.bestMoveNotesZh.join('，')}）`
        : '';
    return {
      text: `${t('fallbackCoach.moveBad', {
        name: playerName,
        n: f.moveNum,
        coord: f.playedCoord,
        grade: gradeLabel,
        loss: f.ptLoss,
        notes: `${rootCause}${refut}`,
        best: `${f.bestCoord}${bestWhy}`,
      })}${ruleSuffix}`,
      demo: {
        fromNodeId: f.beforeNodeId ?? msg.nodeId,
        moves: f.bestPv.slice(0, 4),
        highlights: [
          { coord: f.bestCoord, tone: 'good', label: t('fallbackCoach.hlBetter') },
          { coord: f.playedCoord, tone: 'bad', label: t('fallbackCoach.hlActual') },
        ],
      },
    };
  }

  // 4. 纯自由文字提问（无圈选且未配 API Key）：仅在用户主动发问时温和说明一次
  return {
    text: `${t('fallbackCoach.freeLocalHint')}${ruleSuffix}`,
  };
}

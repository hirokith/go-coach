/**
 * 未配置 `OPENAI_API_KEY` 时的零打扰本地棋理合成讲解器
 *
 * 直接基于浏览器本地 KataGo b18 产出的 `MoveFactSheet`、`KeyMoments` 与 `BoardSelectionContext`
 * 生成自然中文简评与棋盘动态摆图指令 (`BoardDemoInstruction`)，绝不反复弹出配置报错刷屏。
 */
import type { ClientToServerMessage } from '../shared/protocol';
import { type BoardDemoInstruction, formatRefutationClauseZh } from '../shared/types';

export function buildLocalFallbackCoachReply(
  msg: Extract<ClientToServerMessage, { type: 'ask_coach' }>,
  playerNameRaw?: string,
): { text: string; demo?: BoardDemoInstruction } {
  const playerName = (playerNameRaw ?? '').trim() || '小光';
  // 1. 棋盘手指圈选 / 候选点提问
  if (msg.boardSelection) {
    const sel = msg.boardSelection;
    if (sel.kind === 'single_empty' && sel.candidateMoveFact) {
      const cf = sel.candidateMoveFact;
      const notes = cf.tacticalNotesZh.length > 0 ? `${cf.tacticalNotesZh.join('；')}。` : '';
      if (cf.grade === 'best' || cf.grade === 'good') {
        const openingText =
          cf.grade === 'best'
            ? `${playerName}，你选的 ${cf.playedCoord} 正是${cf.gradeLabelZh}！`
            : `${playerName}，你选的 ${cf.playedCoord} 下法较为${cf.gradeLabelZh}。`;
        return {
          text: `${openingText}${notes}${
            cf.playedPv.length > 0 ? `后续预期应对大致为：${cf.playedPv.slice(0, 4).join(' → ')}。` : ''
          }`,
          demo: {
            fromNodeId: msg.nodeId,
            moves: [cf.playedCoord, ...cf.playedPv.slice(0, 3)],
            highlights: [
              { coord: cf.playedCoord, tone: 'good', label: cf.grade === 'best' ? '最佳' : '稳健' },
            ],
          },
        };
      }
      return {
        text: `${playerName}，如果下一步走 ${cf.playedCoord}，评估为“${cf.gradeLabelZh}”（约亏 ${cf.ptLoss} 目）。${notes}相比之下，佐为更推荐下在 ${cf.bestCoord}，已在棋盘上为你标出绿圈变化。`,
        demo: {
          fromNodeId: msg.nodeId,
          moves: cf.bestPv.slice(0, 4),
          highlights: [
            { coord: cf.bestCoord, tone: 'good', label: '推荐' },
            { coord: cf.playedCoord, tone: 'bad', label: '偏缓' },
          ],
        },
      };
    }

    const parts: string[] = [`【${sel.summaryZh} 读盘分析】`];
    if (sel.chains.length > 0) {
      for (const ch of sel.chains.slice(0, 4)) {
        const colZh = ch.color === 'black' ? '黑棋' : '白棋';
        const statusZh = ch.inAtari
          ? '正处于被打吃状态（仅剩1气！）'
          : `当前 ${ch.liberties} 口气${ch.survivalZh ? `，引擎判定“${ch.survivalZh}”` : ''}`;
        parts.push(`• ${ch.repCoord} 一带${colZh}（${ch.stoneCount}子）：${statusZh}。`);
      }
    }

    const inAreaBest = sel.localBestMoves?.find((m) => m.inSelection);
    const globalBest = sel.localBestMoves?.[0];
    let demo: BoardDemoInstruction | undefined;

    if (inAreaBest) {
      parts.push(
        `局部关键选点建议关注 ${inAreaBest.coord}${
          inAreaBest.pv.length > 0 ? `（后续变化：${[inAreaBest.coord, ...inAreaBest.pv.slice(0, 3)].join(' → ')}）` : ''
        }。`,
      );
      demo = {
        fromNodeId: msg.nodeId,
        moves: [inAreaBest.coord, ...inAreaBest.pv.slice(0, 3)],
        highlights: [{ coord: inAreaBest.coord, tone: 'good', label: '急所' }],
      };
    } else if (globalBest) {
      parts.push(
        `这片区域暂时不急于动手，当前全局最大要点在 ${globalBest.coord}。`,
      );
      demo = {
        fromNodeId: msg.nodeId,
        moves: [globalBest.coord, ...globalBest.pv.slice(0, 2)],
        highlights: [{ coord: globalBest.coord, tone: 'good', label: '大场' }],
      };
    }

    return { text: parts.join('\n'), ...(demo ? { demo } : {}) };
  }

  // 2. 赛后整盘关键手复盘（三段式深度棋理报告）
  if (msg.mode === 'game_summary') {
    const kms = msg.keyMoments ?? [];
    const overview = msg.gameOverview;
    const phaseLabelMap: Record<'opening' | 'middlegame' | 'endgame', string> = {
      opening: '布局',
      middlegame: '中盘',
      endgame: '官子',
    };

    if (kms.length === 0 && !overview) {
      return {
        text: `${playerName}，这盘棋你的发挥非常稳健，没有检测到明显的失误手！继续保持对大场和棋形连接的敏锐度。`,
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
    const notes = f.tacticalNotesZh.length > 0 ? `${f.tacticalNotesZh.slice(0, 2).join('；')}。` : '';
    const area = f.areaPurpose
      ? `这步棋在${f.areaPurpose.regionZh}起到“${f.areaPurpose.kindZh}”作用（约 +${f.areaPurpose.gainPts} 目）。`
      : '';

    if (f.grade === 'best') {
      return {
        text: `${playerName}，第 ${f.moveNum} 手 (${f.playedCoord}) 下得非常精准，属于${f.gradeLabelZh}！${notes}${area}`,
      };
    }

    if (f.grade === 'good') {
      return {
        text: `${playerName}，第 ${f.moveNum} 手 (${f.playedCoord}) 行棋较为${f.gradeLabelZh}。${notes}${area}`,
      };
    }

    const rootCause = f.rootCauseZh ? `${f.rootCauseZh}。` : notes;
    const refut = f.refutation
      ? `实战走后${formatRefutationClauseZh(f.refutation, '对手可紧接着')}。`
      : '';
    const bestWhy =
      f.bestMoveNotesZh && f.bestMoveNotesZh.length > 0
        ? `（${f.bestMoveNotesZh.join('，')}）`
        : '';
    return {
      text: `${playerName}，第 ${f.moveNum} 手 (${f.playedCoord}) 属于${f.gradeLabelZh}（约亏损 ${f.ptLoss} 目）。${rootCause}${refut}佐为更推荐下在 ${f.bestCoord}${bestWhy}，已在棋盘上标出推荐选点与后续变化。`,
      demo: {
        fromNodeId: f.beforeNodeId ?? msg.nodeId,
        moves: f.bestPv.slice(0, 4),
        highlights: [
          { coord: f.bestCoord, tone: 'good', label: '好点' },
          { coord: f.playedCoord, tone: 'bad', label: '实战' },
        ],
      },
    };
  }

  // 4. 纯自由文字提问（无圈选且未配 API Key）：仅在用户主动发问时温和说明一次
  return {
    text: '当前处于本地 KataGo 棋理简评模式（可用“圈选”直接在棋盘画圈看局部死活与推荐选点，或点“请老师讲这手”）。如需开启自然语言深度多轮追问，在 `.dev.vars` 中填入 `OPENAI_API_KEY` 即可。',
  };
}

/**
 * 极简少儿友好“围棋老师”对话与错手重练卡片
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatMessageRecord } from '../../shared/protocol';
import type { BoardDemoInstruction, KeyMomentItem, MoveFactSheet } from '../../shared/types';

export interface CoachPanelProps {
  connected: boolean;
  messages: ChatMessageRecord[];
  latestFact: MoveFactSheet | null;
  keyMoments: KeyMomentItem[];
  drillActive: boolean;
  drillFeedback: string | null;
  analyzingMove: boolean;
  runningToolLabel: string | null;
  speechSupported: boolean;
  autoSpeak: boolean;
  speakingId: string | null;
  onToggleAutoSpeak: () => void;
  onSpeakMessage: (msg: ChatMessageRecord) => void;
  onStopSpeaking: () => void;
  onStartDrill: () => void;
  onAskMoveWhy: () => void;
  onRequestGameSummary: () => void;
  onJumpToNode: (nodeId: string, demo?: BoardDemoInstruction) => void;
  onSendQuestion: (question: string) => void;
}

const GRADE_PILL_STYLE: Record<MoveFactSheet['grade'], string> = {
  best: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  good: 'bg-sky-50 text-sky-700 ring-sky-200',
  inaccuracy: 'bg-amber-50 text-amber-700 ring-amber-200',
  mistake: 'bg-orange-50 text-orange-700 ring-orange-200',
  blunder: 'bg-rose-50 text-rose-700 ring-rose-200',
};

export const CoachPanel: React.FC<CoachPanelProps> = ({
  connected,
  messages,
  latestFact,
  keyMoments,
  drillActive,
  drillFeedback,
  analyzingMove,
  runningToolLabel,
  speechSupported,
  autoSpeak,
  speakingId,
  onToggleAutoSpeak,
  onSpeakMessage,
  onStopSpeaking,
  onStartDrill,
  onAskMoveWhy,
  onRequestGameSummary,
  onJumpToNode,
  onSendQuestion,
}) => {
  const [questionText, setQuestionText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, runningToolLabel]);

  const submitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionText.trim();
    if (!q) return;
    setQuestionText('');
    onSendQuestion(q);
  };

  const isMistake =
    latestFact &&
    (latestFact.grade === 'inaccuracy' ||
      latestFact.grade === 'mistake' ||
      latestFact.grade === 'blunder');

  return (
    <aside className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs">
      {/* 顶栏 */}
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <span
            className={[
              'h-2 w-2 rounded-full',
              connected ? 'bg-emerald-500' : 'bg-amber-400',
            ].join(' ')}
            title={connected ? '云端教练已连接' : '本地离线模式'}
          />
          <h2 className="text-sm font-semibold text-stone-900">围棋老师</h2>
          {analyzingMove && (
            <span className="text-xs text-stone-400">正在读盘...</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {speechSupported && (
            <button
              type="button"
              onClick={onToggleAutoSpeak}
              className={[
                'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                autoSpeak
                  ? 'bg-stone-900 text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200',
              ].join(' ')}
              title="切换老师评语自动语音朗读"
            >
              {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span>{autoSpeak ? '朗读开' : '静音'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRequestGameSummary}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200/80 transition hover:bg-amber-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>整盘复盘</span>
          </button>
        </div>
      </div>

      {/* 当前手速览与“先自己重找好点” */}
      {latestFact && (
        <div className="border-b border-stone-100 bg-stone-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-stone-500">
                第 {latestFact.moveNum} 手 ({latestFact.playedCoord})
              </span>
              <span
                className={[
                  'rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1',
                  GRADE_PILL_STYLE[latestFact.grade],
                ].join(' ')}
              >
                {latestFact.gradeLabelZh}
                {latestFact.ptLoss >= 1 ? ` · -${latestFact.ptLoss}目` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {isMistake && !drillActive && (
                <button
                  type="button"
                  onClick={onStartDrill}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>重下一遍</span>
                </button>
              )}
              <button
                type="button"
                onClick={onAskMoveWhy}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 transition hover:bg-stone-100"
              >
                请老师讲这手
              </button>
            </div>
          </div>

          {/* 隐藏剧透模式 vs 正常提示 */}
          {drillActive ? (
            <p className="mt-2 text-xs font-medium text-emerald-700">
              {drillFeedback ?? '已退回落子前局面并隐藏答案，请在棋盘上找找看更好的选点！'}
            </p>
          ) : (
            latestFact.tacticalNotesZh.length > 0 && (
              <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                {latestFact.tacticalNotesZh.slice(0, 2).join('；')}。
              </p>
            )
          )}
        </div>
      )}

      {/* 赛后三大关键手快捷条 */}
      {keyMoments.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-stone-100 px-4 py-2">
          <span className="shrink-0 text-[11px] font-medium text-stone-400">关键手:</span>
          {keyMoments.map((km) => (
            <button
              key={km.nodeId}
              type="button"
              onClick={() =>
                onJumpToNode(km.nodeId, {
                  fromNodeId: km.nodeId,
                  moves: km.factSheet.bestPv.slice(0, 3),
                  highlights: [{ coord: km.bestCoord, tone: 'good', label: '正解' }],
                })
              }
              className={[
                'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium transition',
                km.isTurningPoint
                  ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200',
              ].join(' ')}
            >
              第{km.moveNum}手 {km.isTurningPoint ? '· 胜负处' : `(-${km.ptLoss}目)`}
            </button>
          ))}
        </div>
      )}

      {/* 对话消息流 */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <p className="text-sm font-medium text-stone-600">落子开始对局，老师会在关键处为你支招</p>
            <p className="mt-1 max-w-[240px] text-xs text-stone-400">
              遇到不明白的棋形，随时在下方输入“如果我走 Q16 呢？”让老师推演给你看
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isUser = m.role === 'user';
            const isSpeaking = speakingId === m.id;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  onClick={() => m.nodeId && onJumpToNode(m.nodeId, m.demo)}
                  className={[
                    'max-w-[92%] cursor-pointer rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed transition',
                    isUser
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100/90 text-stone-800 hover:bg-stone-100',
                  ].join(' ')}
                >
                  <div className="mb-1 flex items-center justify-between gap-3 text-[11px] opacity-65">
                    <span>{isUser ? '提问' : '围棋老师'} · 第 {m.moveNum} 手</span>
                    {!isUser && speechSupported && m.content && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSpeaking) onStopSpeaking();
                          else onSpeakMessage(m);
                        }}
                        className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-black/5"
                      >
                        {isSpeaking ? (
                          <>
                            <Square className="h-3 w-3" /> 停止
                          </>
                        ) : (
                          <>
                            <Play className="h-3 w-3" /> 朗读
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <div className="whitespace-pre-wrap">
                    {m.content || (m.status === 'streaming' ? '正在思考...' : '')}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {runningToolLabel && (
          <div className="inline-flex items-center gap-2 rounded-xl bg-sky-50 px-3 py-2 text-xs font-medium text-sky-700">
            <span className="h-2 w-2 animate-ping rounded-full bg-sky-500" />
            <span>{runningToolLabel}</span>
          </div>
        )}
      </div>

      {/* 追问输入框 */}
      <form onSubmit={submitQuestion} className="border-t border-stone-100 p-3">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
            placeholder="问问老师，例如：我先在 C5 冲断可以吗？"
            className="min-h-10 flex-1 rounded-xl border border-stone-200 bg-stone-50 px-3.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-stone-400 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!questionText.trim()}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-stone-900 text-white transition hover:bg-stone-800 disabled:opacity-35"
            aria-label="发送问题"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
};

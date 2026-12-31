import type { AppLocale } from './i18n';
import type { GoRuleset } from './rules';
import type {
  BoardDemoInstruction,
  BoardSelectionContext,
  GameReviewOverview,
  KeyMomentItem,
  MoveFactSheet,
  OpponentMode,
  PlayerColor,
  PlayerProfileState,
} from './types';

export type ChatMessageStatus = 'streaming' | 'waiting_client_tool' | 'done' | 'error';

export interface ChatMessageRecord {
  id: string;
  gameId: string;
  nodeId: string;
  moveNum: number;
  role: 'user' | 'assistant';
  content: string;
  status: ChatMessageStatus;
  demo?: BoardDemoInstruction;
  createdAt: number;
}

export type CoachTriggerMode = 'move_review' | 'game_summary' | 'free_question';

export type ClientToServerMessage =
  | {
      type: 'sync_game';
      gameId: string;
      title?: string;
      sgf: string;
      playerColor: PlayerColor;
      opponentMode?: OpponentMode;
      currentKyu: number;
    }
  | {
      type: 'ask_coach';
      requestId: string;
      mode: CoachTriggerMode;
      nodeId: string;
      moveNum: number;
      autoTriggered?: boolean;
      switchedBranch?: boolean;
      factSheet?: MoveFactSheet;
      keyMoments?: KeyMomentItem[];
      gameOverview?: GameReviewOverview;
      question?: string;
      displayQuestion?: string;
      playerDisplayName?: string;
      boardSelection?: BoardSelectionContext;
      locale?: AppLocale;
      ruleset?: GoRuleset;
      komi?: number;
      handicap?: number;
      handicapBonus?: number;
    }
  | {
      type: 'tool_result';
      callId: string;
      output: unknown;
    }
  | {
      type: 'record_game_result';
      outcome: 'win' | 'loss' | 'draw';
      margin?: number;
      mistakeTags?: string[];
    };

export type ClientToolCallPayload =
  | {
      name: 'analyze_variation';
      args: {
        fromNodeId: string;
        moves: string[];
        reason?: string;
      };
    }
  | {
      name: 'demonstrate_on_board';
      args: BoardDemoInstruction;
    };

export type ServerToClientMessage =
  | {
      type: 'session_state';
      gameId: string;
      sgf: string;
      playerColor: PlayerColor;
      opponentMode?: OpponentMode;
      profile: PlayerProfileState;
      messages: ChatMessageRecord[];
      llmConfigured: boolean;
      aiAccessDenied?: boolean;
    }
  | {
      type: 'profile_updated';
      profile: PlayerProfileState;
      levelStep: 'up' | 'down' | 'same' | 'top' | 'bottom';
    }
  | {
      type: 'message_start';
      message: ChatMessageRecord;
    }
  | {
      type: 'message_delta';
      messageId: string;
      delta: string;
    }
  | {
      type: 'message_done';
      messageId: string;
      content: string;
      demo?: BoardDemoInstruction;
    }
  | {
      type: 'message_error';
      messageId?: string;
      error: string;
      insufficientCredits?: boolean;
    }
  | {
      type: 'credits_updated';
      available: number;
      isUnlimited: boolean;
    }
  | {
      type: 'client_tool_call';
      callId: string;
      messageId: string;
      tool: ClientToolCallPayload;
    };

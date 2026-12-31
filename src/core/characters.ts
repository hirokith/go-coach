/**
 * 《棋魂》角色视觉资产与席位元信息模块
 *
 * - 人机指导棋（opponentMode === 'ai'）：近藤光（你）vs 藤原佐为（AI 指导棋）
 * - 双人博弈（opponentMode === 'human'）：保留传统黑方 / 白方木质碁笥席位
 */
import hikaruAvatarUrl from '../assets/characters/hikaru-avatar.webp';
import saiAvatarUrl from '../assets/characters/sai-avatar.webp';
import saiSpiritUrl from '../assets/characters/sai-spirit.webp';
import { formatStandardRankForLocale, type AppLocale } from '../../shared/i18n';
import {
  type OpponentMode,
  type PlayerColor,
} from '../../shared/types';
import { LOCALE_MESSAGES } from '../../shared/locales';
import { getActiveLocale } from '../i18n';
import { BLACK, type StoneNumColor } from './board19';

export type CharacterId = 'hikaru' | 'sai';

export interface CharacterMeta {
  id: CharacterId;
  nameZh: string;
  shortNameZh: string;
  avatarUrl: string;
}

export interface SeatCharacterMeta {
  character?: CharacterId;
  label: string;
  compactLabel: string;
}

export const HIKARU_CHARACTER: CharacterMeta = {
  id: 'hikaru',
  nameZh: '近藤光',
  shortNameZh: '小光',
  avatarUrl: hikaruAvatarUrl,
};

export const SAI_CHARACTER: CharacterMeta = {
  id: 'sai',
  nameZh: '藤原佐为',
  shortNameZh: '佐为',
  avatarUrl: saiAvatarUrl,
};

export const SAI_SPIRIT_URL = saiSpiritUrl;

export const CHARACTER_MAP: Record<CharacterId, CharacterMeta> = {
  hikaru: HIKARU_CHARACTER,
  sai: SAI_CHARACTER,
};

/**
 * 获取棋盘对峙席位的人物与文案元信息（未自定义昵称时按语言切换默认角色名）
 */
export function getSeatCharacterMeta(args: {
  color: StoneNumColor;
  opponentMode: OpponentMode;
  playerColor: PlayerColor;
  playerDisplayName?: string;
  locale?: AppLocale;
}): SeatCharacterMeta {
  const { color, opponentMode, playerColor, playerDisplayName } = args;
  const locale = args.locale ?? getActiveLocale();
  const msg = LOCALE_MESSAGES[locale].common;
  const isBlack = color === BLACK;

  if (opponentMode === 'human') {
    const label = isBlack ? msg.black : msg.white;
    return { label, compactLabel: label };
  }

  const isPlayerSeat =
    (playerColor === 'black' && isBlack) || (playerColor === 'white' && !isBlack);

  if (isPlayerSeat) {
    const label = (playerDisplayName ?? '').trim() || msg.characters.hikaru;
    return {
      character: 'hikaru',
      label,
      compactLabel: label,
    };
  }

  return {
    character: 'sai',
    label: msg.characters.sai,
    compactLabel: msg.characters.saiShort,
  };
}

/**
 * 生成 SGF 导出时的黑白棋手名称
 */
export function getSgfPlayerNames(args: {
  opponentMode: OpponentMode;
  playerColor: PlayerColor;
  currentKyu: number;
  playerDisplayName?: string;
  locale?: AppLocale;
}): { blackName: string; whiteName: string } {
  const { opponentMode, playerColor, currentKyu, playerDisplayName } = args;
  const locale = args.locale ?? getActiveLocale();
  const msg = LOCALE_MESSAGES[locale].common;
  if (opponentMode === 'human') {
    return { blackName: msg.black, whiteName: msg.white };
  }
  const humanName = (playerDisplayName ?? '').trim() || msg.characters.hikaru;
  const saiName = `${msg.characters.sai} (${formatStandardRankForLocale(currentKyu, locale)})`;
  return {
    blackName: playerColor === 'black' ? humanName : saiName,
    whiteName: playerColor === 'white' ? humanName : saiName,
  };
}

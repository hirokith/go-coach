/**
 * 藤原佐为执扇灵体身形组件（SaiSpiritFigure）
 *
 * 三种漫画级视觉舞台：
 * - `rail_backdrop`：桌面端右侧整栏全高大背景，人物乌帽子、俊颜与合拢折扇轻点棋盘舒展于棋盘右侧与卡片上方，衣袂羽化沉入磨砂漆匣后方；
 * - `mobile_banner`：窄屏（< lg）卡片顶部高清漫画特写横幅；
 * - `empty_stage`：佐为对话抽屉欢迎空态高清立绘。
 */
import React from 'react';
import { SAI_CHARACTER, SAI_SPIRIT_URL } from '../core/characters';
import type { DrillSessionState } from '../core/drillSession';
import { DIRECTION_HINT_THRESHOLD } from '../core/progressiveHint19';
import type { TacticalOverlayModel } from '../core/tacticalOverlay19';

export type SaiSpiritVariant = 'rail_backdrop' | 'mobile_banner' | 'empty_stage';
export type SaiSpiritTone = 'hint' | 'reveal' | 'praise' | 'calm';

export function resolveDrillSaiTone(
  drillState: Pick<DrillSessionState, 'status' | 'wrongAttemptCount'>,
): SaiSpiritTone {
  if (drillState.status === 'solved') return 'praise';
  if (drillState.status === 'revealed') return 'reveal';
  if (drillState.wrongAttemptCount >= DIRECTION_HINT_THRESHOLD) return 'hint';
  return 'calm';
}

export function resolveTacticalSaiTone(
  source: TacticalOverlayModel['source'],
  isLiveMistakeReveal = false,
): SaiSpiritTone {
  if (source === 'hint') return 'hint';
  if (source === 'drill_solution' || isLiveMistakeReveal) return 'reveal';
  if (source === 'mistake_alert') return 'hint';
  return 'calm';
}

export interface SaiSpiritFigureProps {
  variant: SaiSpiritVariant;
  tone?: SaiSpiritTone;
  className?: string;
}

const TONE_GLOW: Record<SaiSpiritTone, string> = {
  hint: 'radial-gradient(ellipse 56% 52% at 58% 36%, rgba(255, 190, 96, 0.28) 0%, rgba(168, 128, 255, 0.16) 45%, transparent 100%)',
  reveal: 'radial-gradient(ellipse 56% 52% at 58% 36%, rgba(192, 132, 252, 0.3) 0%, rgba(255, 200, 112, 0.14) 45%, transparent 100%)',
  praise: 'radial-gradient(ellipse 56% 52% at 58% 36%, rgba(52, 211, 153, 0.26) 0%, rgba(255, 208, 122, 0.14) 45%, transparent 100%)',
  calm: 'radial-gradient(ellipse 56% 52% at 58% 36%, rgba(168, 128, 255, 0.24) 0%, rgba(255, 190, 96, 0.1) 48%, transparent 100%)',
};

const BANNER_BG: Record<SaiSpiritTone, string> = {
  hint: 'linear-gradient(115deg, rgba(255, 180, 84, 0.16) 0%, rgba(109, 40, 217, 0.18) 58%, rgba(20, 23, 31, 0.08) 100%)',
  reveal: 'linear-gradient(115deg, rgba(139, 92, 246, 0.22) 0%, rgba(255, 180, 84, 0.12) 58%, rgba(20, 23, 31, 0.08) 100%)',
  praise: 'linear-gradient(115deg, rgba(16, 185, 129, 0.2) 0%, rgba(255, 200, 112, 0.14) 60%, rgba(20, 23, 31, 0.08) 100%)',
  calm: 'linear-gradient(115deg, rgba(139, 92, 246, 0.16) 0%, rgba(255, 190, 96, 0.1) 60%, rgba(20, 23, 31, 0.08) 100%)',
};

export const SaiSpiritFigure: React.FC<SaiSpiritFigureProps> = ({
  variant,
  tone = 'calm',
  className = '',
}) => {
  if (variant === 'rail_backdrop') {
    return (
      <div
        data-sai-spirit="rail_backdrop"
        data-tone={tone}
        aria-hidden="true"
        className={[
          'go-sai-backdrop-reveal pointer-events-none absolute top-0 right-0 bottom-0 z-0 w-[500px] max-w-[44vw] select-none xl:w-[560px]',
          className,
        ].join(' ')}
      >
        {/* 宽域径向灵韵雾光（四面完全衰减至透明，零矩形边界） */}
        <div
          className="pointer-events-none absolute -top-10 -right-12 bottom-0 -left-16"
          style={{ background: TONE_GLOW[tone] }}
        />
        {/* 椭圆蒙版斜向漫画戏剧光束（绝不触碰任何矩形边框） */}
        <div className="go-sai-manga-beams pointer-events-none absolute inset-0 opacity-95" />
        {/* 超高清无界原版神韵佐为大立绘：完整保留乌帽子、俊颜、合拢折扇轻点棋盘与白狩衣，仅下摆平滑羽化沉入磨砂漆匣 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 bottom-0 flex items-start justify-end pr-0 xl:pr-1">
          <img
            src={SAI_SPIRIT_URL}
            alt={SAI_CHARACTER.nameZh}
            draggable={false}
            className="go-sai-backdrop-mask go-sai-backdrop-img h-[78%] max-h-[640px] w-auto object-contain object-top"
          />
        </div>
      </div>
    );
  }

  if (variant === 'mobile_banner') {
    return (
      <div
        data-sai-spirit="mobile_banner"
        data-tone={tone}
        aria-hidden="true"
        className={[
          'go-sai-appear pointer-events-none relative h-40 w-full overflow-hidden rounded-md border border-[var(--go-line)] sm:h-44 select-none',
          className,
        ].join(' ')}
        style={{ background: BANNER_BG[tone] }}
      >
        <div className="go-sai-manga-beams pointer-events-none absolute inset-0 opacity-90" />
        <div
          className="pointer-events-none absolute -inset-6"
          style={{ background: TONE_GLOW[tone] }}
        />
        <img
          src={SAI_SPIRIT_URL}
          alt={SAI_CHARACTER.nameZh}
          draggable={false}
          className="go-sai-figure-mask go-sai-figure-shadow relative h-full w-full py-1 object-contain object-center"
        />
      </div>
    );
  }

  return (
    <span
      data-sai-spirit="empty_stage"
      data-tone={tone}
      aria-hidden="true"
      className={[
        'go-sai-appear pointer-events-none relative inline-flex h-[236px] w-[184px] shrink-0 items-end justify-center select-none',
        className,
      ].join(' ')}
    >
      <span
        className="pointer-events-none absolute -inset-8 opacity-95"
        style={{ background: TONE_GLOW[tone] }}
      />
      <img
        src={SAI_SPIRIT_URL}
        alt={SAI_CHARACTER.nameZh}
        draggable={false}
        className="go-sai-figure-mask go-sai-figure-shadow relative h-full w-full object-contain object-bottom"
      />
    </span>
  );
};

import React from 'react';

export interface GoIconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * 弈灵专属「双子星枰 · 方胜棋眼」手绘器物灵印图标
 * 四象构图：左上实心黑玉云子（新月镂空高光）、右下温润白玉云子、左下正交棋枰星位、右上外方内圆天元棋眼印。
 */
export const YiLingSigilIcon: React.FC<GoIconProps> = ({ className = 'h-4 w-4', ...rest }) => (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
    className={className}
    {...rest}
  >
    {/* 左下：正交棋枰经纬角线与星位点（与双子保持 1.4+ 呼吸气隙） */}
    <path
      d="M 6 11.5 V 16.5 M 3.5 14 H 8.5"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      opacity="0.72"
    />
    <circle cx="6" cy="14" r="1.15" fill="currentColor" opacity="0.88" />

    {/* 左上：实心那智黑石 + 新月玉泽镂空高光 */}
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      d="M 6 2.15 A 3.85 3.85 0 1 1 5.999 2.15 Z M 3.55 5.65 Q 4.15 3.45 6.85 3.55 Q 4.85 4.35 3.55 5.65 Z"
    />

    {/* 右下：温润蛤贝白云子 */}
    <circle
      cx="14"
      cy="14"
      r="3.35"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.55"
    />
    <circle cx="12.85" cy="12.85" r="0.72" fill="currentColor" opacity="0.78" />

    {/* 右上：外方内圆「方胜天元棋眼」急所灵印 */}
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      d="M 14 2.25 L 17.75 6 L 14 9.75 L 10.25 6 Z M 14 4.7 A 1.3 1.3 0 1 0 14 7.3 A 1.3 1.3 0 1 0 14 4.7 Z"
    />
  </svg>
);

/**
 * 棋案视角切换双态器物图标：
 * - `tilted=true`：2.5D 近大远小透视微倾榧木棋桌（梯形棋面 + 收敛经纬线 + 立体厚木底座前立面）
 * - `tilted=false`：端正正俯视平面棋枰（正方外框 + 井字经纬线 + 交叉点实心云子）
 */
export const BoardPerspectiveIcon: React.FC<GoIconProps & { tilted?: boolean }> = ({
  tilted = false,
  className = 'h-4 w-4',
  ...rest
}) =>
  tilted ? (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} {...rest}>
      {/* 立体厚榧木底座前立面 */}
      <path
        d="M 2.3 12.4 V 15.1 C 2.3 15.65 2.75 16.1 3.3 16.1 H 16.7 C 17.25 16.1 17.7 15.65 17.7 15.1 V 12.4 Z"
        fill="currentColor"
        fillOpacity="0.34"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* 2.5D 近大远小透视梯形棋面 */}
      <path
        d="M 4.6 4.1 H 15.4 L 17.7 12.4 H 2.3 Z"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      {/* 透视收敛经纬棋格线 */}
      <path
        d="M 8.2 4.1 L 7.4 12.4 M 11.8 4.1 L 12.6 12.4 M 3.5 8.0 H 16.5"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.76"
      />
    </svg>
  ) : (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className} {...rest}>
      {/* 正俯视方正棋盘外框 */}
      <rect
        x="3"
        y="3"
        width="14"
        height="14"
        rx="2.2"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {/* 正交井字经纬线 */}
      <path
        d="M 7.7 3 V 17 M 12.3 3 V 17 M 3 7.7 H 17 M 3 12.3 H 17"
        stroke="currentColor"
        strokeWidth="1.05"
        opacity="0.68"
      />
      {/* 左上星位交点落子 */}
      <circle cx="7.7" cy="7.7" r="1.65" fill="currentColor" />
    </svg>
  );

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

import React, { useId } from 'react';

export interface BrandLogoIconProps {
  className?: string;
}

/**
 * 星弈（XingYi）品牌矢量图标（基于 Nano Banana 设计稿 1:1 矢量化）：
 * 榧木圆角棋盘 + 2×2 经纬线 + 黑白云子对峙 + 右上交点 AI“好点”翡翠金芒星标。
 */
export const BrandLogoIcon: React.FC<BrandLogoIconProps> = ({ className = 'h-7 w-7' }) => {
  const uid = useId().replace(/:/g, '');
  const kayaBgId = `kayaBg_${uid}`;
  const blackStoneId = `blackStone_${uid}`;
  const whiteStoneId = `whiteStone_${uid}`;
  const sparkHaloId = `sparkHalo_${uid}`;
  const goldStarId = `goldStar_${uid}`;
  const jadeCoreId = `jadeCore_${uid}`;
  const boardClipId = `boardClip_${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={kayaBgId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E7C37D" />
          <stop offset="52%" stopColor="#D7AA60" />
          <stop offset="100%" stopColor="#BF8B40" />
        </linearGradient>
        <radialGradient id={blackStoneId} cx="34%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#6E6E6E" />
          <stop offset="34%" stopColor="#2A2A2A" />
          <stop offset="100%" stopColor="#0A0A0A" />
        </radialGradient>
        <radialGradient id={whiteStoneId} cx="34%" cy="28%" r="76%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="58%" stopColor="#F4F1EA" />
          <stop offset="100%" stopColor="#CCC4B5" />
        </radialGradient>
        <radialGradient id={sparkHaloId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.72" />
          <stop offset="55%" stopColor="#FACC15" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#FACC15" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={goldStarId} x1="34" y1="12" x2="52" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="48%" stopColor="#FACC15" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
        <linearGradient id={jadeCoreId} x1="38" y1="16" x2="48" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <clipPath id={boardClipId}>
          <rect x="2" y="2" width="60" height="60" rx="14.5" />
        </clipPath>
      </defs>

      <rect x="2" y="2" width="60" height="60" rx="14.5" fill={`url(#${kayaBgId})`} />

      <g clipPath={`url(#${boardClipId})`} stroke="#33200D" strokeWidth="2.5">
        <line x1="21" y1="2" x2="21" y2="62" />
        <line x1="43" y1="2" x2="43" y2="62" />
        <line x1="2" y1="21" x2="62" y2="21" />
        <line x1="2" y1="43" x2="62" y2="43" />
      </g>

      <rect
        x="2.8"
        y="2.8"
        width="58.4"
        height="58.4"
        rx="13.7"
        stroke="#FFFBEB"
        strokeOpacity="0.42"
        strokeWidth="1.2"
      />
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14.5"
        stroke="#7C511B"
        strokeOpacity="0.38"
        strokeWidth="1.2"
      />

      {/* 左上交点：黑云子 */}
      <circle cx="21.9" cy="22.8" r="11.2" fill="#281604" fillOpacity="0.32" />
      <circle cx="21" cy="21" r="11.3" fill={`url(#${blackStoneId})`} />
      <path
        d="M 14.5 17.5 A 8.1 8.1 0 0 1 22.4 13.1"
        stroke="#FFFFFF"
        strokeOpacity="0.36"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* 右下交点：白云子 */}
      <circle cx="43.9" cy="44.8" r="11.2" fill="#281604" fillOpacity="0.26" />
      <circle cx="43" cy="43" r="11.3" fill={`url(#${whiteStoneId})`} />
      <circle cx="43" cy="43" r="11.0" stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="0.6" />
      <path
        d="M 36.6 39.6 A 8.0 8.0 0 0 1 44.3 35.1"
        stroke="#FFFFFF"
        strokeOpacity="0.88"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* 右上交点：AI 教练好点星芒 */}
      <circle cx="43" cy="21" r="10.5" fill={`url(#${sparkHaloId})`} />
      <path
        d="M 43 15.2 L 44.1 19.9 L 48.8 21 L 44.1 22.1 L 43 26.8 L 41.9 22.1 L 37.2 21 L 41.9 19.9 Z"
        transform="rotate(45 43 21)"
        fill="#FEF08A"
        fillOpacity="0.85"
      />
      <path
        d="M 43 10.6 Q 44.3 19.7 53.4 21 Q 44.3 22.3 43 31.4 Q 41.7 22.3 32.6 21 Q 41.7 19.7 43 10.6 Z"
        fill={`url(#${goldStarId})`}
      />
      <path
        d="M 43 14.6 Q 43.85 20.15 49.4 21 Q 43.85 21.85 43 27.4 Q 42.15 21.85 36.6 21 Q 42.15 20.15 43 14.6 Z"
        fill={`url(#${jadeCoreId})`}
      />
    </svg>
  );
};

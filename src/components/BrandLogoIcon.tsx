import React, { useId } from 'react';

export interface BrandLogoIconProps {
  className?: string;
}

/**
 * 弈灵（Sai）品牌矢量图标（基于精修 B1 设计稿饱满比例矢量化）：
 * 平安夜色深绀紫圆角棋盘 + 外扩香槟金 2×2 经纬线 + 黑白云子对峙 + 右上交点鎏金藤紫大四角星芒。
 */
export const BrandLogoIcon: React.FC<BrandLogoIconProps> = ({ className = 'h-7 w-7' }) => {
  const uid = useId().replace(/:/g, '');
  const nightBgId = `nightBg_${uid}`;
  const starBgGlowId = `starBgGlow_${uid}`;
  const goldGridId = `goldGrid_${uid}`;
  const blackStoneId = `blackStone_${uid}`;
  const whiteStoneId = `whiteStone_${uid}`;
  const starHaloId = `starHalo_${uid}`;
  const wisteriaRimId = `wisteriaRim_${uid}`;
  const goldMidId = `goldMid_${uid}`;
  const whiteCoreId = `whiteCore_${uid}`;
  const boardClipId = `boardClip_${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={nightBgId} x1="60" y1="4" x2="4" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#281E4E" />
          <stop offset="52%" stopColor="#1B1534" />
          <stop offset="100%" stopColor="#110D22" />
        </linearGradient>
        <radialGradient id={starBgGlowId} cx="44.5" cy="19.5" r="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6D28D9" stopOpacity="0.52" />
          <stop offset="50%" stopColor="#312164" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#18132B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={goldGridId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E7D4AC" />
          <stop offset="100%" stopColor="#BFA372" />
        </linearGradient>
        <radialGradient id={blackStoneId} cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor="#5A586A" />
          <stop offset="40%" stopColor="#252430" />
          <stop offset="100%" stopColor="#0D0C14" />
        </radialGradient>
        <radialGradient id={whiteStoneId} cx="34%" cy="28%" r="76%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="58%" stopColor="#F5F2E9" />
          <stop offset="100%" stopColor="#CEC6B6" />
        </radialGradient>
        <radialGradient id={starHaloId} cx="44.5" cy="19.5" r="16.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C084FC" stopOpacity="0.56" />
          <stop offset="52%" stopColor="#A855F7" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={wisteriaRimId} x1="33" y1="8" x2="56" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E9D5FF" />
          <stop offset="46%" stopColor="#C084FC" />
          <stop offset="100%" stopColor="#9333EA" />
        </linearGradient>
        <radialGradient id={goldMidId} cx="50%" cy="50%" r="56%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="48%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#FACC15" />
        </radialGradient>
        <radialGradient id={whiteCoreId} cx="50%" cy="50%" r="52%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="65%" stopColor="#FEFCE8" />
          <stop offset="100%" stopColor="#FEF08A" stopOpacity="0.92" />
        </radialGradient>
        <clipPath id={boardClipId}>
          <rect x="2" y="2" width="60" height="60" rx="14.5" />
        </clipPath>
      </defs>

      <rect x="2" y="2" width="60" height="60" rx="14.5" fill={`url(#${nightBgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="14.5" fill={`url(#${starBgGlowId})`} />

      <g clipPath={`url(#${boardClipId})`} stroke={`url(#${goldGridId})`} strokeOpacity="0.88" strokeWidth="1.35">
        <line x1="19.5" y1="2" x2="19.5" y2="62" />
        <line x1="44.5" y1="2" x2="44.5" y2="62" />
        <line x1="2" y1="19.5" x2="62" y2="19.5" />
        <line x1="2" y1="44.5" x2="62" y2="44.5" />
      </g>

      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="13.75"
        stroke="#DDD6FE"
        strokeOpacity="0.2"
        strokeWidth="1"
      />
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14.5"
        stroke="#0B0818"
        strokeOpacity="0.6"
        strokeWidth="1.1"
      />

      {/* 左上交点：饱满哑光那智黑石 */}
      <circle cx="20.3" cy="21.3" r="10.4" fill="#080612" fillOpacity="0.58" />
      <circle cx="19.5" cy="19.5" r="10.4" fill={`url(#${blackStoneId})`} />
      <circle cx="19.5" cy="19.5" r="10.1" stroke="#B4B2C8" strokeOpacity="0.24" strokeWidth="0.55" />
      <path
        d="M 11.4 16.55 A 8.6 8.6 0 0 1 21.3 11.1"
        stroke="#F5F3FF"
        strokeOpacity="0.5"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <path
        d="M 27.2 23.1 A 8.5 8.5 0 0 1 21.3 27.8"
        stroke="#C4B5FD"
        strokeOpacity="0.17"
        strokeWidth="0.8"
        strokeLinecap="round"
      />

      {/* 右下交点：饱满温润蛤贝白云子 */}
      <circle cx="45.3" cy="46.3" r="10.4" fill="#080612" fillOpacity="0.52" />
      <circle cx="44.5" cy="44.5" r="10.4" fill={`url(#${whiteStoneId})`} />
      <circle cx="44.5" cy="44.5" r="10.1" stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="0.55" />
      <path
        d="M 36.4 41.55 A 8.6 8.6 0 0 1 46.3 36.1"
        stroke="#FFFFFF"
        strokeOpacity="0.92"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* 右上交点：饱满放大版鎏金藤紫大四角星芒 */}
      <circle cx="44.5" cy="19.5" r="16.5" fill={`url(#${starHaloId})`} />
      <path
        d="M 44.5 6.1 Q 46.65 17.35 57.9 19.5 Q 46.65 21.65 44.5 32.9 Q 42.35 21.65 31.1 19.5 Q 42.35 17.35 44.5 6.1 Z"
        fill={`url(#${wisteriaRimId})`}
        stroke="#E9D5FF"
        strokeOpacity="0.62"
        strokeWidth="0.42"
        strokeLinejoin="round"
      />
      <path
        d="M 44.5 8.8 Q 46.18 17.82 55.2 19.5 Q 46.18 21.18 44.5 30.2 Q 42.82 21.18 33.8 19.5 Q 42.82 17.82 44.5 8.8 Z"
        fill={`url(#${goldMidId})`}
      />
      <path
        d="M 44.5 11.9 Q 45.68 18.32 52.1 19.5 Q 45.68 20.68 44.5 27.1 Q 43.32 20.68 36.9 19.5 Q 43.32 18.32 44.5 11.9 Z"
        fill={`url(#${whiteCoreId})`}
      />

      {/* 伴生微星 */}
      <circle cx="37.2" cy="12.6" r="0.95" fill="#FEF08A" />
      <path
        d="M 51.8 24.6 Q 52.15 26.45 54.0 26.8 Q 52.15 27.15 51.8 29.0 Q 51.45 27.15 49.6 26.8 Q 51.45 26.45 51.8 24.6 Z"
        fill="#FDE68A"
        fillOpacity="0.95"
      />
    </svg>
  );
};

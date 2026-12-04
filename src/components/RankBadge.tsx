import React from 'react';
import { Award, TrendingDown, TrendingUp } from 'lucide-react';
import { formatStandardRank, type PlayerProfileState } from '../../shared/types';

export interface RankBadgeProps {
  profile: PlayerProfileState;
  levelBanner: 'up' | 'down' | null;
  onClick?: () => void;
}

export const RankBadge: React.FC<RankBadgeProps> = ({ profile, levelBanner, onClick }) => {
  const rankText = formatStandardRank(profile.currentKyu);

  return (
    <div className="relative inline-flex items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-sm font-semibold text-stone-800 shadow-xs transition hover:border-stone-300 hover:bg-stone-50"
      >
        <Award className="h-4 w-4 text-amber-600" />
        <span>AI 陪练 · {rankText}</span>
        <span className="text-xs font-normal text-stone-400">
          {profile.wins}胜 {profile.losses}负
        </span>
      </button>

      {levelBanner && (
        <span
          className={[
            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold shadow-xs',
            levelBanner === 'up'
              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
              : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
          ].join(' ')}
        >
          {levelBanner === 'up' ? (
            <>
              <TrendingUp className="h-3.5 w-3.5" /> 晋升至 {rankText}
            </>
          ) : (
            <>
              <TrendingDown className="h-3.5 w-3.5" /> 调整至 {rankText}
            </>
          )}
        </span>
      )}
    </div>
  );
};

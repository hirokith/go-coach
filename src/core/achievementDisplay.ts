import type { TFunction } from 'i18next';
import type { AchievementProgress } from '../../shared/practiceGrowth';

export function formatAchievementProgressLabel(
  item: AchievementProgress,
  t: TFunction,
): string {
  switch (item.unit) {
    case 'games':
      return t('growth.progressUnits.games', {
        current: item.current,
        target: item.target,
      });
    case 'wins':
      return t('growth.progressUnits.wins', {
        current: item.current,
        target: item.target,
      });
    case 'streakWins':
      return t('growth.progressUnits.streakWins', {
        current: item.current,
        target: item.target,
      });
    case 'days':
      return t('growth.progressUnits.days', {
        current: item.current,
        target: item.target,
      });
    case 'rank':
      return item.unlocked
        ? t('growth.progressUnits.rankDone')
        : t('growth.progressUnits.rankPending');
  }
}

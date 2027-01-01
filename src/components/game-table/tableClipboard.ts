import type { AppRouteView } from '../../core/gameRouter';
import { getActiveLocale, i18n } from '../../i18n';

export async function copyCurrentGameLink(args: {
  activeView: AppRouteView;
  moveDepth: number;
  showToast: (msg: string) => void;
}): Promise<void> {
  const t = i18n.getFixedT(getActiveLocale());
  try {
    await navigator.clipboard.writeText(window.location.href);
    const suffix =
      args.activeView === 'review' && args.moveDepth > 0
        ? ` (${t('common.moveNumber', { n: args.moveDepth })})`
        : '';
    args.showToast(t('game.toastLinkCopied', { suffix }));
  } catch {
    args.showToast(
      t('hookErrors.currentLink', {
        url: `${window.location.pathname}${window.location.search}`,
      }),
    );
  }
}

export async function copySavedGameLink(
  path: string,
  label: string,
  showToast: (msg: string) => void,
): Promise<void> {
  const t = i18n.getFixedT(getActiveLocale());
  const fullUrl = `${window.location.origin}${path}`;
  try {
    await navigator.clipboard.writeText(fullUrl);
    showToast(t('game.toastLinkCopiedNamed', { label }));
  } catch {
    showToast(fullUrl);
  }
}

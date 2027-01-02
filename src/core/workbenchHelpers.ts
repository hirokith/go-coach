/**
 * 工作台辅助函数兼容导出入口
 *
 * 原职责已拆分至：
 * - `./gameSessionHelpers`（纯对局/计分/规则辅助）
 * - `./engineStatusFormat`（引擎状态文案格式化）
 * - `./presentation19`（`splitProseSectionForMove`）
 * - `./workbenchIo`（浏览器下载与本地快照恢复）
 */
export {
  type EngineBootStatus,
  formatEngineBootStatus,
  formatSidebarEngineState,
  type SidebarEngineState,
} from './engineStatusFormat';
export {
  type ActiveScoringState,
  buildSnapshotSignature,
  deriveFinishedScoringFromTree,
  type FactCacheEntry,
  formatCompactResultZh,
  formatGameRuleSummary,
  goToMainLineMove,
  type PendingDoublePassRisk,
} from './gameSessionHelpers';
export { splitProseSectionForMove } from './presentation19';
export { downloadSgfString, hydrateTreeFromLocal } from './workbenchIo';

export const tables = {
  identity: 'Identity', catalog: 'Catalog', log: 'Events', jobs: 'Jobs', errors: 'Errors',
  registry: 'BoardRegistry', totals: 'Actuals',
} as const
export const signatures = {
  Identity: ['craftlog-1', 'owner', 'dataset'],
  Catalog: ['id', 'json'], Events: ['id', 'json'], Jobs: ['id', 'json'], Errors: ['id', 'json'],
  BoardRegistry: ['表示案件番号（控え）', '固定案件ID', '制作区分', '固定工程JSON', '取込', '照合キー'],
  Actuals: ['固定案件ID', '表示案件番号', '案件名', '固定工程ID', '工程名', '実績秒'],
} as const
export const boardTotalsHeader = ['固定案件ID', '表示案件番号', '固定工程ID', '実績秒'] as const

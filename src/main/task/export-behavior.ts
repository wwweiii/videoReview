import { formatCompactTimeMs } from '@shared/format'
import { verdictExportText } from '@shared/task'
import type { BehaviorWindowRecord } from '@shared/types'
import { appendResultRow, createResultsWorkbook, fitCells, saveWorkbook } from './export-workbook'

/** 导出行为识别结果为 Excel 工作簿，并根据内容自动调整列宽与行高。 */
export async function writeBehaviorResults(
  filePath: string,
  windows: BehaviorWindowRecord[]
): Promise<void> {
  const { workbook, sheet } = createResultsWorkbook('行为识别结果', [
    { header: '序号' },
    { header: '时间' },
    { header: '判定' },
    { header: '行为类别' },
    { header: '行为说明' },
    { header: '证据' },
    { header: '置信度', style: { numFmt: '0.000' } }
  ])

  const snapshot = windows.map((window) => ({ ...window }))
  for (const window of snapshot) {
    appendResultRow(sheet, [
      window.index + 1,
      `${formatCompactTimeMs(window.timestampMs)}-${formatCompactTimeMs(window.endTimestampMs)}`,
      verdictExportText(window.verdict),
      window.categories.join('、') || null,
      window.description || null,
      window.evidence || null,
      window.confidence
    ])
  }

  fitCells(sheet)
  await saveWorkbook(workbook, filePath)
}

import { Workbook, type Cell, type Column, type Row, type Worksheet } from 'exceljs'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

import { verdictExportText } from '@shared/task'

export const VERDICT_COLUMN = 3
export const CONFIDENCE_COLUMN = 7
const ABNORMAL_FONT_COLOR = 'FFDC2626'
const VERDICT_FILTER_MIN_WIDTH = 10
const TEXT_PADDING = 2
const TEXT_LINE_HEIGHT = 17
const ROW_PADDING = 4
const PREFERRED_COLUMN_WIDTH = 60
const MAX_COLUMN_WIDTH = 255
const MAX_ROW_HEIGHT = 409

/** 创建带冻结表头和统一表头样式的导出工作簿。 */
export function createResultsWorkbook(
  sheetName: string,
  columns: Array<Partial<Column>>
): { workbook: Workbook; sheet: Worksheet } {
  const workbook = new Workbook()
  const sheet = workbook.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = columns
  const header = sheet.getRow(1)
  header.height = 22
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  return { workbook, sheet }
}

/** 写入单行结果并统一开启自动换行与置信度左对齐；判定为异常时标红。 */
export function appendResultRow(
  sheet: Worksheet,
  values: unknown[],
  confidenceColumn = CONFIDENCE_COLUMN
): Row {
  const row = sheet.addRow(values)
  row.alignment = { vertical: 'middle', wrapText: true }
  const verdictCell = row.getCell(VERDICT_COLUMN)
  if (verdictCell.value === verdictExportText('abnormal')) {
    verdictCell.font = { color: { argb: ABNORMAL_FONT_COLOR } }
  }
  row.getCell(confidenceColumn).alignment = { ...row.alignment, horizontal: 'left' }
  return row
}

/** 按单元格文本与已嵌入图片宽度自动调整列宽与行高。 */
export function fitCells(sheet: Worksheet, preservedColumnStart?: number): void {
  const widths = sheet.columns.map((column, index) =>
    preservedColumnStart !== undefined && index + 1 >= preservedColumnStart ? column.width ?? 0 : 0
  )
  sheet.eachRow((row) => {
    row.eachCell((cell, column) => {
      const lines = cellLines(cell)
      const naturalWidth = lines.reduce((longest, line) => Math.max(longest, textWidth(line)), 0) + TEXT_PADDING
      const limit = Math.ceil(Math.min(naturalWidth, MAX_COLUMN_WIDTH))
      let width = Math.max(widths[column - 1], Math.min(limit, PREFERRED_COLUMN_WIDTH))
      // 如果常规列宽会让这一行超高，优先加宽列，保留更多文本可见。
      while (width < limit && getTextHeight(lines, width) > MAX_ROW_HEIGHT) {
        width = Math.min(limit, Math.ceil(width * 1.5))
      }
      widths[column - 1] = width
    })
  })
  widths[VERDICT_COLUMN - 1] = Math.max(widths[VERDICT_COLUMN - 1] ?? 0, VERDICT_FILTER_MIN_WIDTH)
  sheet.columns.forEach((column, index) => {
    column.width = widths[index]
  })
  sheet.autoFilter = {
    from: { row: 1, column: VERDICT_COLUMN },
    to: { row: Math.max(1, sheet.rowCount), column: VERDICT_COLUMN }
  }

  sheet.eachRow((row) => {
    let height = row.height ?? 0
    row.eachCell((cell, column) => {
      height = Math.max(height, getTextHeight(cellLines(cell), widths[column - 1]))
    })
    row.height = Math.min(height, MAX_ROW_HEIGHT)
  })
}

/** 先写入临时文件再原子替换目标路径，避免损坏已有导出文件。 */
export async function saveWorkbook(workbook: Workbook, filePath: string): Promise<void> {
  const temporary = path.join(path.dirname(filePath), '.videoreview-' + randomUUID() + '.tmp')
  try {
    await writeWorkbook(workbook, temporary)
    await replaceExportFile(temporary, filePath)
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined)
  }
}

async function writeWorkbook(workbook: Workbook, filePath: string): Promise<void> {
  const output = createWriteStream(filePath, { flags: 'wx' })
  // Windows 重命名前需要等待底层文件句柄关闭，包括写入失败时。
  const closed = new Promise<void>((resolve) => {
    output.once('close', resolve)
  })
  try {
    await Promise.all([
      finished(output, { cleanup: true }),
      workbook.xlsx.write(output, { zip: { compression: 'STORE' } })
    ])
  } finally {
    output.destroy()
    await closed
  }
}

async function replaceExportFile(temporary: string, destination: string): Promise<void> {
  for (const retryDelay of [100, 250, 500, 0]) {
    try {
      await fs.rename(temporary, destination)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw error
      if (retryDelay === 0) {
        throw new Error('无法保存 Excel。请关闭已打开的同名文件后重试，或改用其他文件名或有写入权限的目录。', {
          cause: error
        })
      }
      await delay(retryDelay)
    }
  }
}

function cellLines(cell: Cell): string[] {
  const text = typeof cell.value === 'number' && cell.numFmt === '0.000'
    ? cell.value.toFixed(3)
    : cell.text
  return text.split(/\r\n|\r|\n/)
}

function textWidth(text: string): number {
  let width = 0
  for (const char of text) {
    if (char === '\t') width += 4
    else if (char.charCodeAt(0) > 127) width += 2.25
    else width += /[MW@%&]/.test(char) ? 1.5 : 1
  }
  return width
}

function getTextHeight(lines: string[], columnWidth: number): number {
  const availableWidth = Math.max(1, columnWidth - TEXT_PADDING)
  let lineCount = lines.length
  for (const line of lines) {
    let usedWidth = 0
    // 英文单词整体换行，中文字符逐字估算，保留输入中的手动换行。
    for (const part of line.trimEnd().match(/[!-~]+|./gu) ?? []) {
      const partWidth = textWidth(part)
      if (usedWidth > 0 && usedWidth + partWidth > availableWidth) {
        lineCount += 1
        usedWidth = 0
        if (part === ' ' || part === '\t') continue
      }
      const extraLines = Math.ceil(partWidth / availableWidth) - 1
      lineCount += extraLines
      usedWidth += partWidth - extraLines * availableWidth
    }
  }
  return lineCount * TEXT_LINE_HEIGHT + ROW_PADDING
}

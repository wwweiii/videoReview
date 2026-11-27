import { dialog, type BrowserWindow } from 'electron'
import path from 'node:path'
import type { ExportResult } from '@shared/types'
import { writeBehaviorResults } from './export-behavior'
import { writeItemResults } from './export-items'
import { readTask } from './store'

export async function exportTaskResults(taskId: string, parentWindow?: BrowserWindow): Promise<ExportResult> {
  const task = readTask(taskId)
  if (!task) throw new Error('任务不存在')
  const name = task.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_')
  const behavior = task.kind === 'behavior'
  const fileName = behavior ? name + '_行为识别结果.xlsx' : name + '_物品识别结果.xlsx'
  const options: Electron.SaveDialogOptions = {
    title: '导出结果',
    defaultPath: path.join(process.env.USERPROFILE || process.cwd(), fileName),
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  }
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { saved: false }

  if (behavior) await writeBehaviorResults(result.filePath, task.behaviorWindows ?? [])
  else await writeItemResults(result.filePath, task.id, task.frames)
  return { saved: true, path: result.filePath }
}

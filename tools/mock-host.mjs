// 在 Node 里模拟 YesPlayMusic 的 host 对象，让 index.js 能被直接 import 执行。
// 只实现插件实际用到的部分；用不到的一律留空，避免误导。

import { createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function createMockHost(initialSettings = {}) {
  const settings = { ...initialSettings }
  const storage = new Map()
  const files = new Map()
  const dataDir = mkdtempSync(join(tmpdir(), 'ypl-subsonic-'))
  const logs = []

  const host = {
    platform: process.platform,
    arch: process.arch,
    dir: dataDir,
    dataDir,
    pid: process.pid,

    storage: {
      get: (key) => (storage.has(key) ? JSON.parse(storage.get(key)) : null),
      set: (key, value) => storage.set(key, JSON.stringify(value)),
      remove: (key) => storage.delete(key)
    },

    cache: {
      invalidate() {}
    },

    files: {
      write: async (name, data) => {
        files.set(name, data)
      },
      read: async (name) => files.get(name) || null,
      readText: async (name) => (files.has(name) ? String(files.get(name)) : null),
      url: (name) => `file://${join(dataDir, 'files', name)}`,
      remove: async (name) => files.delete(name)
    },

    setting: (key) => (key in settings ? String(settings[key]) : ''),

    language: () => 'zh-CN',
    t: (text) => text,

    openURL: () => {},
    crypto: {
      md5: (text) => createHash('md5').update(String(text)).digest('hex')
    },
    ui: {
      toast: (text) => logs.push(['toast', text]),
      dialog: async () => true
    }
  }

  return { host, settings, storage, files, logs, dataDir }
}

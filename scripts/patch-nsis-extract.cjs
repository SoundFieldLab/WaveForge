#!/usr/bin/env node
/**
 * patch-nsis-extract.cjs — 提速 electron-builder NSIS 安装解压。
 *
 * eb 默认 extractUsing7za（extractAppPackage.nsh）：
 *   Nsis7z 解压 713MB payload → $PLUGINSDIR\7z-out（2.9GB / 31 万文件）
 *   → CopyFiles 把 31 万文件再拷一遍到 $INSTDIR → RMDir /r 清理
 * 双份全量 I/O，SSD 上也要 5 分钟+，HDD 更久。
 *
 * 本补丁把流程改为「直接解压到 $INSTDIR」：SetOutPath "$PLUGINSDIR\7z-out"
 * → "$OUTDIR"（此前 customInit 已 SetOutPath $INSTDIR），删除 CopyFiles/清理段。
 * 代价：失去原子性（解压中断会留半包），但安装器 CHECK_APP_RUNNING 已保证
 * 应用未运行，且升级场景 uninstallOldVersion 先行；真实收益是 I/O 减半。
 *
 * 幂等：检测已打过补丁则跳过。postinstall 自动执行。
 */
const fs = require('fs')
const path = require('path')

const target = path.join(__dirname, '..', 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'include', 'extractAppPackage.nsh')
let src = fs.readFileSync(target, 'utf8')

if (src.includes('WaveForge fast-extract patch')) {
  console.log('[patch-nsis-extract] already patched, skip')
  process.exit(0)
}

const original = `!macro extractUsing7za FILE
  Push $OUTDIR
  CreateDirectory "$PLUGINSDIR\\7z-out"
  ClearErrors
  SetOutPath "$PLUGINSDIR\\7z-out"
  Nsis7z::Extract "\${FILE}"
  Pop $R0
  SetOutPath $R0`

const patched = `!macro extractUsing7za FILE
  # WaveForge fast-extract patch: 解压直接写 $OUTDIR（= $INSTDIR），
  # 免掉 eb 默认"解压到 PLUGINSDIR 再 CopyFiles 31 万文件"的双份 I/O。
  # 原子性由 CHECK_APP_RUNNING（应用未锁）+ uninstallOldVersion（先卸旧版）保障。
  Push $OUTDIR
  ClearErrors
  Nsis7z::Extract "\${FILE}"
  Pop $R0
  SetOutPath $R0`

if (!src.includes(original)) {
  console.error('[patch-nsis-extract] pattern not found — eb 版本变化，需人工核对模板')
  process.exit(1)
}

// 直接解压到 INSTDIR 后，CopyFiles 重试循环与 7z-out 清理段都失去意义，整段移除
const copyBlockStart = src.indexOf('  LoopExtract7za:')
const copyBlockEnd = src.indexOf('  DoneExtract7za:\n!macroend')
if (copyBlockStart < 0 || copyBlockEnd < 0) {
  console.error('[patch-nsis-extract] copy block not found')
  process.exit(1)
}
src = src.replace(original, patched)
src = src.slice(0, copyBlockStart) + '  DoneExtract7za:\n!macroend' + src.slice(copyBlockEnd + '  DoneExtract7za:\n!macroend'.length)

fs.writeFileSync(target, src)
console.log('[patch-nsis-extract] patched:', target)

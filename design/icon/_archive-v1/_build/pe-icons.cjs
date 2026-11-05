/** 读 PE 里的 RT_GROUP_ICON，列出 exe 内嵌图标的实际尺寸档位。 */
const fs = require('node:fs')

function listIconSizes(file) {
  const b = fs.readFileSync(file)
  const peOff = b.readUInt32LE(0x3c)
  if (b.toString('ascii', peOff, peOff + 4) !== 'PE\0\0') throw new Error('不是 PE 文件')
  const coff = peOff + 4
  const numSections = b.readUInt16LE(coff + 2)
  const optSize = b.readUInt16LE(coff + 16)
  const opt = coff + 20
  const magic = b.readUInt16LE(opt)
  const dirOff = opt + (magic === 0x20b ? 112 : 96) // DataDirectory 起点
  const rsrcRva = b.readUInt32LE(dirOff + 2 * 8)
  const rsrcSize = b.readUInt32LE(dirOff + 2 * 8 + 4)
  if (!rsrcRva) return []

  const secOff = opt + optSize
  let rsrcRaw = 0
  for (let i = 0; i < numSections; i += 1) {
    const s = secOff + i * 40
    const name = b.toString('ascii', s, s + 8).replace(/\0+$/, '')
    const vaddr = b.readUInt32LE(s + 12)
    const rawSize = b.readUInt32LE(s + 16)
    const rawPtr = b.readUInt32LE(s + 20)
    if (name === '.rsrc' || (rsrcRva >= vaddr && rsrcRva < vaddr + rawSize)) {
      rsrcRaw = rawPtr + (rsrcRva - vaddr)
      break
    }
  }
  if (!rsrcRaw) return []

  const readDir = (rel) => {
    const base = rsrcRaw + rel
    const named = b.readUInt16LE(base + 12)
    const ids = b.readUInt16LE(base + 14)
    const entries = []
    for (let i = 0; i < named + ids; i += 1) {
      const e = base + 16 + i * 8
      const id = b.readUInt32LE(e)
      const offset = b.readUInt32LE(e + 4)
      entries.push({ id, offset, isDir: Boolean(offset & 0x80000000), at: offset & 0x7fffffff })
    }
    return entries
  }

  const out = []
  for (const type of readDir(0)) {
    if ((type.id & 0xffff) !== 14) continue // RT_GROUP_ICON
    for (const name of readDir(type.at)) {
      if (!name.isDir) continue
      for (const lang of readDir(name.at)) {
        if (lang.isDir) continue
        const dataEntry = rsrcRaw + lang.at
        const dataRva = b.readUInt32LE(dataEntry)
        const dataSize = b.readUInt32LE(dataEntry + 4)
        const rel = dataRva - rsrcRva
        if (rel < 0 || rel >= rsrcSize) continue
        const g = rsrcRaw + rel
        const count = b.readUInt16LE(g + 4)
        const sizes = []
        for (let i = 0; i < count; i += 1) {
          const iOff = g + 6 + i * 14
          const w = b[iOff] === 0 ? 256 : b[iOff]
          const h = b[iOff + 1] === 0 ? 256 : b[iOff + 1]
          const bits = b.readUInt16LE(iOff + 6)
          const bytes = b.readUInt32LE(iOff + 8)
          sizes.push(`${w}x${h}/${bits}b/${Math.round(bytes / 1024)}KB`)
        }
        out.push(sizes)
      }
    }
  }
  return out
}

for (const file of process.argv.slice(2)) {
  try {
    const groups = listIconSizes(file)
    console.log(`\n${file}`)
    if (!groups.length) console.log('  (没有 RT_GROUP_ICON)')
    groups.forEach((g, i) => console.log(`  图标组 ${i + 1}：${g.join('  ')}`))
  } catch (e) {
    console.log(`${file} 读取失败：${e.message}`)
  }
}

const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { execSync } = require('node:child_process')

const root = 'C:/Users/Holly/Documents/Starmix'

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const dirs = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('release'))
    .map((d) => d.name)
    .sort()

  for (const dir of dirs) {
    const full = path.join(root, dir)
    const exes = fs.readdirSync(full).filter((f) => f.toLowerCase().endsWith('.exe'))
    if (!exes.length) {
      console.log(dir.padEnd(14), '(无 exe)')
      continue
    }
    for (const exe of exes) {
      const p = path.join(full, exe)
      const stat = fs.statSync(p)
      const img = await app.getFileIcon(p, { size: 'normal' })
      const bmp = img.toBitmap()
      const { width, height } = img.getSize()
      let r = 0, g = 0, b = 0, n = 0
      let cream = 0
      for (let i = 0; i < bmp.length; i += 4) {
        const bb = bmp[i], gg = bmp[i + 1], rr = bmp[i + 2], aa = bmp[i + 3]
        if (aa < 10) continue
        r += rr; g += gg; b += bb; n += 1
        if (rr > 225 && gg > 220 && bb > 205) cream += 1
      }
      const avg = n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0]
      const creamPct = n ? Math.round((cream / n) * 100) : 0
      const c = [0, 1, 2].map((k) => {
        const i = ((height * 0) * width + 0) * 4
        return bmp[i + k]
      })
      const stamp = stat.mtime.toISOString().slice(5, 16).replace('T', ' ')
      console.log(
        `${dir.padEnd(14)} ${exe.slice(0, 26).padEnd(28)} ${stamp}  ${(stat.size / 1048576).toFixed(0).padStart(4)}MB  avg=${avg.join(',')}  纸色占比=${String(creamPct).padStart(2)}%  左上角BGR=${c.join(',')}`,
      )
      const out = path.join(__dirname, 'scan', `${dir}.png`)
      fs.mkdirSync(path.join(__dirname, 'scan'), { recursive: true })
      fs.writeFileSync(out, img.toPNG())
    }
  }
  app.quit()
})

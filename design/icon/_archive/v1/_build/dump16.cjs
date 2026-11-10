const { app, nativeImage } = require('electron')
const path = require('node:path')

app.whenReady().then(() => {
  for (const f of ['starmix-16.png', 'starmix-24.png']) {
    const img = nativeImage.createFromPath(path.join(__dirname, 'sizes', f))
    const { width, height } = img.getSize()
    const buf = img.toBitmap()
    console.log('===', f, width, height)
    for (let y = 0; y < height; y += 1) {
      let row = ''
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4
        const b = buf[i], g = buf[i + 1], r = buf[i + 2], a = buf[i + 3]
        row += a < 10 ? '.' : r < 60 && g < 60 && b < 60 ? '#' : r > 225 && g > 220 && b > 205 ? ' ' : g > 120 && r > 150 && b < 110 ? 'o' : '+'
      }
      console.log(String(y).padStart(2, '0'), '|' + row + '|')
    }
  }
  app.quit()
})

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const target = process.argv[2];

function dump(image, label) {
  const { width, height } = image.getSize();
  const buf = image.toBitmap();
  console.log(`--- ${label} ${width}x${height}`);
  for (let y = 0; y < height; y += 1) {
    let row = '';
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const b = buf[i], g = buf[i + 1], r = buf[i + 2], a = buf[i + 3];
      row += a < 10 ? '.' : r < 60 && g < 60 && b < 60 ? '#' : r > 225 && g > 220 && b > 205 ? ' ' : g > 120 && r > 150 && b < 110 ? 'o' : '+';
    }
    console.log(String(y).padStart(2, '0'), '|' + row + '|');
  }
}

app.whenReady().then(async () => {
  for (const size of ['small', 'normal', 'large', 'very-large']) {
    const image = await app.getFileIcon(target, { size });
    const out = path.join(__dirname, `exe-icon-${size}.png`);
    fs.writeFileSync(out, image.toPNG());
    console.log(size, JSON.stringify(image.getSize()), out);
    if (size === 'small') dump(image, 'small');
  }
  app.quit();
});

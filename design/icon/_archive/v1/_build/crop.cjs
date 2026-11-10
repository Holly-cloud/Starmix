const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.whenReady().then(() => {
  const src = nativeImage.createFromPath(path.join(__dirname, '..', 'starmix-icon-1024.png'));
  const crop = src.crop({ x: 620, y: 430, width: 200, height: 150 });
  fs.writeFileSync(path.join(__dirname, 'crop-join.png'), crop.resize({ width: 800, quality: 'best' }).toPNG());
  console.log('crop', crop.getSize());
  app.quit();
});

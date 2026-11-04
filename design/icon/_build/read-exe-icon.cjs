const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const target = process.argv[2];
app.whenReady().then(async () => {
  for (const size of ['large', 'normal']) {
    const image = await app.getFileIcon(target, { size });
    const out = path.join(__dirname, `exe-icon-${size}.png`);
    fs.writeFileSync(out, image.toPNG());
    console.log(size, image.getSize(), out);
  }
  app.quit();
});

import sharp from 'sharp';
import { readFile, writeFile } from 'node:fs/promises';

const svg = await readFile('public/mark.svg');
async function render(size, inset = 0) {
  const mark = await sharp(svg, {density: 2048}).resize(size - 2 * inset).png().toBuffer();
  if (!inset) return mark;
  return sharp({create: {width:size,height:size,channels:4,background:'#090d18'}})
    .composite([{input:mark,top:inset,left:inset}]).png().toBuffer();
}

for (const [file,size,inset] of [
  ['logo',1024,0], ['favicon',64,0], ['touch-icon',180,18],
  ['icon-192',192,14], ['icon-512',512,38], ['maskable',512,90]
]) await writeFile('public/' + file + '.png', await render(size,inset));

// ICO directory followed by a PNG at each platform size.
const sizes = [16,32,48,64];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
const frames = [header];
let offset = header.length;
for (const [i,size] of sizes.entries()) {
  const png = await render(size);
  const entry = 6 + i * 16;
  header[entry] = header[entry+1] = size;
  header.writeUInt16LE(1,entry+4);
  header.writeUInt16LE(32,entry+6);
  header.writeUInt32LE(png.length,entry+8);
  header.writeUInt32LE(offset,entry+12);
  frames.push(png);
  offset += png.length;
}
await writeFile('public/favicon.ico', Buffer.concat(frames));

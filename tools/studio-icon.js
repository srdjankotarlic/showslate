'use strict';
// Windows taskbar and desktop glyph. Same geometry as .studio-symbol in controller.html.
const fs = require('node:fs');
const path = require('node:path');
const {PNG} = require('pngjs');
const image = new PNG({width:512,height:512});
const gold = [237,183,81], paper = [224,227,230], panel = [31,33,36];
for(let j=0;j<512;j++)for(let i=0;i<512;i++){
  const x=(i+.5)/14-512/28+14, y=(j+.5)/14-512/28+12;
  const dx=Math.max(0,Math.abs(i-255.5)-169),dy=Math.max(0,Math.abs(j-255.5)-169);
  const bar=x>=1 && x<=27 && (y>=2 && y<=6 || y>=17 && y<=21 || y>=9 && y<=14 && x<=17);
  const play=x>=20 && x<=27 && Math.abs(y-11.5)<=(27-x)/2;
  const rgb=bar?gold:play?paper:panel;
  const offset=(i+512*j)*4;
  image.data.set(rgb,offset);
  image.data[offset+3]=Math.round(255*Math.min(1,Math.max(0,80.5-Math.hypot(dx,dy))));
}
fs.writeFileSync(path.resolve(__dirname,'../build/studio.png'),PNG.sync.write(image));

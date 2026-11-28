const fs = require('fs');
const path = require('path');
const classes = new Set();

function scanDir(dir) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) continue;
    if (!file.endsWith('.js') && !file.endsWith('.html')) continue;
    const content = fs.readFileSync(fullPath, 'utf8');
    const regex = /class\s*=\s*['"]([^'"]*)['"]/g;
    let match;
    while ((match = regex.exec(content)) !== null) {
      const cls = match[1].split(/\s+/).filter(c => c);
      for (const c of cls) classes.add(c);
    }
  }
}

scanDir('C:\\Websites\\BEEF\\public');
scanDir('C:\\Websites\\BEEF');
console.log('Total unique classes:', classes.size);
console.log([...classes].sort().join('\n'));
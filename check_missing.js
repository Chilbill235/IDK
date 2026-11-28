const fs = require('fs');
const path = require('path');

// Get all classes defined in styles.css
const cssContent = fs.readFileSync('C:\\Websites\\BEEF\\public\\styles.css', 'utf8');
const cssClasses = new Set();

// Match CSS class selectors: .classname {
const cssRegex = /\.([a-zA-Z][a-zA-Z0-9_-]*)\s*[{,]/g;
let match;
while ((match = cssRegex.exec(cssContent)) !== null) {
  cssClasses.add(match[1]);
}

console.log('CSS classes defined:', cssClasses.size);

// Get all classes used in JS/HTML
const usedClasses = new Set();
function scanDir(dir) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) continue;
    if (!file.endsWith('.js') && !file.endsWith('.html')) continue;
    const content = fs.readFileSync(fullPath, 'utf8');
    const regex = /class\s*=\s*['"]([^'"]*)['"]/g;
    let m;
    while ((m = regex.exec(content)) !== null) {
      const cls = m[1].split(/\s+/).filter(c => c && !c.startsWith('${') && !c.includes('${') && !c.includes('==='));
      for (const c of cls) usedClasses.add(c);
    }
  }
}

scanDir('C:\\Websites\\BEEF\\public');
scanDir('C:\\Websites\\BEEF');

console.log('Used classes (filtered):', usedClasses.size);

// Find missing
const missing = [...usedClasses].filter(c => !cssClasses.has(c));
console.log('\nMissing from styles.css:');
missing.sort().forEach(c => console.log(c));
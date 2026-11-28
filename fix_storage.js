const fs = require('fs');
const content = fs.readFileSync('C:\\Websites\\BEEF\\public\\app.js', 'utf8');
const old = "window.addEventListener('storage', (e) => {\n  if (e.key !== 'sb26_frozen_users') return;\n  setPageTitle();\n  if (isFrozen(me.username) && !document.querySelector('.sb-freeze-overlay')) {\n    const info = getFrozenMap()[me.username];\n    showFreezeOverlay(info?.reason);\n    try { sessionStorage.setItem('sb26_frozen', '1'); } catch (_) {}\n  } else if (!isFrozen(me.username) && document.querySelector('.sb-freeze-overlay')) {\n    hideFreezeOverlay();\n    try { sessionStorage.removeItem('sb26_frozen'); } catch (_) {}\n  }\n});";
if (content.includes(old)) {
  const newContent = content.replace(old, '');
  fs.writeFileSync('C:\\Websites\\BEEF\\public\\app.js', newContent, 'utf8');
  console.log('Replaced!');
} else {
  console.log('NOT FOUND');
}
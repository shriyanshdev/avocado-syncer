const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'src');
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(tsx|ts)$/.test(entry.name)) files.push(full);
  }
})(root);

const map = { '400': 'sans', '500': 'sansMedium', '600': 'sansSemi', '700': 'sansBold', '800': 'sansBold', '900': 'sansBold' };
let touched = [];

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  if (!/fontWeight: '\d{3}'/.test(src)) continue;
  const before = src;
  src = src.replace(/fontWeight: '(\d{3})'/g, (m, w) => `fontFamily: fonts.${map[w] || 'sansSemi'}`);
  // ensure import includes fonts
  src = src.replace(/import \{([^}]*)\} from '((?:\.\.?\/)+theme)';/g, (m, names, rel) => {
    if (/\bfonts\b/.test(names)) return m;
    const parts = names.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.includes('text')) parts.splice(parts.indexOf('text'), 0, 'fonts');
    else parts.push('fonts');
    return `import { ${parts.join(', ')} } from '${rel}';`;
  });
  if (src !== before) {
    fs.writeFileSync(file, src);
    touched.push(path.relative(root, file));
  }
}
console.log(touched.join('\n'));
console.log('files touched:', touched.length);

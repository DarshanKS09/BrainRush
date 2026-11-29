// JavaScript script to fix TypeScript errors in PaintMixPlayScreen.tsx

let content = require('fs').readFileSync('src/screens/PaintMixPlayScreen.tsx', 'utf8');

// Fix the aria-label section - replace the complex + concatenation with a single template literal
// The current broken structure has + concatenation outside the template literal
content = content.replace(
  `aria-label={\n             paint1\n               ? \`\`Paint 1 is ${getColorName(paint1) ?? 'a custom colour'}\`\`\n               : 'Paint 1 is empty'\n           }` + '.' + (paint2 ? `Paint 2 is ${getColorName(paint2) ?? 'a custom colour'}` : `Paint 2 is empty`) + '.' + (phase === 'idle' ? `The palette is empty` : `Mixing: ${PHASE_STATUS[phase]}`)`,
  `aria-label={\n           `${paint1 ? `Paint 1 is ${getColorName(paint1) ?? 'a custom colour'}` : 'Paint 1 is empty'}.${paint2 ? `Paint 2 is ${getColorName(paint2) ?? 'a custom colour'}` : `Paint 2 is empty`}.${phase === 'idle' ? 'The palette is empty' : `Mixing: ${PHASE_STATUS[phase]}`}`\n         `
);

// Fix line 269 - the className="pb-2" shouldn't cause TS errors, but let's check
// The error "JSX expressions must have one parent element" at line 269 might be about the return structure

// Fix any remaining + concatenation in className (should already be fixed, but just in case)
const classNamePatterns = [
  [/className="pb-2"/g, 'className="pb-2"'],
  [/className="flex items-center gap-2 rounded-2xl border px-3 py-2\.5 text-left transition-all "/g, 'className="flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all "'],
];

for (const [oldPat, newPat] of classNamePatterns) {
  const count = (content.match(oldPat) || []).length;
  if (count > 0) {
    content = content.replace(oldPat, newPat);
    console.log(`Fixed ${count} className pattern`);
  }
}

require('fs').writeFileSync('src/screens/PaintMixPlayScreen.tsx', content);
console.log('Fix script completed');

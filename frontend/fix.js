const fs = require('fs');
let content = fs.readFileSync('src/screens/PaintMixPlayScreen.tsx', 'utf8');

// Fix all className + concatenation patterns to template literals
const fixes = [
  // Line 632 - button slot classes
  [/className="flex items-center gap-2 rounded-2xl border px-3 py-2\.5 text-left transition-all " + \(active \? "border-neon-cyan\/60 bg-cyan-500\/10 shadow-glow" : " border-white\/10 bg-panel active:scale-\[0.98\]\) + \(animating \? " opacity-60" : ""/g, 'className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all ${active ? "border-neon-cyan/60 bg-cyan-500/10 shadow-glow" : " border-white/10 bg-panel active:scale-[0.98]"} ${animating ? "opacity-60" : ""}`'],
  // Line 663 - palette grid
  [/className="grid grid-cols-5 gap-2 min-\[380px\]\:grid-cols-6 sm:grid-cols-7 " + \(animating \? " opacity-50" : ""/g, 'className={`grid grid-cols-5 gap-2 min-[380px]:grid-cols-6 sm:grid-cols-7 ${animating ? " opacity-50" : ""}`'}],
  // Line 676 - palette buttons
  [/className="relative aspect-square w-full rounded-full border transition-transform duration-150 active:scale-90 " + \(selected \? "scale-105 border-white ring-2 ring-neon-cyan ring-offset-2 ring-offset-abyss" : " border-white\/20 hover:scale-105"/g, 'className={`relative aspect-square w-full rounded-full border transition-transform duration-150 active:scale-90 ${selected ? "scale-105 border-white ring-2 ring-neon-cyan ring-offset-2 ring-offset-abyss" : " border-white/20 hover:scale-105"}`'}],
  // Line 681 - color labels
  [/className="absolute inset-0 flex items-center justify-center text-sm font-black " + \(isLightHex\(paint\.hex\) \? " text-slate-900" : " text-white"/g, 'className={`absolute inset-0 flex items-center justify-center text-sm font-black ${isLightHex(paint.hex) ? " text-slate-900" : " text-white"}`'}],
  // Line 692 - custom color label
  [/className="relative aspect-square w-full cursor-pointer overflow-hidden rounded-full border border-dashed border-white\/40 transition-transform duration-150 active:scale-90 " + \(animating \? " pointer-events-none opacity-50" : ""/g, 'className={`relative aspect-square w-full cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 transition-transform duration-150 active:scale-90 ${animating ? " pointer-events-none opacity-50" : ""}`'}],
  // Line 718 - mix button
  [/className="mt-4 w-full rounded-2xl py-3\.5 text-sm font-black uppercase tracking-widest transition-all " + \(bothSelected && !animating \? " bg-gradient-to-r from-neon-purple via-fuchsia-500 to-neon-cyan text-white shadow-glow active:scale-\[0.98\]" : " cursor-not-allowed bg-navy text-slate-500"/g, 'className={`mt-4 w-full rounded-2xl py-3.5 text-sm font-black uppercase tracking-widest transition-all ${bothSelected && !animating ? " bg-gradient-to-r from-neon-purple via-fuchsia-500 to-neon-cyan text-white shadow-glow active:scale-[0.98]" : " cursor-not-allowed bg-navy text-slate-500"`'}],
];

let replaced = 0;
for (const [oldPat, newStr] of fixes) {
  const count = (content.match(oldPat) || []).length;
  if (count > 0) {
    content = content.replace(oldPat, newStr);
    replaced += count;
    console.log(`Replaced ${count} occurrences`);
  }
}

fs.writeFileSync('src/screens/PaintMixPlayScreen.tsx', content);
console.log(`Total replaced: ${replaced}`);
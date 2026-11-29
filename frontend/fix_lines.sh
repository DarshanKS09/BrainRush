#!/bin/bash
# Fix className + concatenation patterns by converting to template literals

# Read the file
content=$(cat src/screens/PaintMixPlayScreen.tsx)

# Fix line 632 - button slot classes
content=$(echo "$content" | sed '63s/.*/              className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all ${active ? "border-neon-cyan/60 bg-cyan-500/10 shadow-glow" : " border-white/10 bg-panel active:scale-[0.98]"} ${animating ? "opacity-60" : ""}`/')

# Fix line 663 - palette grid
content=$(echo "$content" | sed '66s/.*/          className={`grid grid-cols-5 gap-2 min-[380px]:grid-cols-6 sm:grid-cols-7 ${animating ? " opacity-50" : ""}`/')

# Fix line 676 - palette buttons
content=$(echo "$content" | sed '67s/.*/                className={`relative aspect-square w-full rounded-full border transition-transform duration-150 active:scale-90 ${selected ? "scale-105 border-white ring-2 ring-neon-cyan ring-offset-2 ring-offset-abyss" : " border-white/20 hover:scale-105"}`/')

# Fix line 681 - color labels
content=$(echo "$content" | sed '68s/.*/                    className={`absolute inset-0 flex items-center justify-center text-sm font-black ${isLightHex(paint.hex) ? " text-slate-900" : " text-white"}`/')

# Fix line 692 - custom color label
content=$(echo "$content" | sed '69s/.*/            className={`relative aspect-square w-full cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 transition-transform duration-150 active:scale-90 ${animating ? " pointer-events-none opacity-50" : ""}`/')

# Fix line 718 - mix button
content=$(echo "$content" | sed '71s/.*/          className={`mt-4 w-full rounded-2xl py-3.5 text-sm font-black uppercase tracking-widest transition-all ${bothSelected && !animating ? " bg-gradient-to-r from-neon-purple via-fuchsia-500 to-neon-cyan text-white shadow-glow active:scale-[0.98]" : " cursor-not-allowed bg-navy text-slate-500"`/')

# Write back
echo "$content" > src/screens/PaintMixPlayScreen.tsx
echo "Fixed $LINES lines"

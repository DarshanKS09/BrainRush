#!/usr/bin/env python
import sys

# Read the file
with open('src/screens/PaintMixPlayScreen.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

# The old gradient block
old_gradient = '<linearGradient id={`${uid}-wood`} x1="0" y1="0" x2="1" y2="0">\n              <stop offset="0%" stopColor="#8b5e3c" />\n              <stop offset="45%" stopColor="#d8a97a" />\n              <stop offset="100%" stopColor="#8b5e3c" />\n            </linearGradient>\n            <radialGradient id={`${uid}-floor`> cx="50%" cy="50%" r="50%">\n              <stop offset="0%" stopColor="#000000" stopOpacity="0.42" />\n              <stop offset="100%" stopColor="#000000" stopOpacity="0" />\n            </radialGradient>'

# The new gradient block
new_gradient = '<linearGradient id={`${uid}-blender-base`} x1="0" y1="0" x2="1" y2="0">\n              <stop offset="0%" stopColor="#787878" />\n              <stop offset="50%" stopColor="#5f5f5f" />\n              <stop offset="100%" stopColor="#3a3a3a" />\n            </linearGradient>\n            <linearGradient id={`${uid}-blender-sheen`} x1="0" y1="1" x2="0" y2="0">\n              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.3" />\n              <stop offset="50%" stopColor="#ffffff" stopOpacity="0.1" />\n              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />\n            </linearGradient>\n            <radialGradient id={`${uid}-floor`> cx="50%" cy="50%" r="50%">\n              <stop offset="0%" stopColor="#000000" stopOpacity="0.42" />\n              <stop offset="100%" stopColor="#000000" stopOpacity="0" />\n            </radialGradient>'

if old_gradient in content:
    content = content.replace(old_gradient, new_gradient)
    print('Gradient replacement: SUCCESS')
else:
    print('Gradient replacement: FAILED - old text not found exactly')
    idx = content.find("linearGradient id{$uid}-wood")
    if idx >= 0:
        print(f"Found at {idx}: {content[idx:idx+60]}")
    else:
        print("wood gradient pattern not found")

# Write back
with open('src/screens/PaintMixPlayScreen.tsx', 'w', encoding='utf-8') as f:
    f.write(content)

print('File written')

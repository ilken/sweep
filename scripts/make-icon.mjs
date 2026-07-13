// Renders build/icon.svg to build/icon.icns entirely offline
// (resvg for rasterizing, macOS iconutil for icns assembly).
import { Resvg } from '@resvg/resvg-js'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..')
const svg = fs.readFileSync(path.join(root, 'build', 'icon.svg'))
const iconset = path.join(root, 'build', 'icon.iconset')

fs.rmSync(iconset, { recursive: true, force: true })
fs.mkdirSync(iconset, { recursive: true })

const sizes = [16, 32, 128, 256, 512]
for (const size of sizes) {
  for (const scale of [1, 2]) {
    const px = size * scale
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: px } }).render().asPng()
    const suffix = scale === 2 ? '@2x' : ''
    fs.writeFileSync(path.join(iconset, `icon_${size}x${size}${suffix}.png`), png)
  }
}

execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(root, 'build', 'icon.icns')])
console.log('build/icon.icns written')

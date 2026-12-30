import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

function luminance(hex) {
  const digits = hex.length===3 ? hex.split('').map(x=>x+x).join('') : hex
  const [r,g,b] = digits.match(/../g).map(x=>{
    const v = parseInt(x,16)/255
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  })
  return r*.2126 + g*.7152 + b*.0722
}

const css = readFileSync('src/design/tokens.css','utf8')
for (const theme of ['light','dark']) test(theme+' text and status contrast',()=>{
  const block = css.split('[data-theme='+theme+']')[1].split('}')[0]
  const colors = Object.fromEntries(Array.from((css.split('}')[0]+block).matchAll(/--(\w+):#([\da-f]+)/g), m=>[m[1],luminance(m[2])]))
  colors.text ??= colors.ink
  for (const pair of ['text surface','green surface','danger surface','review surface',
                      'sub surface','sub canvas','sub bg','copper tint','text bg','text canvas']) {
    const [a,b] = pair.split(' ').map(x=>colors[x])
    const ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
    assert.ok(ratio>=4.5,pair+' '+ratio)
  }
})

#!/bin/sh
# Zostaví aplikáciu do docs/ (GitHub Pages) z src/: jeden HTML súbor + manifest, offline režim, ikony
set -e
cd "$(dirname "$0")"
python3 - <<'PY'
s=open('src/shell.html').read()
s=s.replace('/*PROC*/',open('src/proc.js').read()).replace('/*MAIN*/',open('src/main.js').read())
s=s.replace('<meta name="viewport" content="width=device-width,initial-scale=1">',
 '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
 '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="apple-touch-icon.png">\n'
 '<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n'
 '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<meta name="apple-mobile-web-app-title" content="PBS Analyzer">\n'
 '<meta name="theme-color" content="#18181b">')
s=s.replace('main{max-width:1100px;margin:0 auto;padding:14px max(3vw,12px) 40px}',
 'main{max-width:1100px;margin:0 auto;padding:calc(14px + env(safe-area-inset-top)) max(3vw,12px,env(safe-area-inset-right)) calc(40px + env(safe-area-inset-bottom)) max(3vw,12px,env(safe-area-inset-left))}')
s=s.replace('</body>','<script>if("serviceWorker" in navigator){navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).then(function(r){r.update()}).catch(function(){})}</script>\n</body>')
open('docs/index.html','w').write(s)
# verzia offline pamäte = verzia aplikácie, aby telefón po aktualizácii načítal novú
import re
ver=re.search(r"const VER = '([^']+)'",open('src/main.js').read()).group(1)
sw=open('docs/sw.js').read(); sw=re.sub(r"const CACHE = '[^']+';",f"const CACHE = 'wla-v{ver}';",sw); open('docs/sw.js','w').write(sw)
print('docs/index.html zostavené, verzia',ver)
PY

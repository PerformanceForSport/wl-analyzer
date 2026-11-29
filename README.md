# Weightlifting Analyzer

Analýza vzpierania z videa priamo v telefóne alebo počítači: dráha a rýchlosť činky, výška, pokles, slučka, čas podsedu, výkon a sila, uhly kreslené na videu.

**Aplikácia:** https://performanceforsport.github.io/wl-analyzer/

Videá sa nikam neodosielajú – všetko sa počíta v zariadení. Aplikácia funguje aj offline.

## Inštalácia do iPhonu
1. Otvor adresu vyššie v **Safari**.
2. Ťukni na **Zdieľať** (štvorec so šípkou) → **Pridať na plochu** → **Pridať**.
3. Spúšťaj ikonou **WL Analyzer** z plochy (celá obrazovka, bez lišty Safari).

## Ako sa používa
1. **Vybrať video** a **zostrihať** – po výbere sa otvorí krok Strih: potiahni začiatok a koniec na časovej osi (alebo tlačidlá / klávesy I, O) a stlač **Strihať a pokračovať**. Video sa naozaj vystrihne (bez prepočtu obrazu, kvalita ostáva), ďalej sa pracuje len s ním a uloží sa menšie. Nahrávaj zboku, telefón na statíve kolmo na pohyb, 3–4 m od vzpierača, čo najviac fps (60–240).
2. Voliteľne nastav úsek (**[ Začiatok tu / Koniec tu ]**), cvik, hmotnosť činky, vzpierača a výšku.
3. Kotúč sa **nájde automaticky** (žltý kruh). Ak nesedí: **Iný kotúč**, potiahni body, alebo **Označiť ručne**.
4. **2. Analyzovať** → dráha činky farbená rýchlosťou, graf, metriky, upozornenia.

## Ako to funguje
- Detekcia kotúča: kruhy podľa hrán (Houghova transformácia s gradientom), polomer = väčšia poloos (natočený kotúč je elipsa).
- Sledovanie: zo snímky na snímku vo farbe (normalizovaná korelácia RGB), vzor sa obnoví, keď prestane sedieť – zvládne otočenie osi v podsede aj rozmazanie.
- Mierka: priemer kotúča (štandardne 450 mm).
- Filter: Butterworth 4. rádu, 12 Hz, obojsmerne; rýchlosť a zrýchlenie z vyhladenej dráhy.
- Metriky a referencie podľa Cunanan et al. 2020, Nagao et al. 2019, 2022.

## Licencie
Strih videa používa [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) (`docs/ffmpeg/`): `@ffmpeg/ffmpeg` je pod licenciou MIT, `@ffmpeg/core` (FFmpeg skompilovaný do WebAssembly) pod GPL-2.0-or-later; zdrojový kód je na odkaze vyššie. Knižnica sa načíta až pri strihu ako samostatný súbor.

## Vývoj
```
src/shell.html   – vzhľad (HTML + CSS)
src/proc.js      – výpočty (filter, rýchlosti, metriky, výkon) – bez DOM, testovateľné v Node
src/main.js      – aplikácia (video, detekcia, sledovanie, kreslenie, graf)
build.sh         – zostaví docs/index.html pre GitHub Pages
tests/           – test výpočtov + generátory umelých videí so známou dráhou
```
Po zmene v `src/` spusti `./build.sh` a nahraj zmeny; GitHub Pages zverejní novú verziu do minúty.

Uložené analýzy: tlačidlo **Uložiť analýzu** (Cmd/Ctrl+S) a **Moje analýzy** – ukladajú sa len v danom zariadení (IndexedDB), spolu s videom.

Stav: prototyp v0.2 – pozri špecifikáciu v projekte Trénerská aplikácia.

# RTS prototip (PixiJS + deterministik sim)

```
npm install
npm run dev        # ishlab chiqish serveri
npm run build      # dist/index.html — bitta fayl
npm test           # sim testlari (determinizm, A*, xarita)
npm run headless   # simulyatsiyani brauzersiz ishga tushirish
```

## Tuzilma
- `src/sim/` — sof TypeScript, DOM/Pixi'ga bog'liq emas. Butun sonli (milli-tile) matematika,
  seed'li RNG, A*, jang, oddiy AI, holat hash'i. Keyin alohida paketga (`packages/sim`) ko'chiriladi.
- `src/sim/defs.ts` — birlik ta'riflari (ma'lumot). Keyinchalik mod tizimi shu jadvalni to'ldiradi.
- `src/game/` — PixiJS render, kamera, kiritish (sichqoncha + sensor).
- `src/main.ts` — o'yin sikli: har bir tikda `Command[]` -> `world.step(commands)`.

## Lockstep'ga tayyorlik
Hamma harakat `Command` orqali o'tadi va `cmdLog` ga tik raqami bilan yoziladi.
Tarmoq qo'shilganda `submit()` buyruqni relay serverga yuboradi, server tik bo'yicha
hammaga qaytaradi. "Determinizmni tekshirish" tugmasi buyruqlar jurnalidan o'yinni boshidan
qayta o'ynab, hash'ni solishtiradi.

## Qoidalar (desync'dan saqlanish)
- sim'da `float`, `Math.random`, `Math.sin/cos` yo'q; faqat butun sonlar;
- birliklar har doim id tartibida qayta ishlanadi;
- render faqat sim holatini o'qiydi, unga yozmaydi.

## Keyingi qadamlar
Capacitor (Android), Vue lobby, resurs/qurilish, minimap, fog of war, relay server.

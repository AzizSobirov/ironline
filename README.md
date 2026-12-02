# Ironline — RTS (PixiJS + deterministik sim)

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

## Boshqaruv (sichqoncha)
- **Chap tugma:** o'z birligini tanlash; tanlov bor bo'lsa bo'sh joy — yurish, dushman — hamma tanlanganlar hujum qiladi, quruvchi + resurs nuqtasi — ekstraktor. Shift — navbatga qo'shish.
- **Chap tugma bilan sudrash:** ramka bilan tanlash; ikki marta bosish — ekrandagi shu turdagilar.
- **O'ng tugma:** tanlovni bekor qilish; sudrash — kamerani surish. O'rta tugma ham suradi.
- **G'ildirak:** zoom; trackpad: ikki barmoq — surish, pinch — zoom. O'qlar va ekran cheti ham suradi.
- **Tugmalar:** A hujum-yurish, S to'xtat, P patrul, G qo'riqla, Del×2 o'zini portlatish, Ctrl/Alt+1..9 guruh, 1..9 guruhni tanlash, Space — oxirgi hujum joyi, Esc — bekor / pauza.

## LAN multiplayer (2–4 o'yinchi)

Xost kompyuterda (bitta Wi-Fi/tarmoqda):

```bash
npm run server          # relay server, port 8787 (LAN manzillarini chiqaradi)
npm run dev -- --host   # o'yin boshqa kompyuterlarga ham ochiladi
```

Boshqalar brauzerda `http://<xost-IP>:5173` ni ochadi → **Tarmoq o'yini** → server manzili = xost IP → **Ulanish**.
Ulangach xonalar ro'yxati chiqadi: **Xona yaratish** (yaratuvchi xost bo'ladi) yoki mavjud xonaga **Qo'shilish**.
Bitta serverda bir vaqtda bir nechta xona (16 tagacha) o'ynashi mumkin. Xost xarita, kredit, tuman va AI raqiblarni tanlab **Boshlash** ni bosadi.

**Qayta qo'shilish:** o'yin davomida aloqa uzilsa, o'yin avtomatik qayta ulanadi va o'yinchi o'z jamoasiga qaytadi
(server buyruqlar tarixini yuboradi, o'yin tez qayta o'ynab yetib oladi). Sahifa yopilib qayta ochilsa ham:
**Tarmoq o'yini → Ulanish** — o'sha o'yinga qaytasiz. Hamma uzilib qolsa ham o'yin serverda 3 daqiqa saqlanadi.
**Chiqish/Menyu** tugmasi bilan ataylab chiqqan o'yinchi qaytib kira olmaydi.

- Chat: o'yinda `Enter` (yuborish), `Esc` (yopish). Xabarlar yuqori chap burchakda chiqadi. AI raqiblar ham vaqti-vaqti bilan yozadi.
- Sinxronlash: deterministik lockstep (100 ms kirish kechikishi), har 20 tikda hash tekshiriladi.
- Tarmoq o'yinida tezlik va pauza o'chirilgan (menyu ochilsa ham o'yin davom etadi).

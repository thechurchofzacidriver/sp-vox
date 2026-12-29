# SP-VOX — سینت ووکودر

سینت ووکودر ۱۶/۲۴/۳۲ بانده آفلاین تحت وب برای پیوستن به خانواده سازهای `SP-GRAVITY`، `SP-CHROMA DJS` و `CHROMA Hybrid`.

## اجرا
بدون ابزار build: `index.html` را مستقیم باز کنید. برای نصب آفلاین، روی HTTPS یا `localhost` سرو کنید. اگر فایلی در `engine/` که worklet است تغییر کرد، `node tools_build.js` را اجرا کنید.


```bash
python3 -m http.server 8000
```

## تست هسته DSP
```bash
node tests/core.test.js
python3 tests/ui_smoke.py   # به playwright و chromium نیاز دارد
```

## مسیر سیگنال
- گفتار (ضبط، فایل، نمونه یا میکروفون زنده) → Gate → Comp → بانک تحلیل + مسیر صامت‌ها
- حامل استریوی ۸ صدا → Wow/Flutter → بانک بازسازی با شیفت فرمانت (`0.5x – 2.0x`)
- اشباع `SP-GRAVITY` → BODY / HIGH / MAGIC → اشباع نوار → پَن → دیلی Slap/Ping-Pong → `autoMix.fxIn` و `space.input`
- مستر `auto-mix` → PUSH (Limit یا Clip) → خروجی و ضبط WAV (PCM خام، ۱۶ بیت)

## منابع استفاده‌شده
- `engine/auto-mix.js`، `engine/space-engine.js`، `engine/dsp-worklet.js` و فونت وزیرمتن از `sp-gravity`
- منطق PolyBLEP، سرقت صدا و کیبورد از `Hybrid-Web-Synthesizer/index.html` (بدون کپی از `web/` یا `Source/`)
- `encodeWav16`، `LIMITER_CEIL`، `SCALES`/`ROOTS`، `voicing`/`name` و راهبرد `sw.js` از `sp-chroma-djs`

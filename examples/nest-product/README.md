# نمونه اتصال مستقل NestJS به Imbria

این برنامه خارج از هسته IAM اجرا می‌شود؛ رابط نمونه برای تیم محصول است، نه بخشی از سیستم احراز هویت مرکزی. دو نمونه با Client و دیتابیس، کلید امضا و origin متفاوت می‌توانند همزمان اجرا شوند. از SDK سمت سرور و کتابخانه استاندارد `openid-client` و `jose` استفاده شده است.

## راه‌اندازی

۱. در پنل Developer یک Confidential Client بسازید؛ Redirect URI دقیق `http://127.0.0.1:18086/callback` را ثبت کنید. برای محصول دوم پورت 18087، شناسه و Secret دیگری ثبت کنید. حساب باید عضو سازمان باشد؛ نقش و دسترسی محصول را تخصیص دهید.

۲. در ریشه ریپو `npm ci` و `npm run build` را اجرا کنید. Imbria را طبق README اصلی بالا بیاورید. برای نمونه:

```bash
npm run build -w @imbria/nest-product-example
cd examples/nest-product
cp .env.example .env
# تنظیم Client ID، Secret، Organization ID و کلید تصادفی مستقل در .env
npm start
```

در ویندوز از دستور `Copy-Item .env.example .env` استفاده کنید. در هیچ محیطی مقادیر Secret را Commit نکنید. `PRODUCT_SIGNING_KEY` باید دست‌کم ۳۲ بایت تصادفی base64url باشد؛ از کلید Imbria یا محصول دیگر استفاده نشود. برای نمونه دوم، تنظیمات را جدا وارد و مسیر db و port متفاوت انتخاب کنید؛ دو نمونه می‌توانند از یک build استفاده کنند. آدرس‌های HTTP صرفاً در loopback محیط غیرپروداکشن مجازند.

- `GET /login`: هدایت مرورگر به Imbria با state، nonce، PKCE و کد مجوز.
- `GET /callback`: مصرف یکتای transaction، اعتبارسنجی ID Token توسط کتابخانه OIDC، دریافت context از SDK.
- `GET /api/me`: شناسه محلی مستقل، پروفایل مرتبط، نقش‌ها و مجوزهای زنده محصول؛ بدون access token مرکزی.
- `GET /api/protected`: بررسی مجوز تنظیم‌شده در `PRODUCT_PERMISSION`.
- `POST /logout`: خروج محلی همان محصول؛ درخواست باید Origin محصول را داشته باشد. خروج جهانی در Imbria جداست.

پس از callback کاربر بر اساس (organization_id, identity_issuer, identity_subject) در SQLite محلی upsert می‌شود. تصدیق upstream مستلزم issuer، audience، sub و nonce و expiration معتبر است. JWT اختصاصی محصول در کوکی HttpOnly و در HTTPS با Secure نگه داشته می‌شود. نقش و PII در JWT محلی وجود ندارند؛ عمر آن حداکثر کمینه ۱۸۰ ثانیه، اعتبار ID token و access token مرکزی است. کلید و audience فقط همان محصول. نشست محلی server-side پس از تغییر مجوز، خروج یا ابطال مرکزی fail closed می‌شود؛ هر عملیات محافظت‌شده context تازه می‌گیرد. اطلاعات و شناسه محصول در DB مستقل حفظ می‌شود. هیچ حساب مرکزی یا جدول IAM در محصول ایجاد نمی‌شود.

## تست ادغام واقعی ایزوله

از ریشه ریپو: `npm run test:products`. دو پردازه Nest مستقل و Imbria روی پورت‌های loopback متفاوت، با دیتابیس مرکزی PGlite و دو SQLite موقت و کلیدهای تصادفی اجرا می‌شوند. داده ساختگی است.

سناریوهای تست: ورود مشترک (بدون درخواست رمز مجدد در محصول دوم)، scope متفاوت mobile، subject یکسان و local id متفاوت، JWT مستقل با exp محدود، رد JWT محصول دیگر، رد callback دستکاری‌شده و replay، خروج محلی مستقل، شناسه پایدار پس از ورود مجدد، رد دستور deny و توقف هر دو نشست هنگام لغو عضویت. دو SQLite در انتها پاک می‌شوند؛ هیچ پیامک یا تماس خارجی وجود ندارد.

## مرز نمونه

این نمونه آموزشی قابل اجرا با معماری سرور محصول است، نه نسخه آماده انتشار محصول. برای تولید باید state/session store مشترک چندنسخه‌ای با انقضا، مدیریت/چرخش کلید، کنترل سوءاستفاده و محافظت CSRF، TLS، policy retention، DB پایدار، سامانه پایش و تست امنیتی تهیه شود. نمونه refresh مرکزی ندارد، با اتمام نشست ورود مجدد استاندارد انجام می‌شود. عملیات با عدم دسترسی به Imbria متوقف می‌شود. برای لاگ و داده واقعی، حداقل‌سازی، عدم ثبت توکن و سیاست نگهداری الزامی است. خروج، فقط محلی است؛ لغو از Imbria با درخواست تازه اعتبارسنجی می‌شود.

مرجع قرارداد: [راهنمای محصول](../../docs/api/PRODUCT_INTEGRATION_FA.md).

## صندوق اختیاری downstream revocation
برای محصول Enterprise، در محیط سرور (نه مرورگر) تمام این چهار تنظیم را
اضافه کنید؛ اگر هیچ‌کدام وجود نداشته باشد رفتار قبلی حفظ می‌شود:

```
IMBRIA_DOWNSTREAM_PROVIDER=<provider-id>
IMBRIA_DOWNSTREAM_CLIENT_ID=<protected-reader-client-id>
IMBRIA_DOWNSTREAM_CLIENT_SECRET=<mounted-secret>
IMBRIA_DOWNSTREAM_RESOURCE=<reader-resource-id>
```

تنظیم خصوصی provider و permission محافظت‌شده در راهنمای Enterprise. نمونه
پس از احراز هویت، binding توکن همان محصول را ثبت می‌کند و پیش از صدور JWT
محلی در SQLite ذخیره می‌کند؛ worker هر ۱۰ ثانیه حداکثر ۱۰ صفحه ۵۰تایی
را می‌خواند، حذف نشست و tombstone را commit می‌کند و سپس ACK می‌دهد.
در زمان قطعی مسیر اصلی live check همچنان fail-closed است. نشست‌های RAM
بعد از restart خودکار معتبر نمی‌شوند و receipt SQLite باقی می‌ماند.
هیچ token و subject در صندوق SQLite نگهداری نمی‌شود.

# اتصال مستقل ASP.NET Core به Imbria

این مثال یک محصول مستقل .NET 8 با دیتابیس SQLite متعلق به خودش است، نه یکی از پنل‌های Imbria. کلید و secret محصول را از پرتال توسعه‌دهندگان بگیرید؛ هرگز در ریپو یا مرورگر ذخیره نکنید.

1. یک OAuth Client محرمانه (Confidential) در سازمان خود ایجاد کنید. Callback دقیق: `http://127.0.0.1:18087/callback` و Redirect خروج: `http://127.0.0.1:18087`.
2. متغیرهای نمونه در `.env.example` را در محیط اجرا یا IDE تنظیم کنید. secret و organization ID واقعی را از پرتال وارد کنید. HTTP فقط برای Development روی loopback مجاز است.
3. از ریشه ریپو اجرا کنید: `dotnet restore examples/dotnet-product --locked-mode` و `dotnet run --project examples/dotnet-product`.
4. مسیر `/login` محصول، فرایند OIDC Code+PKCE را شروع می‌کند. پس از ورود `/api/me` شناسه داخلی، تاریخ انقضای نشست و پروفایل معتبر Imbria را نشان می‌دهد. `/api/protected` مجوز محصول را در هر درخواست دوباره بررسی می‌کند. `POST /logout` با Origin خود محصول فقط نشست همین محصول را می‌بندد.

در این مثال middleware استاندارد ASP.NET Core مسئول correlation، state، nonce و PKCE است؛ درخواست مبادله کد با client_secret_basic انجام می‌شود و امضای RS256، JWKS، issuer، audience و expiry صراحتاً بررسی می‌شوند. SDK با Access Token معتبر، پروفایل مربوط به همان client، tenant و subject را دریافت می‌کند. جدول users با کلید یکتای (organization_id, identity_issuer, identity_subject) ساخته می‌شود؛ هیچ رمز یا توکن در آن قرار نمی‌گیرد. فیلدهای دریافت‌شده به scope بستگی دارند.

نشست مستقل، cookie امضاشده/رمزشده HttpOnly دارد و اطلاعات نشست و توکن مرکزی فقط در ticket store سمت سرور نگهداری می‌شوند. اعتبار نشست حداکثر ۱۸۰ ثانیه و کمتر از expiry مرکزی است. دسترسی با اعتبارسنجی زنده مرکزی به‌روز می‌ماند. این مثال از کلید Data Protection موقت و حافظه یک پردازه استفاده می‌کند؛ برای Production باید secret store، کلیدهای مستقل و پایدار، ticket store محدود و توزیع‌شده، HTTPS، reverse proxy قابل اعتماد و پایش اضافه شوند. توکن یک محصول برای محصول دیگر معتبر نیست؛ SSO بدون ورود دوباره فقط در tenant یکسان مجاز است.

## آزمون واقعی

از ریشه ریپو با Node 24 و .NET 8:

```sh
npm ci
npm run build
dotnet build examples/dotnet-product -c Release
npm run test:dotnet
npm run test:dotnet -- --cross-tenant
```

این آزمون Imbria و دو فرایند مستقل NestJS و ASP.NET Core را روی loopback با داده مصنوعی اجرا می‌کند. هیچ پیامک، سرویس پولی یا استقرار خارجی انجام نمی‌شود.

# نمونه اتصال مستقل محصول Laravel به Imbria

این مثال یک محصول مستقل Laravel 13.49 / PHP 8.3+ است، نه ماژول IAM. در کنار نمونه NestJS روی origin و SQLite مستقل اجرا می‌شود. از کتابخانه قفل‌شده `jumbojett/openid-connect-php` برای OIDC و اعتبارسنجی امضا و از SDK Laravel مرکزی برای دریافت context استفاده می‌کند. قرارداد هویت مرکزی و [مستندات فنی اتصال محصول](../../docs/api/PRODUCT_INTEGRATION_FA.md) مشترک‌اند.

## نصب و اجرای نمونه

۱. در پنل Developer از نوع confidential یک Client مستقل ثبت کنید. برای مثال، callback دقیق `http://127.0.0.1:18087/callback` و شناسه `company-laravel`. سازمان، کاربر و نقش دارای مجوز `tickets.read` را تعریف کنید. Imbria را طبق README اصلی بالا بیاورید.

۲. روی PHP 8.3 یا بالاتر به همراه Composer و افزونه‌های Laravel و PDO SQLite، از پوشه نمونه:

```bash
composer install --no-dev --no-scripts
cp .env.example .env
php -r "echo 'base64:',base64_encode(random_bytes(32)),PHP_EOL;"
```

در ویندوز برای کپی فایل از `Copy-Item .env.example .env` استفاده کنید. مقدار تصادفی خروجی را به `APP_KEY`، Client Secret و شناسه سازمان واقعی را در تنظیمات محلی خودتان قرار دهید. کلید و دیتابیس مستقل هر محصول ضروری است. هیچ‌یک را Commit نکنید. اگر نمایش موبایل لازم است، فقط با scope رضایت‌گرفته‌شده `phone` درخواست کنید. سپس:

```bash
php -S 127.0.0.1:18087 -t public public/index.php
```

مرورگر را روی `http://127.0.0.1:18087/login` باز کنید. پس از ورود، مثال `/api/me` را نمایش می‌دهد. HTTP صرفاً در loopback محیط local/testing فعال است؛ PHP Dev Server را برای استقرار واقعی استفاده نکنید.

- `GET /login`: ورود OIDC با state، nonce و PKCE S256.
- `GET /callback`: مصرف یکتای transaction؛ کد فقط پس از اعتبارسنجی state با کتابخانه استاندارد مبادله می‌شود؛ امضای RS256 با JWKS همان issuer و exp/audience/nonce بررسی می‌شوند.
- `GET /api/me`: شناسه محلی، context مجاز و مدت نشست، بدون Access Token مرکزی.
- `GET /api/protected`: بررسی مجوز تنظیم‌شده در `PRODUCT_PERMISSION` به‌صورت زنده.
- `POST /logout`: خروج محلی با CSRF Token لاراول (مقدار `csrfToken` از `/api/me` در هدر `X-CSRF-TOKEN`) و Origin دقیق محصول؛ SSO مرکزی را پایان نمی‌دهد.

## مالکیت داده و نشست

ردیف کاربر در SQLite این محصول با کلید یکتا (organization_id, identity_issuer, identity_subject) نگاشت می‌شود و هنگام ورود مجدد به روز می‌شود. اطلاعات mutable مانند نام کاربری یا موبایل شناسه نیستند. رمز عبور، OTP، توکن مرکزی و دسترسی‌ها وارد جدول users نمی‌شوند.

نشست محلی **Laravel server-side encrypted file session** با کوکی مستقل HttpOnly و در HTTPS با Secure، چرخش شناسه در ورود و حذف در خروج، حداکثر ۱۸۰ ثانیه و کمتر از عمر توکن‌های مرکزی است. مانند مثال NestJS، APP_KEY مستقل ضروری است. توکن upstream در فایل نشست رمز‌شده سرور، نه مرورگر، نگه‌داری می‌شود. هر درخواست حساس مجوز و عضویت فعلی را از Imbria بررسی می‌کند. در صورت قطع ارتباط یا ابطال، نشست محلی رد می‌شود. هیچ داده مرکزی یا رمز عبور مشترک با محصول وجود ندارد.

## آزمون ادغام ایزوله

`composer install --no-dev --no-scripts` در همین پوشه؛ سپس از ریشه:

```bash
npm ci
npm run build
npm run test:laravel
```

این آزمون، Imbria به همراه پردازه‌های NestJS و Laravel روی سه origin محلی را اجرا می‌کند. SQLite و فایل‌های نشست موقت، Clientها، حساب و کلیدها همگی ساختگی هستند. SSO بین دو زبان، جداسازی scope و مجوز، عدم پذیرش نشست/JWT محصول دیگر، رد cookie دستکاری‌شده و replay callback، CSRF و Origin، خروج مستقل، نگاشت پایدار بعد از تغییر username و کنترل زنده deny/لغو عضویت را بررسی می‌کند. هیچ SMS یا سرویس خارجی واقعی استفاده نمی‌شود.

مرز این مثال: file session و cache lock برای اجرای تک‌نمونه، بدون refresh یا HA و بدون ادعای آمادگی production. در انتشار واقعی، storage و قفل توزیع‌شده، مدیریت کلید، کنترل سوءاستفاده، TLS و عدم ثبت query string callback در access log، سیاست نگهداری و آزمون بار لازم است. نسخه قفل‌شده کتابخانه OIDC روی PHP 8.4 هشدارهای syntax deprecation وابسته به نسخه دارد؛ تست runtime و audit موفق، اما برای عرضه عملیاتی باید کتابخانه به نسخه پشتیبانی‌شده جدید ارتقا و دوباره ارزیابی شود.

مراجع کتابخانه: [Laravel 13](https://laravel.com/docs/13.x) و [OpenID Connect PHP](https://github.com/jumbojett/OpenID-Connect-PHP).

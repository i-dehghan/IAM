# چک‌لیست امنیت Imbria برای پایلوت

این چک‌لیست نتایج آزمون‌های داخلی را از پذیرش امنیتی محیط انتشار جدا می‌کند.
هیچ آزمون نفوذ مستقل یا گواهی امنیت Production ادعا نمی‌شود.

| مرز امنیتی | رفتار مورد انتظار | پوشش خودکار |
|---|---|---|
| Tenant و Client | ورود مجدد برای Tenant متفاوت؛ توکن محصول A برای B معتبر نیست | HTTP، Chromium، NestJS/Laravel/.NET |
| پروفایل و ACL | اعتبارسنجی issuer/subject/client/tenant/expiry و scope؛ deny بر allow اولویت دارد | HTTP و SDK و محصول مستقل |
| Token substitution | ID/Refresh یا Access Token جعلی نباید به API پروفایل دسترسی بدهد | HTTP |
| Authorization Code | PKCE، state، nonce، Redirect URI دقیق، جلوگیری از Replay | HTTP و نمونه‌های مستقل |
| Refresh Token | Client دیگر رد شود، چرخش، رد استفاده مجدد و ابطال خانواده Grant | HTTP با consent صریح offline_access |
| Wordlist/Brute force | سهمیه یک حساب با ایمیل/نام کاربری/شماره موبایل عوض نشود | هشت تلاش ناموفق با alias و IP متفاوت، تلاش نهم 429 |
| نشست محلی | کلید و audience/session مستقل؛ پایان نشست فقط همان محصول؛ کنترل زنده عضویت | نمونه‌های مستقل |
| Secret و API key | نمایش یک بار، Scope و tenant، چرخش و ابطال | HTTP و Chromium |
| داده نمایشی Tenant | پاسخ دیررس Tenant قبلی یا secret نباید در Tenant جدید ظاهر شود | Chromium با درخواست تأخیردار |
| Hardening | Referrer-Policy و nosniff روی مسیرهای OIDC، HSTS در Production | HTTP و بازبینی تنظیمات |
| Dependency | قفل وابستگی‌ها؛ اسکن npm و NuGet | Build و CI |

### دروازه پیش از Production

- مالک دامنه، TLS و reverse proxy را تعیین کند؛ ingress نباید API داخلی را مستقیم در اینترنت منتشر کند. هدرهای Forwarded نامعتبر در پروکسی حذف شوند.
- کلیدهای امضا و cookie، OTP، Google، SMTP، Kavenegar از secret manager وارد شوند؛ گردش و بازیابی کلید در محیط ایزوله تمرین شود.
- آزمایش نفوذ مستقل بر روی محیط مجاز پایلوت (OIDC، CSRF، SSRF، مدیریت tenant، استقرار و تنظیمات) و بررسی تهدیدهای سازمانی انجام شود.
- حد و مرز SLA، نرخ فشار و ظرفیت موردنیاز سازمان تعیین شود. هیچ آزمون آزمایشگاهی جایگزین پذیرش عملیاتی یا ممیزی خارجی نیست.

آزمون‌ها تنها با حساب‌های مصنوعی انجام می‌شوند. اجرای سرویس واقعی یا ارسال پیام/ایمیل خارج از محدوده این چک‌لیست است.

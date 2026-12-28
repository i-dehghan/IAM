# پایلوت ایزوله Imbria با HTTPS

این مسیر فقط برای داده مصنوعی در Sandbox است، نه Production. حالت صریح
`IMBRIA_SANDBOX_TLS=1` الزام HTTPS، PostgreSQL اختصاصی، فایل کلید مستقل،
کوکی Secure، HSTS و ورودی پروکسی محلی را به حالت صندوق آزمایشی اضافه می‌کند.
OTP و ایمیل فقط در صندوق مدیریت قابل مشاهده‌اند. Google، Kavenegar، SMTP و
CAPTCHA واقعی در این حالت فعال نمی‌شوند. حالت Production همچنان صندوق
آزمایشی و OTP تستی را رد می‌کند؛ با تغییر نام محیط نمی‌توان آن را فعال کرد.

## پیش‌نیاز و نصب

۱. یک میزبان Linux اختصاصی با دسترسی محدود شبکه/VPN برای تیم پایلوت، Node.js 24،
PostgreSQL جداگانه، نام DNS و گواهی معتبر مخصوص Sandbox فراهم کنید. DB و API
پورت عمومی نداشته باشند؛ فقط پروکسی HTTPS در شبکه مجاز. این راهنما برای
میزبان مورد اعتماد و تک‌پروکسی (نه CDN یا چند hop) است.

۲. نسخه تأییدشده را در `/opt/imbria` بسازید:
`npm ci` و `npm run build`. کد و dependencyها بعد از ساخت برای کاربر
سرویس فقط خواندنی باشند. کاربر غیر root به نام imbria و دایرکتوری خصوصی
`/var/lib/imbria` با مالکیت او و مجوز 0700 بسازید.

۳. فایل خصوصی `/etc/imbria/sandbox.env` با مجوز محدود ایجاد کنید؛ مقادیر
نمونه زیر فقط الگو هستند، DB و کلید از Production کپی نشوند.

```dotenv
NODE_ENV=development
IMBRIA_SANDBOX_TLS=1
PUBLIC_ORIGIN=https://sandbox.example.test
PORT=8080
IMBRIA_BIND_HOST=127.0.0.1
DATABASE_URL=postgresql://SANDBOX_USER:REPLACE_WITH_PRIVATE_PASSWORD@127.0.0.1:5432/imbria_sandbox
IAM_SECRETS_FILE=/var/lib/imbria/secrets.json
OTP_MODE=sandbox
EMAIL_MODE=sandbox
CAPTCHA_MODE=disabled
```

۴. **یک‌بار** با کاربر imbria و همین env خصوصی، ایمیل مصنوعی مدیر
و رمز تصادفی حداقل ۱۶ نویسه را از secret manager به ترتیب
`IAM_BOOTSTRAP_EMAIL` و `IAM_BOOTSTRAP_PASSWORD` به فرایند setup بدهید.
`node apps/api/dist/setup.js` اجرا شود. رمز صریح الزامی است و چاپ نمی‌شود؛
پس از موفقیت متغیرهای bootstrap را از env سرویس حذف کنید. اجرای مجدد
داده و کلید موجود را حفظ می‌کند. فایل کلید را امن و مستقل نسخه‌برداری کنید.
اگر DB سابقه دارد، قبل از هر migration نسخه پشتیبان تهیه کنید.

۵. نمونه فایل‌های `deploy/sandbox/*.service.example` را پس از تطبیق مسیر،
مالکیت و Node در systemd نصب کنید. سرویس API و Audit را بالا بیاورید.
نمونه Nginx همان پوشه را با دامنه و گواهی واقعی Sandbox تنظیم کنید،
`nginx -t` و سپس reload. هر هدر Forwarded/X-Forwarded-* ورودی
که استفاده می‌شود باید حذف یا بازنویسی شود. API با bind عمومی بالا نمی‌آید.
هیچ دسترسی عمومی به metrics، health یا پورت 8080 ندهید. محلی:
`curl --fail http://127.0.0.1:8080/health/ready`. از کلاینت دارای CA معتبر:
`curl --fail https://YOUR_SANDBOX_HOST/oidc/.well-known/openid-configuration`.
issuer باید دقیقاً `https://YOUR_SANDBOX_HOST/oidc` باشد؛ -k پذیرفته نیست.

۶. ورود به Console، ایجاد دو Tenant مصنوعی و ثبت callback دقیق محصولات،
OTP از صندوق مدیریت، SSO در Tenant یکسان، login_required در Tenant دیگر،
ابطال دسترسی و خروج، بررسی کوکی Secure/HttpOnly و سلامت سرویس را در مقصد
تأیید کنید. گزارش نتیجه و خطاها بدون توکن یا رمز ثبت شود.

## بازگشت و دروازه انتشار

قبل از به‌روزرسانی، نسخه image/code و DB و کلیدهای همان محیط را ثبت و
پشتیبان بگیرید. در صورت شکست استقرار تازه، سرویس را متوقف و نسخه سالم قبلی
را فقط در صورت سازگاری schema بازگردانید. بدون تأیید، DB/کلید را حذف یا
restore روی اطلاعات قبلی نکنید. این مرحله schema جدید ندارد.

گیت CI با گواهی موقت loopback و PostgreSQL ایزوله TLS را واقعاً آزمایش
می‌کند: بازنویسی هدر جعلی، رد HTTP مستقیم، issuer و کوکی Secure، SSO و
ACL بین دو replica. پروکسی گیت Node HTTPS است؛ نصب واقعی Nginx/systemd،
DNS، CA معتبر مقصد، محدودیت شبکه، حساب محصول واقعی و ارزیابی نفوذ/HA
مقصد هنوز نیازمند دسترسی و تأیید اپراتور است.

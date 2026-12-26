# راهنمای SaaS ایمبریا

- صفحه عمومی `/account/onboard`: ثبت درخواست ایجاد سازمان با نام، شناسه و ایمیل.
- `POST /api/v1/saas/signup`: پاسخ عمومی پذیرفته‌شده، ساخت لینک یک‌بارمصرف ۶۰ دقیقه‌ای؛ بدون ایجاد سازمان قبل از تأیید ایمیل. در Sandbox فقط پیام در صندوق مدیر قابل مشاهده است.
- `POST /api/v1/saas/signup/accept`: توکن لینک، نام و رمز. مالک سازمان عضویت مدیر سازمانی می‌گیرد نه مدیریت کل پلتفرم. برای حساب موجود رمز فعلی لازم است.
- `GET /api/v1/saas/plans`: پلن‌های قابل انتخاب؛ فعلاً قیمت یا پرداخت نداریم.
- `GET /api/v1/saas/organizations/:org`: سهمیه و مصرف سازمان، محدود به مدیر مجاز.
- `POST /api/v1/saas/plans` و `PATCH /api/v1/saas/organizations/:org/plan`: فقط مدیر کل؛ سهمیه کاربر، برنامه، کلید فعال و درخواست مجاز ماهانه.
- `PATCH /api/v1/saas/organizations/:org/branding`: نام و رنگ معتبر سازمان برای صفحه ورود محصول.
- `POST /api/v1/saas/organizations/:org/domains`: ثبت چالش TXT یک‌بارمصرف با مهلت ۲۴ ساعت.
- `POST /api/v1/saas/organizations/:org/domains/verify`: تأیید مالکیت DNS. ایجاد گواهی TLS یا مسیریابی خودکار انجام نمی‌شود.

پلن Starter برای سازمان جدید فعال است. سازمان‌های قبلی بدون حذف یا تغییر داده، تا تخصیص صریح پلن نامحدود می‌مانند. سهمیه‌ها توسط PostgreSQL و تراکنش کنترل می‌شوند؛ زمان ماه UTC است. هیچ خرید، هزینه یا پیام واقعی بدون تنظیم مجاز انجام نمی‌شود.

## نام داخلی Imbria

نام workspace ها `@imbria/api` و `@imbria/console`، نام SDK های اصلی `ImbriaClient`، بسته Node `@imbria/client`، بسته Laravel `imbria/laravel-client` و اسمبلی .NET `Imbria.Client` هستند. نام قدیمی کلاس SDK در namespace جدید به‌صورت alias باقی مانده است. شناسه‌های پنل داخلی `imbria-console`، `imbria-account`، `imbria-developer` و audience سرویس `urn:imbria:api:<client-id>` است. کاربر باید پس از تغییر مجدداً وارد شود؛ شناسه‌های قبلی محفوظ و غیرقابل ثبت‌اند. کلید جدید با پیشوند `imbk_` ساخته می‌شود؛ کلید قبلی معتبر تا انقضا یا لغو می‌ماند. نام متغیرهای محیطی IAM، مسیرهای API و issuer حفظ شده‌اند. مخزن GitHub تغییر نام نداده است.

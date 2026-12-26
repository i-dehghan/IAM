# راهنمای اجرایی زیرساخت Imbria

## معماری و پردازش

Identity، OpenID Connect و Directory/ACL در هسته تراکنشی باقی می‌مانند. پردازش SMS، ایمیل و Audit فرآیندهای مستقل هستند. این معماری آماده استخراج سرویس است؛ هنوز ادعای میکروسرویس مستقل با دیتابیس جدا یا HA عملیاتی نداریم.

- `npm run worker:audit`: نیازمند PostgreSQL مشترک. ثبت رویداد و outbox در یک دستور اتمیک انجام می‌شود. worker با `FOR UPDATE SKIP LOCKED` رویدادهای آماده را پردازش و در projection با کلید یکتا ذخیره می‌کند؛ پردازش مجدد بی‌خطر است. در صورت شکست تراکنش، رویداد باقی می‌ماند. سابقه قبلی یک‌بار به outbox افزوده می‌شود. گزارش موجود از جدول اصلی خوانده می‌شود تا تأخیر worker باعث ناپدید شدن گزارش نشود.
- `IMBRIA_REDIS_URL` کاملاً اختیاری؛ فقط برای کاتالوگ عمومی پلن با TTL حداکثر ۳۰ ثانیه. قطعی، پاسخ خراب یا تأخیر Redis باعث خواندن PostgreSQL می‌شود. تصمیم‌های هویتی، ابطال، نشست، CAPTCHA، سهمیه و ACL همیشه از DB و سیاست جاری می‌آیند؛ هرگز از Redis.
- `/health/live` زنده بودن فرایند، `/health/ready` پاسخ 503 در زمان نبود DB. `/metrics` فقط با توکن تصادفی حداقل ۳۲ نویسه در `IMBRIA_METRICS_TOKEN`؛ بدون توکن معتبر 404. متریک Prometheus فقط شمارش/مدت‌زمان بر اساس گروه مسیر و وضعیت و تعداد رویدادهای در صف است؛ بدون نام، شناسه، URL خام، شماره تلفن یا کلید. Endpoint را فقط در شبکه خصوصی پایش قرار دهید.
- Migration PostgreSQL با advisory transaction lock سریالی است. به‌روزرسانی‌ها افزایشی هستند و داده قبلی حذف نمی‌شود.

## اجرای Docker فقط برای محیط محلی یا Sandbox

Docker و Compose را نصب کنید. رمز تصادفی صرفاً محلی ترجیحاً هگزادسیمال در فایل `.env.compose` (در Git ثبت نمی‌شود) قرار دهید:

```dotenv
IMBRIA_POSTGRES_PASSWORD=your_random_hex_password
```

```sh
docker compose --env-file .env.compose up -d --build --wait api audit-worker
docker compose --env-file .env.compose logs setup
```

رمز مدیر اولیه یک‌بار در خروجی setup ظاهر می‌شود. از http://localhost:8080/console وارد شوید. پیامک و ایمیل در Sandbox باقی می‌مانند؛ هیچ ترافیک واقعی ارسال نمی‌شود. PostgreSQL و Redis پورت عمومی ندارند، API فقط روی Loopback میزبان نگاشت شده، app با کاربر غیر root اجرا می‌شود. Volume های دیتابیس و کلیدها باقی می‌مانند. برای توقف `docker compose stop` کافی است؛ volume را حذف نکنید.

## پشتیبان‌گیری و آمادگی انتشار

`scripts/backup-restore-ci.mjs` فقط در دیتابیس disposable با آدرس localhost و نام ختم‌شونده به _ci اجازه اجرا دارد؛ با pg_dump/pg_restore PostgreSQL 17 نسخه آزمایشی جدا ایجاد می‌کند، تعداد رکورد و digest هر جدول را مقایسه و فقط دیتابیس موقت خود را پاک می‌کند. در محیط واقعی backup رمزنگاری‌شده را در storage جدا، با retention و کنترل دسترسی نگهداری کنید؛ کلیدهای امضا و cookie/OTP را جداگانه با secret manager نسخه‌برداری کنید. آزمون بازیابی روی محیط ایزوله باید پیش از هر go-live انجام شود.

قبل از Production: TLS ورودی و شبکه خصوصی، issuer نهایی، کلیدهای امن، PostgreSQL اختصاصی و پشتیبان، Redis TLS/ACL در صورت استفاده، حداقل دسترسی سرویس‌ها، پایش و تجمیع متریک چند replica، نگهداشت داده، نرخ واقعی و ظرفیت، بررسی نفوذ و HA تحت بار، تنظیم SMTP/Google/Kavenegar و تأیید مالک. Dockerfile صرفاً image قابل اجراست؛ production rollout یا گواهی و تنظیم دامنه واقعی انجام نشده است. برای انتشار image، digest تصویر پایه را در فرایند انتشار امن ثابت کنید.

**امنیت ingress:** در Production باید API تنها از reverse proxy مورد اعتماد قابل دسترسی باشد؛ پروکسی باید هدرهای Forwarded و X-Forwarded-* ورودی کاربر را حذف و خودش بازنویسی کند. درگاه مستقیم عمومی API یا اعتماد به proxy ناشناس مجاز نیست.

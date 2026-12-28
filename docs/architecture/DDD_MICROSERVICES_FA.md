# معماری Imbria: مرزهای دامنه و سرویس‌های قابل تحویل

## ساختار اجرایی
```mermaid
flowchart LR
  P[محصولات مستقل] -->|OIDC / OAuth / API| I[Identity Core]
  C[Console / Developer / Login] --> I
  X[صندوق پیامک Dev/Sandbox] -->|PKCE اختصاصی| I
  I --> D[(Identity PostgreSQL)]
  D -->|claim transactional outbox| R[SMS relay]
  R -->|private HTTPS v1| N[Notification service]
  N --> ND[(Notification PostgreSQL)]
  N -. configured provider only .-> S[SMS Provider]
  D -->|outbox lease| A[Audit relay]
  A -->|private HTTPS v1| Q[Audit service]
  Q --> AD[(Audit PostgreSQL)]
```

- **Identity Core** مرجع هویت، رمز عبور، OTP، MFA، نشست، صدور و ابطال توکن،
  سازمان و عضویت، برنامه‌ها، ACL و سیاست پلن است. در این نسخه Identity و
  تصمیم دسترسی از یک snapshot معتبر و تراکنش اتمیک استفاده می‌کنند. حتی
  اگر یک محصول ACL را انتخاب نکند، جداسازی tenant و اعتبار توکن اجباری است.
- **Access bounded context**: policy خالص دامنه، use case در Application،
  پورت AccessSnapshot و adapter PostgreSQL؛ controller فعلی صرفاً facade
  سازگار است. محاسبه سیاست پلن مستقل از ACL، تست ماتریس و منع وابستگی
  مستقیم لایه Application به SQL/HTTP در CI وجود دارد.
- **Product Catalog / Entitlements / Identity**: اعتبارسنجی مستقل دامنه
  (نسخه پلن، مبلغ عدد صحیح، ماژول‌ها، بازه قرارداد و موبایل ایران).
  مدیریت قدیمی و بخشی از use caseهای داخلی هنوز داخل Core هستند.
- **Notification service**: پروژه NestJS مستقل در services/notification،
  DB و اعتبارنامه مستقل، قرارداد نسخه‌دار سرویس‌به‌سرویس، ledger فقط
  شناسه و fingerprint کلیددار و وضعیت. OTP/شماره خام در سرویس ذخیره
  نمی‌شود. نتیجه نامشخص تکرار خودکار ندارد. ارسال واقعی تنها با تنظیم
  عملیاتی و تأیید جداگانه؛ مسیر Dev/Sandbox به inbox رمزنگاری‌شده می‌رود.
- **Audit service**: پروژه NestJS مستقل در services/audit، دیتابیس،
  کلید ورودی و کلید گزارش جدا، binding به issuer/instance/destination،
  metadata نسخه‌دار بدون subject آزاد، retry پایدار و idempotency،
  گزارش براساس سازمان صرفاً با credential اپراتور. تاریخچه اصلی Identity
  برای سازگاری و گزارش فوری محفوظ است.
- **رابط کاربری**: shared design system فارسی/RTL، تم روشن/تیره، سه
  context کاربردی (access-management، developer-directory، product-catalog)
  با پورت JSON و adapter Fetch. صندوق OTP ورودی Vite و client OIDC
  مستقل دارد؛ سایر پنل‌ها فعلاً build یکپارچه و قابل تحویل static هستند.
  UI نه مرجع دسترسی است و نه مجوز احراز هویت را صادر می‌کند.

## تحویل به تیم‌های محصول
هر سرویس مستقل، سورس، package-lock، تست، Dockerfile و README خودش را دارد.
دستور `npm run bundle:component -- notification ./out` (یا audit، identity،
console، inbox) آرشیو جدا و digest ایجاد می‌کند. قرارداد HTTP/OIDC
به زبان مصرف‌کننده وابسته نیست. [راهنمای تحویل](../../deploy/components/README.md).

## جهت وابستگی و ایمنی
Domain به Nest/React، HTTP و DB وابسته نیست. Application با قراردادها
صحبت می‌کند؛ Infrastructure adapter و Interface/controller نقطه ترکیب‌اند.
دسترسی **همیشه** با توکن همان tenant و همان app + عضویت فعال و، در صورت
فعال بودن، تقاطع ACL و قرارداد پلن تصمیم‌گیری می‌شود. هیچ cache یا remote
projection حق مثبت جدید به کاربر نمی‌دهد. Audit/Notification خارج از مرز
تراکنش از outbox استفاده می‌کنند؛ هیچ‌کدام به DB مرجع IAM متصل نمی‌شوند.
Relay در سمت Identity به outbox دسترسی دارد.

این مرحله دو microservice با مالکیت داده واقعی ایجاد می‌کند؛ نه ادعای
انتقال تمام ماژول‌های Core به DBهای مستقل یا Micro-Frontend کامل. تفکیک
credential/token/session به سرویس‌های متعدد یا بیرون بردن ACL بدون سازوکار
ابطال آنی، مسیرهای fail-open می‌سازد و عمداً انجام نشده است. در گام‌های
بعدی، Catalog/Billing، Federation و Directory می‌توانند با قرارداد صریح
و آزمون سازگاری استخراج شوند. از توزیع بدون دلیل تراکنش‌های حساس پرهیز شود.

### 0.21 — Billing fulfillment boundary
Billing در CorePlatform دارای Storage و Worker مستقل باقی می‌ماند. Identity
از طریق API نسخه‌دار و OAuth ماشین اختصاصی فقط فرمان قرارداد رایگان را
می‌پذیرد. هویت ماشین تحت کنترل اپراتور پلتفرم و نه فروشنده است؛ نگاشت صریح
شناسه نسخه Billing به محصول/سازمان و نسخه Imbria، رسید اتمیک و قفل محصول
مانع اعطای تکراری یا هم‌پوشان می‌شود. در Identity، domain rule، application
port و PostgreSQL adapter از یکدیگر جدا هستند؛ مسیر دسترسی همان snapshot
اتمیک ACL و پلن باقی می‌ماند. هیچ دفتر مالی یا دیتابیس مشترک اضافه نشده است.

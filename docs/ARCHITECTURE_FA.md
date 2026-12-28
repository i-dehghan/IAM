# معماری پیشنهادی پلتفرم IAM

هدف: یک محصول مستقل برای سازمان‌های مختلف، با ورود یکپارچه و مجوزهای جداگانه
هر محصول. هر سازمان یک Tenant است؛ کاربر هویت یکتا دارد و از طریق Membership
به سازمان‌ها و Role Assignment به محصولات دسترسی می‌گیرد.

## مدل استقرار

```mermaid
flowchart TD
    RP["محصولات .NET / PHP / Node"] -->|OIDC + PKCE| Edge["TLS / Gateway"]
    UI["React Management Console"] --> Edge
    Edge --> Core["NestJS Identity + Protocol"]
    Core --> ACL["Directory / Authorization"]
    Core --> DB[("PostgreSQL: identity, grants, tenants, ACL")]
    ACL --> DB
    Core --> Outbox[("OTP transactional outbox")]
    Outbox --> Worker["Independent SMS worker"]
    Worker --> SMS["Kavenegar"]
    Core --> Google["Google OIDC"]
    Core --> Audit["Audit events"]
    Audit -. "استخراج مستقل در مرحله بعد" .-> AuditSvc["Audit reporting service"]
```

در نسخه پایه Core و ACL دو ماژول با مرز مشخص در یک واحد استقرار هستند.
Worker پیامک یک فرآیند جداگانه واقعی است. Audit فعلاً در همان پایگاه ثبت
می‌شود. تفکیک سرویس‌ها به‌تدریج، بر اساس مالکیت داده، حجم و SLA انجام می‌شود.

## انتخاب Microservice-ready

تقسیم Login و Token و Session به سرویس‌های جدا از روز اول، هر ورود را به چند
تماس شبکه و هماهنگی وضعیت امنیتی تبدیل می‌کند. در عوض Login، صدور Code، نشست
و ابطال یک هسته سازگار باقی می‌مانند. اعلان و گزارش ماهیت غیرهمزمان دارند و
کاندیدای اول استخراج مستقل هستند. اگر ACL جدا شود، ابطال دسترسی باید
fail-closed باشد و قراردادهای سرویس و سازگاری تراکنش‌ها دقیق تعریف شود.

## انواع ورود

- نام کاربری / ایمیل / موبایل + رمز عبور.
- OTP: در محیط توسعه و Sandbox، صندوق پیامک مجزا فقط برای مدیر پلتفرم؛
  در محیط عملیاتی اتصال به ارائه‌دهنده از طریق Worker و Outbox.
- Google: Identity Federation با OIDC، state و nonce و PKCE؛ اتصال حساب با
  شناسه ثابت Google، نه آدرس ایمیل. فعال‌سازی واقعی نیازمند تنظیمات Google است.
- مرحله بعد: MFA و بازیابی، CAPTCHA، اتصال به IdP سازمانی، SAML و SCIM.

## تفکیک SaaS

در استقرار مشترک، تمام عملیات سازمان و محصول با Scope سمت سرور بررسی
می‌شود. برای مشتریان سازمانی حساس، استقرار اختصاصی با issuer، کلیدها و
پایگاه جداگانه قابل طراحی است. قابلیت‌های تجاری SaaS (پلن، سهمیه، دامنه
سفارشی، فرایند ثبت‌نام و پشتیبانی) در نسخه پایه تکمیل نشده‌اند.

نسخه اولیه با [OIDC engine](https://github.com/panva/node-oidc-provider)
پیاده شده و توسعه پروتکل اختصاصی رد شده است. جزئیات استدلال و مراجع رسمی:
[ADR 0001](adr/0001-service-boundaries.md).


### BYOI / Federation سازمانی (0.22)

برای سازمانی که مالک هویت خود است، Identity همچنان broker و issuer محصول
باقی می‌ماند، نه مالک credential واقعی. مسیر OIDC به IdP مورد تأیید اپراتور
با PKCE، state، nonce و JWKS، نگاشت مستعار Tenant-specific، JIT صریح و
guard پایدار enterprise-only اجرا می‌شود. هیچ پیوند حساب با email یا ورود
محلی هویت Federation وجود ندارد. این دامنه در مرز Identity/Session باقی
می‌ماند (نه سرویس مستقلی که امکان دور زدن بررسی نشست را بدهد). جداسازی
کامل داده در نصب Private و عدم انتقال داده خام در BYOI دو انتخاب متفاوت‌اند.

# اتصال ارائه‌دهندگان هویت و اعلان

در نسخه 0.4، Google، Kavenegar، Turnstile و SMTP به‌صورت تنظیمات
خصوصی استقرار فعال می‌شوند. حالت پیکربندی‌شده به‌معنی تحویل زنده نیست.
مدیر پلتفرم از بخش ارائه‌دهندگان یا `GET /api/v1/providers/status`
وضعیت تنظیمات و تعداد پیام‌ها در صف را بدون نمایش کلیدها می‌بیند.

## Google

یک OAuth Web Client اختصاصی IAM ایجاد کنید. Callback دقیق:
`PUBLIC_ORIGIN/federation/google/callback`.
کلیدها: `GOOGLE_CLIENT_ID` و `GOOGLE_CLIENT_SECRET`.
اتصال هویت با Google فقط به شناسه ثابت upstream انجام می‌شود، نه ایمیل.
کلید پروژه دیگری را استفاده نکنید.

## کاوه‌نگار

`OTP_MODE=kavenegar`، `KAVENEGAR_API_KEY` و
`KAVENEGAR_TEMPLATE` (VerifyLookup، شش رقم).
دیتابیس PostgreSQL اختصاصی و IP مجاز در پنل کاوه‌نگار لازم است.
`npm run worker` فرآیند جداگانه ارسال پیامک را اجرا می‌کند.

## ایمیل

`EMAIL_MODE=smtp`، اتصال PostgreSQL، `SMTP_HOST`،
`SMTP_PORT` (۵۸۷ STARTTLS اجباری یا ۴۶۵ TLS)،
`SMTP_USER`، `SMTP_PASSWORD` و `SMTP_FROM` با فرستنده مجاز.
برای CA خصوصی، مسیر فایل CA را با `SMTP_CA_FILE` بدهید.
اعتبارسنجی گواهی همیشه فعال است.
`npm run worker:email` فرآیند مستقل ارسال پیام دعوت و بازیابی است.
Outbox رمزنگاری‌شده در تراکنش حساب ایجاد می‌شود؛ Worker یک پیام را
اتمیک claim می‌کند. پاسخ نامشخص دوباره ارسال نمی‌شود. رد قطعی لینک
را باطل می‌کند؛ برای ارسال دوباره کاربر درخواست جدید ثبت می‌کند. پس از
ارسال یا نامشخص شدن، محتوای رمزنگاری‌شده پاک می‌شود.

## بررسی اتصال بدون ارسال پیام

پس از تنظیم اختصاصی در فایل محلی امن (نه Git)، دستورات زیر را اجرا کنید:

```bash
npm run build
npm run provider:check -- --smtp
npm run provider:check -- --google
npm run provider:check -- --kavenegar
```

این CLI به SMTP فقط برای اتصال TLS/احراز هویت، به Google برای Discovery، و
به کاوه‌نگار فقط برای حساب/info تماس می‌گیرد. هیچ پیامک یا ایمیلی ارسال
نمی‌کند. برای پذیرش واقعی باید با حساب/شماره/ایمیل تست مجاز و تأیید مالک،
ورود و تحویل انتها به انتها آزموده شوند. در این نسخه تست‌ها با Provider
شبیه‌سازی‌شده و Inbox Sandbox انجام شده‌اند.

مراجع:

- [Nodemailer SMTP](https://nodemailer.com/smtp.html)
- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)

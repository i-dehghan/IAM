# API ورود با UI اختصاصی (Bring your own login UI)

محصول می‌تواند تجربه کاربری خودش را طراحی کند، اما مسئول صدور توکن،
اعتبارسنجی OTP، نشست مشترک، ابطال و ACL همچنان IAM است. دو گزینه:

1. **محصول ثالث یا مستقل:** ورود استاندارد OIDC به صفحه IAM؛ ظاهر آن در
   استقرار اختصاصی قابل تغییر است. محصول رمز مشتری را دریافت نمی‌کند.
2. **UI ورود مورد اعتماد سازمان:** فرم‌های اختصاصی در یک Origin تحت کنترل
   همان سازمان و هم‌سایت صادرکننده اجرا می‌شوند. API نسخه‌دار IAM را
   فراخوانی می‌کنند؛ به طور پیش‌فرض این قابلیت بسته است.

در SaaS مشترک، مشتری ناشناس نباید صفحه‌ای در دامنه خودش برای دریافت رمز
هویت مشترک ایجاد کند. UI خارجی کد و رمز واردشده را بالقوه می‌بیند؛ فقط برای
سازمان مورد اعتماد و محیط ایزوله یا کنترل‌شده مجاز است. Origin را مالک
استقرار و مدیر پلتفرم تأیید می‌کنند؛ ادمین عادی Tenant اجازه ندارد آن را
تغییر دهد. برای شرکت‌های دیگر استقرار اختصاصی با issuer و دامنه جدا پیشنهاد
می‌شود. کوکی شخص ثالث و Password Grant را فعال نمی‌کنیم.

## تنظیم نمونه لوکال

در `.env`:

```dotenv
IAM_TRUSTED_LOGIN_UI_ORIGINS=http://localhost:5173
```

با توکن مدیریتی **مدیر پلتفرم** برای Product ثبت شده:

```http
PATCH /api/v1/organizations/{orgId}/applications/{clientId}/login-ui
Authorization: Bearer <console-admin-access-token>
Content-Type: application/json

{"origin":"http://localhost:5173"}
```

برای بازگشت به UI پیش‌فرض، `{"origin":null}`. آدرس Origin بدون مسیر یا
اسلش انتهایی است. در Production، HTTPS و هم‌سایت بودن الزامی است؛ برای
مثال issuer روی `iam.company.example` و renderer روی
`login.company.example`، با تأیید صریح اپراتور. آدرس wildcard پذیرفته
نمی‌شود.

نمونه مستقل و بدون React: `npm run example:login`. درخواستی برای
Client مربوطه به OIDC ارسال کنید؛ IAM مرورگر را به فرمی متفاوت از UI
پیش‌فرض هدایت می‌کند. نمونه سرور فقط روی loopback اجرا می‌شود.

## قرارداد

- Discovery استاندارد: `/oidc/.well-known/openid-configuration`
- Metadata API: `GET /api/v1/auth/config`
- OpenAPI JSON: `GET /api/v1/auth/openapi.json`
- فایل قابل ورود در Swagger Editor یا Postman: [login-v1.openapi.json](login-v1.openapi.json)

جریان صحیح:

1. Client با `authorization_code`، `code_challenge_method=S256`، state،
   nonce و redirect URI ثبت شده، مرورگر را به authorization endpoint
   هدایت می‌کند.
2. IAM در صورت نیاز یک interaction موقت و کوکی امضاشده ایجاد می‌کند.
   Renderer روی `/interaction/{uid}` نمایش داده می‌شود. در صورت وجود SSO
   و رضایت قبلی، شاید نیازی به صفحه ورود نباشد.
3. UI به API همین interaction با `credentials:'include'` تماس می‌گیرد.
   کوکی فقط توسط IAM صادر می‌شود؛ UID به تنهایی برای ورود کافی نیست.
4. نتیجه موفق حاوی `redirect` است. مرورگر به آن URL می‌رود تا جریان
   پروتکل کامل شود؛ هیچ توکنی مستقیماً از endpoint رمز/OTP برنمی‌گردد.
5. Client در callback خودش state را بررسی و code را همراه verifier به
   token endpoint ارسال می‌کند. محصول توکن خودش را دریافت می‌کند.

| روش           | Endpoint (زیر /interaction/{uid}/api/v1) | بدنه                 |
| ------------- | ---------------------------------------- | -------------------- |
| اطلاعات تعامل | GET /details                             | —                    |
| رمز عبور      | POST /password                           | identifier, password |
| درخواست OTP   | POST /otp/request                        | mobile               |
| تأیید OTP     | POST /otp/verify                         | code                 |
| Google        | POST /google                             | {}                   |
| رضایت         | POST /consent                            | accept (boolean)     |
| انصراف        | POST /cancel                             | {}                   |

نمونه TypeScript برای فرم سفارشی:

```ts
const interactionBase = `${iamOrigin}/interaction/${encodeURIComponent(uid)}/api/v1`;
const response = await fetch(`${interactionBase}/password`, {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ identifier, password }),
});
const result = await response.json();
if (!response.ok) throw new Error("Login failed");
window.location.assign(result.redirect);
```

در OTP درخواست اول فقط accepted می‌دهد، نه کد. کد تست در صندوق Sandbox
جداگانه است و کاربران باید آن را وارد کنند. در Google مرورگر به provider
هدایت می‌شود. همه خطاها باید در UI مناسب مدیریت شوند. توکن و رمز را در
localStorage یا ردیابی و لاگ‌ها ذخیره نکنید.

## API مصرف محصول

`GET /api/v1/access/me` برای هویت/محصول/سازمان و مجوزهای جاری؛
`POST /api/v1/access/check` با `{"permission":"orders.read"}` برای بررسی
مجوز. Bearer باید Access Token همان محصول باشد؛ ID Token برای API نیست.
محصول حق دسترسی به رکوردهای کسب‌وکار خودش را نیز سمت سرور بررسی می‌کند.

توجه: برای Confidential Client، BFF، introspection، service-to-service و
SDKهای .NET/PHP/Node، گیت‌های تولیدیِ جداگانه باقی‌اند. این API جایگزین
OAuth Password Grant نیست.

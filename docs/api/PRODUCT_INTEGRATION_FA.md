# قرارداد اتصال محصول به Imbria (v1)

محصول‌ها مالک منطق کسب‌وکار، نشست محلی و داده اختصاصی خود هستند. Imbria مرجع هویت و مجوزهای سازمان/محصول است. رمز عبور، OTP، کلید امضا یا refresh token مرکزی را کپی نکنید.

## جریان استاندارد

۱. از OIDC Discovery در `/oidc/.well-known/openid-configuration` و کتابخانه استاندارد برای Authorization Code + PKCE (S256) استفاده کنید؛ state، nonce، issuer، audience، امضای ID Token و انقضا را اعتبارسنجی کنید.
۲. توکن دسترسی همان محصول را در بک‌اند با Bearer به `GET /api/v1/profile` بفرستید. این توکن opaque است؛ ID Token یا API Key را به جای آن نفرستید. آدرس نمونه فقط local است.
۳. `issuer`، `subject` (مطابق sub در ID Token تاییدشده)، `application` و `organizationId` را با تنظیمات مورد اعتماد بک‌اند تطبیق دهید؛ از ورودی مرورگر قبول نکنید.
۴. شناسه پایدار محلی را با کلید یکتای (organizationId, issuer, subject) نگه دارید. نام کاربری، موبایل و ایمیل قابل تغییرند و کلید ارتباط نیستند.
۵. در صورت نیاز نشست/توکن محلی با issuer، audience و کلید مستقل خود محصول صادر کنید؛ انقضای آن حداکثر کمینه tokenExpiresAt و سقف نشست محلی باشد. توکن دسترسی مرکزی را داخل توکن محلی قرار ندهید. ابطال/تغییر نقش مرکزی در درخواست حساس با استعلام تازه بررسی شود؛ کش دسترسی مجاز نیست مگر با سیاست ابطال قابل اثبات.

## مرز Tenant و SSO (الزام امنیتی)

در Imbria، `organizationId` همان شناسه Tenant یا `tenant_id` است. کاربر می‌تواند عضویت فعال در چند Tenant داشته باشد، ولی این عضویت به معنی ورود مشترک بین آنها نیست.

- دو Client با سازمان یکسان: پس از احراز هویت برای آن Tenant، SSO مجاز است؛ Client دوم همچنان باید Authorization Code + PKCE، رضایت لازم و توکن جداگانه خودش را دریافت کند. استفاده مستقیم از توکن Client اول در Client دوم مجاز نیست.
- دو Client با سازمان متفاوت: احراز هویت مجدد در مقصد الزامی است (حتی همان subject و عضویت در هر دو). درخواست silent `prompt=none` با نشست Tenant دیگر، `login_required` می‌گیرد؛ هیچ کد یا توکن جدید صادر نمی‌شود. نشست‌های محصول قبلی فقط برای همان Client معتبر می‌مانند.
- سه پنل مدیریت/اکانت/توسعه‌دهنده یک realm پلتفرم مستقل دارند و ورود آنها اثبات ورود محصول هیچ Tenant نیست. نقش‌های مدیریتی هم به‌تنهایی مجوز محصول ایجاد نمی‌کنند.
- سرور Tenant را از ثبت Client معتبر و عضویت فعال می‌خواند، نه پارامتر frontend یا ادعای کاربر. در محصول، context برنامه و سازمان را با شناسه مورد اعتماد سمت سرور تطبیق دهید و دسترسی به منابع را با همان Tenant کنترل کنید.
- نشست‌های مرکزی قدیمی یا بدون binding معتبر بعد از به‌روزرسانی یک بار باید احراز هویت شوند. لغو عضویت binding همان Tenant و توکن‌های آن را باطل می‌کند؛ عضویت مجدد نیاز به ورود تازه دارد.

## اطلاعات بر اساس scope

| Scope | OIDC UserInfo | Product Profile |
| --- | --- | --- |
| openid | sub | issuer, subject, application, organizationId, tokenExpiresAt, roles, permissions, authorizationMode, planEntitlements |
| profile | name, preferred_username (اگر موجود) | name, username |
| email | email, email_verified | email, emailVerified |
| phone | phone_number (اگر موجود), phone_number_verified | mobile, mobileVerified |

فقط scope لازم را درخواست کنید. فیلد خارج از scope اصلاً بازگردانده نمی‌شود؛ username/mobile ممکن است null باشند. ثبت شماره یا رمز آزمایشی اثبات پایدار مالکیت نیست؛ mobileVerified و phone_number_verified تا زمان ایجاد شواهد معتبر false هستند. نقش‌ها فقط از برنامه و سازمان مربوط به توکن و عضویت فعال خوانده می‌شوند؛ نقش گروهی و مستقیم در لیست می‌آیند، ولی override صریح deny بر هر نقش مقدم است. تصمیم نهایی مجوز با permissions و کنترل منبع خود محصول است، نه نام نقش. توکن‌های مدیریت و ماشین برای profile مجاز نیستند.

نمونه پاسخ ساختگی (همه scopeهای بالا):

```json
{
  "issuer": "https://identity.example.test/oidc",
  "subject": "11111111-1111-4111-8111-111111111111",
  "application": "orders",
  "organizationId": "22222222-2222-4222-8222-222222222222",
  "tokenExpiresAt": 1893456300,
  "name": "Example User",
  "username": "example",
  "email": "user@example.test",
  "emailVerified": false,
  "mobile": "+989000000001",
  "mobileVerified": false,
  "roles": [{"id":"33333333-3333-4333-8333-333333333333","name":"reader"}],
  "permissions": ["orders.read"]
}
```

`tokenExpiresAt` ثانیه Unix (UTC) است، نه عمر باقی‌مانده. به روز بودن عضویت و مجوزها در هر فراخوانی از پایگاه داده بررسی می‌شود؛ پاسخ no-store است. برای بررسی تازه فقط مجوزها: `GET /api/v1/access/me`؛ برای تصمیم یک مجوز `POST /api/v1/access/check` با body مانند `{"permission":"orders.read"}`.

## SDK سمت سرور

Node: `await client.productContext(accessToken, {subject: validatedIdToken.sub, organizationId: trustedOrgId})`

PHP/Laravel: `$client->productContext($accessToken, $verifiedSubject, $trustedOrgId)`

.NET: `await client.ProductContext(accessToken, verifiedSubject, trustedOrgId, cancellationToken)`

SDK هویت، برنامه، سازمان و انقضا را بررسی می‌کند. خود SDK جایگزین کتابخانه استاندارد OIDC یا اعتبارسنجی ID Token نیست. در .NET HttpClient باید redirects غیرفعال داشته باشد. کلید و توکن را لاگ نکنید. پاسخ profile را فقط در بک‌اند محصول مورد اعتماد دریافت کنید.

مرجع ماشینی OpenAPI: `GET /api/v1/auth/product-openapi.json`.

مرجع استاندارد: [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html#ScopeClaims)، [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html).


## اشتراک سازمان و دسترسی مؤثر

نسخه 0.19، کاتالوگ قیمت/ماژول مستقل از عضویت و ACL است. در صورت فعال بودن
سیاست پلن برای application، مجوز مؤثر فقط اشتراک دو تصمیم است: ACL کاربر
(با اولویت Deny) و ماژول مجاز در اشتراک فعال کسب‌وکار. وجود role یا خرید
ماژول به تنهایی اجازه دسترسی نیست. پاسخ profile شامل `planEntitlements`
و آرایه `permissions` فیلترشده است، نه ACL خام. در حالت delegated /
identity_only، مجوز مرکزی خالی است؛ محصول باید ماژول را با
`POST /api/v1/access/plan/check` بررسی و نتیجه را با ACL محلی خودش ترکیب
کند. جزئیات قرارداد، دوره، لغو، نسخه ثابت و API کنترل‌پنل در
[راهنمای Entitlements](BUSINESS_ENTITLEMENTS_FA.md).

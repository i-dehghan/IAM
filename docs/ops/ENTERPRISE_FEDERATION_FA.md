# اتصال هویت سازمانی به Imbria (OIDC Federation / BYOI)

این مسیر برای شرکتی است که احراز هویت کاربران، گذرواژه، شماره تماس و
پروفایل واقعی را در IdP خود نگه می‌دارد. Imbria نقش broker دارد و پس از
احراز هویت سازمانی، توکن مستقل محصول را با issuer و tenant خودش صادر
می‌کند. این قابلیت **عدم انتقال اطلاعات هویتی خام** است، نه استقرار بدون
هیچ فراداده. برای سازمانی که حتی شناسه مستعار و عضویت هم نباید از محیط خودش
خارج شوند، استقرار Private Data Plane انتخاب صحیح است.

## مرز داده و اختیار

- درخواست به IdP بالادستی فقط scope برابر `openid` دارد. از UserInfo
  استفاده نمی‌شود؛ ایمیل، نام و شماره تلفن مندرج در توکن ورودی نیز ذخیره
  یا به محصول منتقل نمی‌شوند. توکن بالادستی ذخیره نمی‌شود.
- نگاشت مستعار از HMAC-SHA256 روی شناسه ثابت `sub`، مرجع مورد اعتماد،
  tenant و شناسه ارائه‌دهنده تشکیل می‌شود. در Imbria تنها UUID مستقل
  داخلی، HMAC شناسه بالادست، شناسه سازمان/عضویت و اطلاعات مجوز ذخیره
  می‌شوند. برای سازگاری جدول قبلی، ایمیل مصنوعی `<uuid>@enterprise.invalid`
  (تأییدنشده و غیرقابل ارسال) و نام عمومی `Enterprise member` ایجاد
  می‌شود. این ایمیل مصنوعی صرفاً در ذخیره‌سازی داخلی است؛ در API محصول email=null و در OIDC UserInfo/ID Token ادعای ایمیل/شماره/نام کاربری حذف می‌شود. رمز محلی تصادفی ناشناخته است و ورود محلی به این هویت مجاز نیست.
- هیچ اتصال حسابی براساس ایمیل/نام/شماره تلفن صورت نمی‌گیرد و هر tenant
  حتی با issuer و subject یکسان، UUID داخلی مستقل دارد. JIT اختیاری فقط
  برای ارائه‌دهنده صریحاً تأییدشده و دارای `allowJitProvisioning: true`
  فعال می‌شود، به کاربر فقط عضویت عادی می‌دهد، از سهمیه SaaS تبعیت
  می‌کند و نقش، ACL، پلن تجاری یا مجوز مدیریتی خودکار ایجاد نمی‌کند.
- با `allowJitProvisioning: false`، شناسه جدید رد می‌شود؛ شناسه مستعار
  موجود و فعال پس از احراز هویت موفق مجاز است. برای اولین راه‌اندازی،
  اپراتور می‌تواند یک بازه صریحاً مجاز JIT انتخاب کند و بعد آن را ببندد.
  هنوز API/SCIM برای pre-provision کردن گروهی کاربران وجود ندارد.
- نشست و access token محصول همچنان تحت کنترل tenant/application و
  ACL/entitlement جاری Imbria هستند. SSO خاموش بین tenantهای جدا؛ در
  تغییر tenant، درخواست بالادستی `prompt=login&max_age=0` و
  `auth_time` بررسی می‌شود. در tenant مشترک، فقط برنامه‌های مندرج
  در همان نگاشت اجازه دارند از نشست Imbria استفاده کنند.
- هویت federated-only با رمز، OTP، Google، پنل مالک، پنل توسعه‌دهنده و
  سایر tenantها وارد نمی‌شود؛ اضافه‌شدن عضویت در tenant دیگر این محدودیت
  را تغییر نمی‌دهد. حضور نقش مجاز در محصول مقصد همچنان از ACL جداست.

## راه‌اندازی اپراتور (هیچ سرویس واقعی در تست فراخوانی نشد)

ابتدا سازمان و برنامه را با API/پنل موجود ثبت و شناسه واقعی آن‌ها را
تأیید کنید. در IdP سازمان، یک confidential OIDC client اختصاصی با
Authorization Code + PKCE S256، client_secret_basic، امضای RS256،
پشتیبانی `prompt=login` و `max_age` ثبت کنید. Redirect URI ثابت:

```text
https://<IMBRIA-HOST>/federation/enterprise/callback
```

فایل خصوصی JSON با مجوز مناسب (مانند 0600) در secret mount همه
replicaهای Identity قرار دهید. مسیر را در
`IMBRIA_ENTERPRISE_IDPS_FILE` تنظیم کنید. نمونه زیر **صرفاً الگوی ساختار**
است؛ مقادیر placeholder معتبر جهت اجرا نیستند و باید با UUID، secret
تصادفی ۳۲ بایتی hex و تنظیمات تأییدشده جایگزین شوند.

```json
{
  "subjectKey": "<64 lowercase hex characters, stable and random>",
  "providers": [
    {
      "id": "erp-customer",
      "label": "ورود سازمانی ERP",
      "organizationId": "<registered lowercase UUID>",
      "applicationIds": ["erp-accounting", "erp-warehouse"],
      "enabled": true,
      "mode": "enterprise_only",
      "allowJitProvisioning": false,
      "issuer": "https://idp.example.invalid/realms/erp",
      "discoveryUrl": "https://idp.example.invalid/realms/erp/.well-known/openid-configuration",
      "authorizationEndpoint": "https://idp.example.invalid/realms/erp/protocol/openid-connect/auth",
      "tokenEndpoint": "https://idp.example.invalid/realms/erp/protocol/openid-connect/token",
      "jwksUri": "https://idp.example.invalid/realms/erp/protocol/openid-connect/certs",
      "clientId": "imbria-enterprise",
      "clientSecret": "<operator-provisioned confidential client secret>"
    }
  ]
}
```

- فایل تنها توسط اپراتور قابل تنظیم است؛ API عمومی برای وارد کردن URL
  یا secret وجود ندارد. هر application فقط یک ارائه‌دهنده، و هر
  ارائه‌دهنده فقط یک tenant دارد. برنامه‌های مدیریتی Imbria مجاز نیستند.
- `mode: mixed` کنار ورودهای محلی ارائه‌دهنده سازمانی را اضافه می‌کند.
  `mode: enterprise_only` ورود محلی را در API و رابط کاربری می‌بندد.
  هنگام شروع Identity، یک guard پایدار DB برای هر application
  enterprise-only درج می‌شود. گم‌شدن/حذف فایل، خاموش‌شدن IdP یا
  تغییر فایل به mixed این guard را پاک نمی‌کند. تغییر مجدد این سیاست
  نیازمند فرآیند مهاجرت/تأیید امنیتی مستقل است؛ عمداً دستور حذف guard
  یا API بازکننده دسترسی محلی ارائه نشده است.
- خاموش‌کردن provider با `enabled: false` و انتشار هماهنگ فایل به
  **تمام** replicaها و راه‌اندازی دوباره Identity، اعتبارسنجی زنده
  Imbria برای هویت فدرال را می‌بندد. غیرفعال‌کردن عضویت محلی نیز فوراً
  توکن‌های آنلاین را رد می‌کند؛ JIT هرگز عضویت غیرفعال را بازنمی‌گرداند.
- وضعیت کاربر در IdP بیرونی هنگام ورود مجدد بررسی می‌شود؛ هنوز
  back-channel logout، SCIM/deprovisioning یا introspection نشست
  بالادستی وجود ندارد. برای قطع فوری دسترسی از سمت شرکت باید عضویت
  Imbria نیز لغو شود. طول عمر نشست/توکن، سیاست SLA و تست IdP واقعی
  باید قبل از انتشار سازمانی بررسی شوند.
- `subjectKey` باید پایدار، خارج از Git، محدود به اپراتور و در
  همه replicaها یکسان باشد. تغییر کلید، issuer یا clientId مرز
  مرجع اعتماد جدید ایجاد می‌کند؛ حساب‌های قبلی نباید با ایمیل
  دوباره لینک شوند. رویه مهاجرت نگاشت/گردش کلید هنوز نیازمند طراحی
  و تأیید مستقل است. secret کلاینت معمولی قابل تغییر هماهنگ در فایل است.

## امنیت پروتکل

OIDC discovery فقط با issuer دقیق و URL تأییدشده انجام می‌شود.
Authorization/Token/JWKS endpointهای برگشتی باید دقیقاً با تنظیمات
مطابق باشند؛ درخواست HTTP خروجی فقط به endpoint تأییدشده و با method
مورد انتظار، بدون follow redirect و با timeout است. در حالت واقعی HTTPS
و PostgreSQL اجباری است. ارسال credential یا HTTP به مقصد دلخواه کاربر
مجاز نیست؛ شبکه تولید باید علاوه بر TLS، egress allowlist و DNS
مصوب سازمان را اعمال کند. حالت HTTP صرفاً در آزمون مصنوعی loopback
با `IAM_ENTERPRISE_SYNTHETIC=1` و DB ایزوله (PGlite یا PostgreSQL
loopback با نام `*_ci`) ممکن است؛ TLS Sandbox فعلی همچنان synthetic-only
است و به IdP واقعی خارجی متصل نمی‌شود.

مرورگر state را در کوکی HttpOnly SameSite=Lax و تراکنش کوتاه‌عمر
نگه می‌دارد. state و finish یک‌بارمصرف به interaction، application
و tenant متصل‌اند، PKCE/nonce و ID token RS256 با `openid-client`
و JWKS معتبر بررسی می‌شوند؛ issuer، audience، azp، زمان انقضا،
fresh auth و subject کنترل می‌شوند. پس از خطا یا replay باید تعامل
OIDC جدید آغاز شود. از header/request client-supplied برای تعیین
tenant یا provider استفاده نمی‌شود.

برای رابط لاگین اختصاصی، پاسخ
`GET /interaction/{uid}/api/v1/details` شامل `enterprise`
(`{label}` یا null) و `enterpriseOnly` است. سپس
`POST /interaction/{uid}/api/v1/enterprise` با JSON
`{}` (یا `captchaToken` طبق سیاست) و cookie تعامل، آدرس redirect
را می‌دهد. مرورگر باید به آن navigate کند، نه اینکه credential یا
توکن upstream را خودش فراخوانی/دریافت کند. پنل RTL و مثال
`examples/custom-login` این قرارداد را پشتیبانی می‌کنند.

## تست پذیرش

```bash
npm ci
npm run build
node --test apps/api/test/enterprise-federation.test.mjs
```

آزمون یک سرور OIDC مصنوعی محلی با discovery، code exchange، اعتبارسنجی
PKCE و کلید RSA/JWKS واقعی برای سناریوهای زیر اجرا می‌کند: ایجاد شناسه
مستعار، عدم اتصال به حساب محلی حتی با ایمیل یکسان، ادامه SSO برای دو
محصول tenant مشترک، احراز تازه و شناسه مجزا در tenant دیگر، عدم دسترسی
به برنامه‌های نامرتبط، forged issuer/audience/nonce/signature و توکن
منقضی یا auth_time قدیمی، client configuration غیرفعال، عدم بازپخش state
و finish، origin غیرمجاز، عدم دنبال‌کردن endpoint تأییدنشده، JIT بسته و
شناسه موجود، guard پایدار در نبود تنظیمات و لغو زنده عضویت.
آزمون هیچ اتصال به IdP واقعی، ارسال پیام، انتشار Production یا مهاجرت
روی دیتای مشتری انجام نمی‌دهد.

در آزمون PostgreSQL، `IAM_TEST_EXTERNAL_POSTGRES=1` و `DATABASE_URL` باید
به PostgreSQL محلی و دیتابیس موقت با پسوند `_ci` و کاربر مجاز به ساخت
دیتابیس تست اشاره کند. آزمون Federation دیتابیس جداگانه با نام تصادفی
می‌سازد و فقط همان دیتابیس را پس از بستن برنامه پاک می‌کند؛ داده و کلید
سایر آزمون‌ها تغییر نمی‌کنند.

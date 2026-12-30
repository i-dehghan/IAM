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
- وضعیت کاربر در IdP بیرونی هنگام ورود مجدد بررسی می‌شود. قابلیت‌های
  اختیاری logout/deprovision در بخش ۰٫۲۳ همین راهنما آمده‌اند؛
  introspection نشست بالادستی و اتصال IdP واقعی هنوز نیازمند بررسی‌اند.
  طول عمر نشست/توکن، سیاست SLA و تست IdP واقعی باید قبل از انتشار
  سازمانی بررسی شوند.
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

## ۰٫۲۳ — لغو نشست و Deprovisioning سازمانی

دو مسیر مستقل و **اختیاری** به همین پیکربندی خصوصی اضافه شده‌اند:

~~~json
{
  "backchannelLogout": true,
  "deprovisioner": {
    "clientId": "erp-lifecycle-worker",
    "resource": "erp-lifecycle-api"
  }
}
~~~

این دو فیلد در هر provider تعریف می‌شوند. نبودشان به معنی غیرفعال‌بودن
همان قابلیت است و سازگاری ورود نسخه قبل را حفظ می‌کند. مسیرهای جدید
هیچ نقش، اشتراک تجاری یا دسترسی ایجاد نمی‌کنند.

### خروج مرکزی OIDC

در IdP سازمانی، این نشانی HTTPS را برای **همان** confidential RP ثبت
کنید:

~~~text
https://<IMBRIA-HOST>/federation/enterprise/<provider-id>/backchannel-logout
~~~

این پیاده‌سازی subset خروج مبتنی بر subject در
[OpenID Connect Back-Channel Logout 1.0](https://openid.net/specs/openid-connect-backchannel-1_0.html)
را دارد. در ثبت RP، backchannel_logout_session_required=false
انتخاب می‌شود. برای فعال‌کردن این قابلیت، ترکیب issuer و client ID
بالادستی باید در کل تنظیمات یکتا باشد (حتی tenant دیگری با client ID
مشترک پذیرفته نمی‌شود). IdPهایی که صرفاً sid یا حتی ترکیب
sid+sub می‌فرستند در این نسخه پشتیبانی نمی‌شوند: سیستم عامدانه درخواست
محدود به یک session خارجی را به logout گسترده همه نشست‌ها تبدیل نمی‌کند.

IdP درخواست POST application/x-www-form-urlencoded با تنها فیلد
logout_token (JWT امضاشده RS256) ارسال می‌کند. JWT باید
iss، aud دقیق و یکتای RP، sub، jti، iat و
events: {"http://schemas.openid.net/event/backchannel-logout":{}}
داشته باشد، بدون nonce/sid/claim اضافی. exp اختیاری و در صورت وجود
کنترل می‌شود. تنها JWKS URI تأییدشده با timeout، حد اندازه پاسخ، و
بدون redirect فراخوانی می‌شود؛ کلید یا URL داخل JWT پذیرفته نمی‌شود.
توکن قدیمی‌تر از ۱۲۰ ثانیه و JWT منقضی یا امضای نامعتبر رد می‌شود.
jti به شکل digest و رسید اتمیک ثبت می‌شود. retry کاملاً یکسان ۲۰۰
دریافت می‌کند، اما نشست تازه را دوباره لغو نمی‌کند. استفاده از JTI با
محتوای تغییرکرده رد می‌شود.

خروج موفق، نشست‌ها، کدها، access tokenها، refresh tokenها و grantهای
هویت مستعار همان tenant/provider را در Imbria با یک تراکنش لغو می‌کند.
زمان مرزی پایدار DB و lease نشست از بازگشت credential قدیمی در درخواست
درحال پردازش جلوگیری می‌کنند. ورود جدید با احراز هویت تازه از IdP ممکن
است؛ تعاملی که قبل از خروج آغاز شده یا auth_time قدیمی دارد پذیرفته
نمی‌شود. اگر خروج و ورود تازه در یک ثانیه رخ دهند، ورود باید دوباره
آغاز شود. کوکی قدیمی دیگر احراز هویت محسوب نمی‌شود.

### لغو دائمی حساب خارجی (SCIM subset)

اپراتور یک resource محرمانه اختصاصی برای lifecycle و یک machine client
محافظت‌شده با **تنها** permission برابر enterprise.deprovision
ایجاد می‌کند. توکن از /oidc/token با
grant_type=client_credentials،
resource=urn:imbria:api:<resource-id> و همان scope گرفته می‌شود.
ایجاد یا گردش secret این machine client فقط توسط اپراتور پلتفرم ممکن
است و tenant admin عادی نمی‌تواند این اختیار را ایجاد یا rotate کند.
نگاشت دقیق provider، organization، machine client و resource در فایل
خصوصی الزامی است؛ توکن انسانی، API key عادی، scope عمومی یا bearer
متعلق به tenant دیگر پذیرفته نمی‌شود.

مسیر SCIM محدود به PatchOp بخش ۳٫۵٫۲
[RFC 7644](https://www.rfc-editor.org/rfc/rfc7644#section-3.5.2) است:

~~~text
PATCH /scim/v2/<provider-id>/Users/<Imbria-subject-uuid>
Authorization: Bearer <protected-machine-token>
Content-Type: application/scim+json

{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{"op":"replace","path":"active","value":false}]
}
~~~

شناسه مسیر UUID مستعار صادرشده توسط Imbria است که محصول از token/profile
خود دریافت می‌کند، نه ایمیل و نه شماره تلفن. پاسخ موفق و تکرار همان
درخواست ۲۰۴ است. شناسه نامرتبط یا متعلق به tenant/provider دیگر یافت
نمی‌شود. تغییر active به true، ایجاد کاربر، گروه، تغییر
پروفایل و DELETE پشتیبانی نمی‌شوند؛ خواندن فهرست با مجوز جداگانه توضیح داده شده است و محصول نباید این endpoint را
به عنوان یک SCIM server کامل معرفی کند.

برای connector سازمانی که هنوز UUID محلی ندارد، endpoint نسخه‌دار
مستقل زیر دقیقاً با sub بالادستی کار می‌کند، حتی قبل از JIT:

~~~text
POST /api/v1/enterprise/<provider-id>/deprovision
Authorization: Bearer <protected-machine-token>
Content-Type: application/json

{"subject":"<exact OIDC sub>","eventId":"<stable unique event id>"}
~~~

این مسیر SCIM استاندارد نیست؛ bridge محدود برای سامانه lifecycle است.
پاسخ ۲۰۴ در حالت موفق یا retry یکسان و ۴۰۹ برای شناسه رخداد با subject
متفاوت است. هیچ ایمیل یا به‌روزرسانی داده‌های فردی قبول نمی‌شود.
HMAC مستعار و رسید digest در DB باقی می‌مانند، حتی اگر subject هنوز
کاربر محلی نداشته باشد؛ بنابراین JIT بعدی نمی‌تواند حساب لغوشده را
دوباره ایجاد کند. بازفعال‌سازی دستی membership محلی نیز این tombstone
را دور نمی‌زند. بازیابی حساب لغوشده/جابه‌جایی authority نیازمند تصمیم
اپراتور و رویه مهاجرت جداست؛ هیچ API خودکار برای حذف tombstone وجود ندارد.

### مرز تحقق

لغو آنلاین Imbria برای profile، UserInfo، exchange/refresh
و مصرف credential قدیمی authoritative است. محصولی که توکن مستقل خود
را بدون introspection یا بررسی آنلاین Imbria می‌پذیرد، باید حداکثر عمر
کوتاه session و سیاست fail-closed محصول را حفظ کند. ارسال logout به
تمام RPهای پایین‌دستی یا SCIM کامل/تأیید سازگاری با IdP واقعی هنوز انجام
نشده است. پنل «ارائه‌دهندگان هویت و اعلان» تنها وضعیت پیکربندی،
شمارنده‌های رسید، هویت‌های مستعار و نشانی logout را (بدون secret یا
subject خام) نشان می‌دهد، نه ادعای اتصال زنده.

آزمون HTTP مصنوعی در همین fixture از کلید RSA/JWKS واقعی، OAuth
client_credentials واقعی، درخواست SCIM، retry/همزمانی، wrong
issuer/audience/nonce/sid/signature/expiry، حفظ توکن tenant دیگر،
لغو access/refresh، fence نوشتن credential قدیمی، ورود دوباره بعد از
logout، و tombstone قبل از JIT استفاده می‌کند. Native PostgreSQL
فقط با دیتابیس fixture جداگانه با پسوند _ci اجرا می‌شود. هیچ ارائه‌دهنده، کاربر
واقعی یا محیط Production متصل یا تغییر نکرده است.


### دایرکتوری محدود SCIM (نسخه ۰٫۲۵)

- برای خواندن، اپراتور permission مستقل `enterprise.directory.read` را روی
  resource محرمانه ایجاد می‌کند و machine client جداگانه با فقط همین scope
  می‌سازد. در نگاشت خصوصی provider، `directoryReader: {"clientId":"<reader-id>","resource":"<resource-id>"}`
  اضافه می‌شود. هیچ تغییر خودکاری به deprovisioner موجود اعمال نمی‌شود؛
  دو client یکسان مجاز نیستند. هیچ secret در فایل نمونه قرار نگیرد.
- توکن OAuth client_credentials فقط در سرور نگه‌داری می‌شود. مسیر GET
  `/scim/v2/<provider>/Users` با `startIndex=1&count=50` حداکثر ۱۰۰
  مورد برمی‌گرداند؛ count صفر فقط تعداد، و `filter=id eq "<local-uuid>"`،
  `userName eq "<local-uuid>"` یا `active eq false/true` پشتیبانی می‌شوند.
  query دیگر به‌صراحت رد می‌شود، نه اینکه جست‌وجوی بدون قید انجام شود.
- `GET /Users/<local-uuid>` تنها همان هویت مستعار scope مربوط را می‌دهد.
  userName برابر UUID محلی است، نه نام کاربری یا subject بالادست.
  پاسخ شامل id، userName، active و meta؛ هیچ ایمیل، شماره تلفن، هش subject،
  اعتبارنامه، نقش یا داده کسب‌وکار بازگردانده نمی‌شود. active=false هم
  بعد از tombstone دائمی و هم عضویت محلی غیرفعال باقی می‌ماند؛ logout
  موقت فعال بودن حساب را تغییر نمی‌دهد.
- `GET /ServiceProviderConfig`، `/ResourceTypes`، `/ResourceTypes/User`
  و `/Schemas` و شناسه schema User قابلیت‌های همین subset را معرفی می‌کنند.
  زمان‌بندی صفحه در یک snapshot SQL و مجوز با قفل‌های tenant/app/token
  بررسی می‌شود؛ توقف client، حذف scope و ابطال/گردش secret روی دسترسی اثر دارد.
- مرجع: [RFC 7643](https://www.rfc-editor.org/rfc/rfc7643.html) و
  [RFC 7644](https://www.rfc-editor.org/rfc/rfc7644.html)؛ این پیاده‌سازی
  عمداً subset محدود است و ادعای سازگاری کامل با تمام provisioning clientها ندارد.
  Create/Update/Group/DELETE، فعال‌سازی خودکار، downstream local-session
  notification در نسخه ۰٫۲۵ ارائه نشده است؛ نسخه ۰٫۲۶ را در ادامه ببینید. اتصال واقعی IdP همچنان خارج از محدوده است.

### صندوق لغو نشست محصول (نسخه ۰٫۲۶)

این قابلیت اختیاری و فقط برای lifecycle هویت Enterprise است. در تنظیم خصوصی
provider، اپراتور برای هر محصول یک reader و resource محرمانه مستقل با
فقط permission محافظت‌شده `enterprise.sessions.consume` و
`platform_managed=true` می‌سازد. نمونه بدون secret:

```json
{"sessionReaders":[{"applicationId":"product-a","clientId":"product-a-session-reader","resource":"product-a-session-inbox"}]}
```

- سرور محصول پس از ورود و قبل از صادر کردن نشست محلی، با **access token همان
  محصول** مسیر `POST /api/v1/enterprise/{provider}/products/{product}/sessions/bind`
  را با بدنه خالی فراخوانی می‌کند. پاسخ UUID غیرقابل‌حدس binding و
  `expiresAt` (ثانیه Unix) است. یک credential معتبر همان binding را می‌گیرد؛
  توکن تازه binding مستقل دارد. نشست محصول نباید از expiresAt طولانی‌تر باشد.
- worker سرور با client_credentials و audience دقیق reader resource، مسیر
  `GET .../sessions/revocations?limit=50` (۱ تا ۱۰۰) را می‌خواند.
  رویداد فقط `bindingId`، `type: session.revoked` و `revokedAt` دارد؛ هیچ
  subject، ایمیل، شماره، role یا توکن ندارد. محصول فقط bindingهای خودش را می‌بیند.
- در transaction دیتابیس محصول، **قبل** از ACK نشست‌های همان binding حذف و
  tombstone دائم ثبت شوند. `POST .../sessions/revocations/ack` با
  `{"ids":["<binding-uuid>"]}` پس از commit محلی؛ پاسخ 204. ACK تکراری
  idempotent است. اگر حتی یکی از شناسه‌ها متعلق به scope دیگر یا هنوز لغو نشده
  باشد، کل batch رد می‌شود. در صورت قطع ارتباط، صفحه دوباره دریافت می‌شود.
- لغو مرکزی و ثبت رویداد در transaction واحد با fence مرکزی انجام می‌شوند.
  login تازه هیچ‌گاه به علت replay رویداد binding قبلی حذف نمی‌شود.
  این صندوق جایگزین اعتبارسنجی زنده token/ACL نیست. نمونه NestJS هنگام
  قطعی شبکه fail-closed است و بعد از restart نشست‌های حافظه‌ای اعتبار ندارند،
  ولی tombstone SQLite پایدار است.
- فقط binding ثبت‌شده و منقضی‌نشده در زمان logout/deprovision رویداد دریافت
  می‌کند. تغییر reader، رویداد قبلی را به reader دیگر منتقل نمی‌کند؛ بازگردانی
  همان نگاشت لازم است. high availability، سیاست retention و اتصال واقعی
  سازمان هنوز خارج از این مرحله‌اند. ارسال خارجی یا callback وجود ندارد.

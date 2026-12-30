# SDK اتصال محصولات Imbria (نسخه بسته ۰٫۲)
SDK اختیاری است؛ API و OIDC استاندارد همچنان برای هر زبان قابل استفاده‌اند. محصول خودتان می‌تواند طراحی مستقل و جدول کاربر مستقل داشته باشد.

## مرز اعتماد
- Node و `@imbria/client/server`: فقط روی سرور محصول. توکن مناسب کاربر/سرویس از نشست معتبر سرور یا OAuth Client Credentials؛ issuer، audience، subject و tenant را با جریان OIDC و productContext بررسی کنید. SDK جای ACL یا کنترل آنلاین نیست.
- UI سفارشی Login: `@imbria/client/interaction` فقط برای origin تأییدشده و interaction دارای کوکی امضاشده است. OIDC Code+PKCE S256، state/nonce و callback با کتابخانه استاندارد؛ پاسخ redirect از Imbria است و باید در همان جریان معتبر مصرف شود. هیچ OTP به UI برگردانده نمی‌شود. `createPublicAccountClient` برای درخواست/تکمیل بازیابی رمز، دعوت و ثبت‌نام یک‌بارمصرف فقط در origin خود Imbria استفاده می‌شود.
- React/BFF: کوکی HttpOnly نشست محلی، same-origin، CSRF برای نوشتن، بدون access/refresh token مرکزی، client secret و API key در مرورگر/Storage. BFF باید مسیرهای صریح، متدها، ورودی، مجوز نشست و tenant را بررسی کند، از proxy عمومی یا توکن مدیر مشترک استفاده نکند، پاسخ‌های حساس را برنگرداند. خطاها status/code دارند و بدنه خطای سرویس را نمایش نمی‌دهند.
- `scopeKey` را هنگام تغییر حساب/tenant/session تغییر دهید؛ هوک اطلاعات نشست قبلی را کنار می‌گذارد و درخواست را abort می‌کند؛ لغو UI تضمین برگشت عملیات سرور نیست. dependencyKey خلاصه تمام ورودی‌های کوئری است؛ نتیجه برای نمایش است نه مجوز نهایی.
- متادیتای theme (رنگ، جهت، locale و density) در Provider اختیاری است؛ خود محصول UI/CSS را کنترل می‌کند.

## پوشش واقعی بسته
| ماژول | متدهای موجود | قرارداد |
|---|---|---|
| Identity / SSO | me, profile و جریان confidential discovery/clientCredentials/introspect/revoke/productContext | GET /api/v1/me, profile و OIDC |
| Login / OTP/MFA | details, password, requestOtp, verifyOtp, verifyMfa, consent, google, enterprise, cancel | interaction/:uid/api/v1/* |
| Sessions | list, revokeAll | /api/v1/sessions, /sessions/revoke-all |
| ACL | permissions, check, roles, createRole, assignments, assign | /api/v1/access/*, /organizations/:org/applications/:app/* |
| Tenants / users | list/create tenant, applications, authorizationMode/setAuthorizationMode, list users/setEnabled, دعوت/لغو و گروه/override، ایجاد کاربر فقط سرور | /api/v1/organizations و /developer/organizations |
| OAuth client | scopes/configureLoginUi؛ ایجاد/چرخش secret و machine فقط سرور | /api/v1/organizations/:org/applications و machine-clients |
| SaaS | plans/overview/assignPlan/updatePlan/branding/domainRequest/domainVerify و ثبت‌نام عمومی same-origin | /api/v1/saas/* |
| Account | reset/acceptInvitation و ثبت‌نام یک‌بارمصرف در origin خود IAM، MFA status | /api/v1/account/* |
| API key | list/revoke؛ create/rotate فقط سمت سرور؛ checkApiKey از SDK اصلی | /api/v1/developer/organizations/:org/api-keys و /service/api-key/check |
| Entitlements/plans | checkModule, activePlans, catalog/history/createPlan/revisePlan, configurePolicy/operatorCatalog/details/grant/revoke/bindBilling/disableBilling | /api/v1/access/plan/check، product-plans و entitlement-admin |
| Enterprise lifecycle | deprovision, scimDisable, scimUsers, scimUser, scimServiceProviderConfig و discovery methods فقط سرور با machine scope مستقل | /api/v1/enterprise/:provider/deprovision، PATCH /scim/v2/:provider/Users/:id، GET خواندن دایرکتوری و قابلیت‌ها |
| Audit / Notifications | audit.list، notifications.providerStatus | /api/v1/organizations/:org/audit و /providers/status |

این پوشش همه endpointها نیست؛ MFA enrollment/confirm/disable که شامل enrollment secret یا recovery code است، sandbox reveal، اتصال دستی Google subject و APIهای داخلی Audit/Notification خارج از wrapper هستند. احراز هویت حساب و ثبت‌نام عمومی از callback امن origin خود IAM استفاده می‌کنند. ارسال آزاد SMS در SDK IAM ارائه نمی‌شود. برای خدمات مستقل از CorePlatform استفاده کنید. .NET و Laravel SDKهای فعلی بدون تغییر و با پوشش قبلی OAuth/productContext/API key باقی مانده‌اند.

## نمونه عملی
`examples/nest-product` پنج مسیر BFF صریح برای profile/access/check/module/plans و مسیر CSRF دارد؛ سایر متدهای browser SDK در این نمونه عمداً ۴۰۴ هستند. توسعه‌دهنده می‌تواند allowlist مناسب محصول خودش بسازد. `examples/react-sdk` یک UI مفهومی قابل تغییر با React، RTL، نمایش پروفایل و ACL، وضعیت انتظار/خطا و رنگ قابل تنظیم است؛ فایل‌های build آن را تحت origin همین BFF سرو کنید.
```tsx
const csrfToken = async () => (await fetch("/imbria-bff/csrf", {
  credentials: "same-origin", cache: "no-store"
})).json().then(x=>x.csrfToken);
<ImbriaProvider scopeKey={sessionVersion} csrfToken={csrfToken}
  theme={{direction:"rtl", locale:"fa-IR", accentColor:"#6859ef"}}>
  <Product />
</ImbriaProvider>
// داخل Product
const profile = useImbriaQuery((sdk, signal)=>sdk.identity.profile(signal),"profile");
```
پوشش دقیق موفقیت/خطا در SDK contract unit test، تست واقعی مستقل NestJS و Chromium fixture است. برای build و تست: `npm ci`، `npm run build`، `npm run test:products`، `npm run test:products -- --cross-tenant`، `node --test packages/sdk-node/test/client.test.mjs`، `npx tsc -p examples/react-sdk/tsconfig.json`، `node scripts/sdk-react-browser.mjs`. بسته خصوصی قابل ایجاد با `npm pack ./packages/sdk-node` و نصب از tarball است؛ registry عمومی publish نشده.


### خواندن دایرکتوری سازمانی (SDK 0.3.0)
`createServerClient` را با callback توکن محافظت‌شده و scope مستقل
`enterprise.directory.read` بسازید؛ سپس
`client.federation.scimUsers(provider,{startIndex:1,count:50,filter:"active eq true"})`
و `client.federation.scimUser(provider,id)` برای خواندن استفاده می‌شوند.
`scimServiceProviderConfig(provider)` قابلیت‌های محدود سرور را گزارش می‌دهد؛ scimResourceTypes، scimUserResourceType، scimSchemas و scimUserSchema نیز متادیتای همین subset را می‌دهند.
برای لغو دسترسی از credential جداگانه `enterprise.deprovision` استفاده شود.
این قابلیت در React/BFF عمومی عمداً exposed نیست؛ فقط سرور دارای مجوز، نه مرورگر.

### صندوق نشست محصول (SDK 0.4.0، فقط سرور)
`createServerClient` با توکن کاربر همان محصول:
`federation.bindProductSession(provider, product)` برای ثبت نشست غیرقابل تعمیم.
با credential محافظت‌شده reader همان محصول، از
`federation.pullSessionRevocations(provider, product, 50)` و
`federation.acknowledgeSessionRevocations(provider, product, ids)` استفاده کنید.
ابتدا حذف دقیق نشست و tombstone را در transaction محلی commit کنید و سپس ACK.
نمونه SQLite و restart در `examples/nest-product`؛ API در React/BFF عمومی exposed
نیست. توکن و secret فقط در سرور و live validation همچنان اجباری.

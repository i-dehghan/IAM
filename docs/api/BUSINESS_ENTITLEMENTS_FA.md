# Business Entitlements و ACL مستقل

کاتالوگ (چه چیزی عرضه می‌شود)، قرارداد/اشتراک کسب‌وکار (چه ماژول‌هایی
خریداری یا مجاز شده‌اند) و ACL کاربر (چه عملی اجازه دارد) سه حوزه مستقل‌اند.

نمونه: ERP Vendor پلن BASIC را با accounting و Plus را با accounting و
warehouse تعریف می‌کند. Tenant مشتری در Imbria یک application مستقل
دارد. اتصال آن به کاتالوگ Vendor توسط مدیر پلتفرم تأیید می‌شود و قرارداد
به نسخه مشخص BASIC متصل می‌شود. هیچ Vendor حق خواندن کاربران یا توکن‌های
Tenant خریدار را از این اتصال کسب نمی‌کند.

| ACL کاربر | پلن سازمان | نتیجه نهایی |
|---|---|---|
| accounting.read مجاز | accounting فعال | مجاز |
| warehouse.read مجاز | warehouse ندارد | رد |
| accounting.write ندارد | accounting فعال | رد |
| accounting.read دارای Deny | accounting فعال | رد |
| هر نقش | قرارداد منقضی یا لغو | رد |

## کنترل‌پنل و چرخه قرارداد

مدیر **پلتفرم** در کنسول «اشتراک و سیاست پلن»، سازمان و محصول مشترک را
انتخاب می‌کند. کاتالوگ فروشنده و نگاشت دقیق هر permission به کد module را
تعیین می‌کند. این نگاشت با نسخه و compare-and-set تغییر می‌کند؛ محصول
جدید بدون نگاشت یا permission جدید تا زمان ثبت نگاشت رد می‌شود.
کاتالوگ یک محصول مدیریت‌شده به صورت عادی تغییر نمی‌کند. برنامه‌های موجود
که سیاست پلن ندارند، برای حفظ سازگاری همچنان ACL سابق خود را دارند؛
`required=false, status=not_required` صریح برگردانده می‌شود.

ثبت مجوز قراردادی فقط با مجوز مدیر پلتفرم و مرجع قرارداد غیرحساس،
نسخه اکنون عرضه‌شده، دوره شروع/پایان و کاتالوگ متصل انجام می‌شود. عملیات
هم‌زمان یا دوره هم‌پوشان 409 می‌گیرند. قرارداد نسخه‌ای که در زمان صدور
فعال بوده را تا زمان پایان/لغو حفظ می‌کند، حتی اگر قیمت یا ماژول‌های فروش
بعداً تغییر کند. لغو با تأیید در UI، رویداد حسابرسی و بدون حذف سابقه است.

این مرحله **ثبت مجوز قراردادیِ اپراتور** است نه پرداخت، صورتحساب، برداشت
یا تأیید درگاه. اتصال خودکار CorePlatform Billing برای نسخه‌های بدون هزینه در Dev/Sandbox در بخش بعد توضیح داده شده است؛ فعال‌سازی پلن پولی پس از تأیید پرداخت واقعی هنوز مجاز نیست. مدیر عادی Tenant با خرید فرضی یا انتخاب
پلن نمی‌تواند مجوز تجاری خودش را فعال کند.

## API کنترل‌پنل

با access token معتبر `imbria-console` و platform_admin فعال:
- GET /api/v1/entitlement-admin/catalog: عرضه‌های فعال فروشندگان
- GET /api/v1/entitlement-admin/organizations/{org}/applications/{app}: سیاست، مجوزهای ثبت‌شده، تاریخچه قراردادها
- POST همان prefix + /policy:
  `{"catalogApplicationId":"vendor-erp","expectedVersion":0,"mappings":[{"permission":"accounting.read","module":"accounting"}]}`
- POST + /subscriptions:
  `{"planId":"<uuid>","planVersion":1,"startsAt":"2026-01-01T00:00:00Z","endsAt":"2026-02-01T00:00:00Z","contractReference":"contract-identifier"}`
- POST + /subscriptions/{id}/revoke

## API محصول

`GET /api/v1/profile` یا `GET /api/v1/access/me`:
`planEntitlements` شامل required، status، subscription (شناسه، نسخه، نام،
شروع و پایان)، modules. `permissions` خروجی **مؤثر** است. Role فقط تخصیص
کاربر است، به تنهایی نباید در endpoint محصول استفاده شود.

`POST /api/v1/access/check` با body `{"permission":"accounting.read"}`:
`aclAllowed`، `planAllowed` و `allowed` (تقاطع). در حالت identity_only
مقدار aclAllowed=null و allowed=false؛ محصول محلی از
`POST /api/v1/access/plan/check` با `{"module":"accounting"}`
استفاده می‌کند. این API فقط مجوز پلن است و هرگز به تنهایی مجوز کاربر نیست.

حالت پلن و ACL از یک snapshot دیتابیس به صورت زنده خوانده می‌شود.
انقضا، لغو و تغییر نگاشت روی توکن‌های قبلی بدون انتظار refresh اعمال
می‌شوند. در محصول، هیچ cache مجوزی نباید پس از انقضای قرارداد یا
access token معتبر بماند. ماشین و API key قرارداد مستقل دارای Scope
خودشان هستند؛ برای عملیات به نیابت از کاربر، سرویس محصول همچنان باید
سیاست کاربری و پلن را بررسی کند. این مرحله سهمیه عددی، فاکتور، تمدید
خودکار، پرداخت و محدودیت هر ماژول فراتر از فعال/غیرفعال را اضافه نمی‌کند.


## اتصال مستقل CorePlatform Billing (0.21)

Billing مالک صورتحساب، دوره، نسخه، و مصرف سهمیه است؛ IAM فقط مالک قرارداد
دسترسی و بررسی زنده ACL است. اتصال فقط در Dev/Sandbox و برای **پلن رایگان**
است. پرداخت Sandbox یا ارسال `paymentVerified` نمی‌تواند پلن پولی فعال کند.

1. یک منبع confidential و machine client اختصاصی با scope دقیق
   `entitlement.fulfill` در Tenant فروشنده بسازید؛ کلید فقط نزد Worker باشد.
2. یک نسخه رایگان در کاتالوگ Imbria و در Billing ایجاد و شناسه نسخه Billing
   را ثبت کنید. Billing و Imbria باید دوره و ارز مطابق داشته باشند؛ دوره
   Billing تعداد روز ثابت UTC است (نه ماه تقویمی متغیر).
3. مدیر **پلتفرم** برای سازمان/محصول خریدار در «اشتراک و سیاست پلن» ابتدا
   catalog/permission mapping را اعمال کند؛ سپس «اتصال Billing» را ثبت کند.
   `POST /api/v1/entitlement-admin/organizations/{org}/applications/{app}/billing-bindings`
   با body زیر (شناسه‌ها نمونه هستند):

```json
{"billingOrganizationId":"<seller uuid>","billingResource":"billing-resource","billingClientId":"billing-worker","billingPlanId":"<billing plan revision uuid>","planId":"<Imbria plan uuid>","planVersion":1,"periodDays":30}
```

4. مرجع حساب Billing باید **product-scoped** باشد: `buyer:<buyer uuid>:<app slug>`.
   این مرجع، شناسه کاربر یا شماره همراه نیست. دو محصول یک خریدار تحت همان
   فروشنده دو حساب مستقل دارند و برنامه‌های زمانی آن‌ها با هم تداخل ندارند.
   Worker فقط از subscription/invoice بدون هزینه و نسخه ثبت‌شده، رویداد
   durable می‌سازد و پس از گرفتن OAuth client credentials، به مسیر زیر می‌فرستد.

`POST /api/v1/billing-fulfillment` (Bearer machine token و `X-Imbria-Resource` مطابق audience):

```json
{"subscriptionId":"<billing subscription uuid>","billingPlanId":"<billing plan revision uuid>","customerRef":"buyer:<buyer uuid>:<app slug>","startsAt":"2026-12-01T00:00:00.000Z","endsAt":"2026-12-31T00:00:00.000Z","amount":"0","currency":"IRR"}
```

موفقیت `201 {"id":"<entitlement uuid>"}`. فقط همان machine client/resource/
فروشنده و مرجع محصول مجاز است. تطبیق نسخه جاری رایگان/ارز/روزها الزامی
است. رسید و قرارداد در یک تراکنش، تحت قفل محصول ثبت می‌شوند؛ تکرار دقیق
همان شناسه قرارداد را برمی‌گرداند حتی پس از لغو/انقضا، و قرارداد جدید
نمی‌سازد. تکرار متفاوت، تداخل، نسخه منقضی عرضه، یا نگاشت غیرفعال رد می‌شود.
`POST .../billing-bindings/{id}/disable` جلوی قراردادهای آینده را می‌گیرد؛
قراردادهای موجود با endpoint جداگانه revoke لغو می‌شوند. نسخه نگاشت ثابت
است و برای نسخه جدید Billing باید اتصال جدید ثبت کرد. روی توکن قبلی، همان
قواعد ACL و expiry اجرا می‌شود. هیچ داده کاربری به Billing منتقل نمی‌شود.

سقف‌های عددی مصرف (مثلاً تعداد درخواست یا شعب) در Billing به‌صورت metric
و usage اتمیک مدیریت می‌شوند. محصول باید قبل از عملیات مشمول سهمیه،
مصرف را در Billing با کلید idempotency ثبت و نتیجه را کنترل کند؛ مجوز
ماژول Imbria جایگزین این شمارش نیست. اتصال تسویه واقعی، ارتقا/کاهش prorated،
مقدار پولی و سیاست‌های دوره صورتحساب واقعی در این مرحله پیاده نشده‌اند.

هویت `entitlement.fulfill` فقط از کنسول مدیر پلتفرم با علامت
`platform_managed` ایجاد می‌شود؛ مدیر فروشنده یا Developer Portal اجازه
ساخت یا چرخش Secret آن را ندارد. اتصال به machine عادی یا قدیمی که این
علامت را ندارد ممنوع است. Secret در اختیار اپراتور Worker قرار می‌گیرد؛
هیچ API عمومی برای اعلام «پرداخت شده» یا دریافت این Secret وجود ندارد.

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
یا تأیید درگاه. اتصال خودکار CorePlatform Billing پس از پرداخت/قرارداد
تأییدشده باید جداگانه اضافه شود. مدیر عادی Tenant با خرید فرضی یا انتخاب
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

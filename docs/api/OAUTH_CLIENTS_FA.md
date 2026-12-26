# OAuth Clients و ارتباط سرویس‌ها

برای استفاده محصول از IAM سه نوع Client وجود دارد:

| نوع          | کاربرد                           | مسیر                                            |
| ------------ | -------------------------------- | ----------------------------------------------- |
| Public       | SPA یا Native                    | Authorization Code + PKCE                       |
| Confidential | Backend سازمان (BFF / Web app)   | Authorization Code + PKCE + client_secret_basic |
| Machine      | سرویس به سرویس، بدون هویت انسانی | Client Credentials + resource + scope           |

هنگام ثبت Confidential یا Machine، secret تصادفی ۲۵۶بیتی فقط یک‌بار
بازمی‌گردد؛ به‌صورت رمزنگاری‌شده در سرور نگهداری می‌شود و در API فهرست
وجود ندارد. در مرورگر/مخزن ذخیره نکنید. چرخش کلید توکن‌های قبلی همان
Client را باطل می‌کند. کلید OAuth با API Key ساده یکی نیست.

## ارتباط سرویس‌ها

ابتدا یک محصول مقصد Confidential در سازمان ایجاد کنید، سپس مجوزهای
محصول (مثلاً `orders.read`) را تعریف کنید. Machine Client را برای همین
محصول و فقط مجوزهای مشخص ثبت کنید. مخاطب ثابت
`urn:iam:api:<target-client-id>` است. در token endpoint استاندارد:

```http
POST /oidc/token
Authorization: Basic <base64(client_id:client_secret)>
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&resource=urn:iam:api:orders-api&scope=orders.read
```

درخواست بدون resource، مجوز خارج از فهرست یا مقصد متفاوت رد می‌شود.
توکن machine کوتاه‌عمر و opaque است؛ هویت یا نشست کاربر ندارد.
مقصد با credentials خودش می‌تواند token را از introspection بررسی کند؛
تنها Client صاحب توکن یا مقصد مجاز برای introspection آن اختیار دارد. محصول
باید active، issuer، audience، expiry و scope را کنترل کند. endpoint
`POST /api/v1/service/check` نیز تصمیم سمت سرور را با resource و permission
فعلی بررسی می‌کند. قطعی IAM یا مجوز نامعتبر باید deny شود. عملیات انسانی
از endpoint های Access Management جداست.

## لینک‌های اتصال

- [SDK Node.js](../../packages/sdk-node/index.mjs): discovery، درخواست machine token،
  introspection و revoke؛ در تست HTTP واقعی اجرا شده.
- [SDK .NET](../../packages/sdk-dotnet/Iam.Client.csproj): کلاس HttpClient برای
  ASP.NET Core/.NET 8+.
- [SDK Laravel/PHP](../../packages/sdk-laravel/composer.json): Composer library
  با Laravel HTTP Client.

این adapterها در سورس ریپو هستند؛ روی npm، NuGet یا Packagist منتشر نشده‌اند.
نمونه Node در تست یکپارچه اجرا می‌شود. در محیط فاقد runtime دات‌نت/PHP،
اجرای مستقل آن‌ها تأیید نشده است؛ CI اختصاصی این دو بسته باید اضافه شود.

## نمونه مصرف

```js
import { IamClient } from "./packages/sdk-node/index.mjs";
const caller = new IamClient({
  issuer: process.env.IAM_ISSUER,
  clientId: process.env.IAM_CLIENT_ID,
  clientSecret: process.env.IAM_CLIENT_SECRET,
});
const { access_token } = await caller.clientCredentials(
  "urn:iam:api:orders-api",
  ["orders.read"],
);
// توکن را تنها به API مقصد مورد استفاده ارسال کنید.
```

برای سایر محصولات، OpenID Connect discovery از issuer و client credentials
پیکربندی‌شده استفاده می‌کند. اعتبارسنجی ID Token با کتابخانه استاندارد،
PKCE، state و nonce همچنان برای ورود تعاملی ضروری است.

## مهاجرت نام داخلی پروژه

از نسخه 0.6 نام نمایشی داخلی Imbria است. SDKها نام جدید
`ImbriaClient` را در کنار `IamClient` ارائه می‌کنند. هر دو نام فعلاً
سازگارند؛ نام‌های فنی، issuer، client_id، audience و URLهای API تغییر نکرده‌اند
تا اتصال مصرف‌کنندگان بدون هماهنگی شکسته نشود.

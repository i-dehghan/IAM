# مرزهای کاربردی رابط کاربری Imbria

رابط React به‌صورت یک بسته یکپارچه برای ارائه درگاه ورود و پنل‌ها ساخته می‌شود؛
تفکیک دامنه در کد به معنی چند میکروفرانت‌اند مستقل یا تغییر معماری سرور نیست.

## جهت وابستگی

- `contexts/access-management/domain`: مدل صفحه و قابلیت مشاهده بخش‌های مدیریت؛
  فقط برای نمایش منو، نه مجوزدهی امنیتی.
- `contexts/access-management/application`: قرارداد عملیات پنل مدیریت و پیشوند API.
- `contexts/developer-directory/domain` و `application`: فضای کاری توسعه‌دهندگان
  و قرارداد فراخوانی endpointهای Developer Portal.
- `contexts/product-catalog/domain`: مدل پلن، نسخه و ماژول، ساخت داده اولیه مستقل،
  اعتبارسنجی رشته مبلغ صحیح. `application` مسئول درخواست‌های کاتالوگ با شناسه سازمان و
  برنامه‌ مشخص و ساخت قرارداد مسیر ایجاد، تاریخچه و نسخه‌گذاری است.
- `shared/application/json-port`: قرارداد عمومی درخواست JSON؛ `shared/infrastructure/fetch-transport`
  پیاده‌سازی مرورگر با Bearer در حافظه و بدون ذخیره توکن در browser storage.
- `main.tsx`، `developer.tsx` و `product-plans.tsx`: رابط نمایش، state محلی فرم‌ها،
  ترکیب feature client و transport، و نمایش نتایج. سرور همچنان مرجع همه تصمیمات امنیتی،
  قیمت، مجوز و tenant است. فرم‌های عمومی و بعضی امکانات قدیمی هنوز در همین entrypointها هستند.
- `shared/ui/primitives.tsx` و `workspace-ui.css`: مؤلفه‌های ظاهر مشترک، پوسته، حالت
  بارگذاری و خالی، رنگ‌های معنایی، تایپوگرافی فارسی، کارت‌ها، جدول، فیلد و وضعیت‌ها.
  تنها ترجیح روشن/تیره در localStorage ذخیره می‌شود؛ نه اطلاعات ورود یا هویت.

قانون توسعه: مدل دامنه به React، DOM، fetch یا فایل CSS وابسته نباشد. عملیات feature
از قرارداد transport استفاده کنند؛ presentation تنها رابط کاربری و وضعیت تعاملی باشد.
تست‌های Node برای مسیرهای API، داده مستقل پلن و نامعتبر بودن قیمت غیرصحیح:

```sh
node --test apps/console/tests/domain.test.mjs
npm run build
npm run test:browser
```

آزمون مرورگر همچنان هویت واقعی OIDC محلی، تغییر سازمان و ایزولاسیون اطلاعات، پلن و
ACL را بررسی می‌کند. کنترل پوسته در کنسول و پرتال و نمایش/پنهان‌سازی رمز در درگاه ورود
به regression مرورگر افزوده شده است. این مرحله از جداسازی رابط، به معنی استخراج کامل
همه‌ use caseهای قدیمی، استقلال build همه پنل‌ها یا Micro-Frontend نیست.

## ارتقای Design System برای استقرارهای مستقل
جزئیات API مؤلفه‌های مشترک React، پالت‌های محدود، تراکم رابط و اصول امنیتی
در [DESIGN_SYSTEM_FA](./DESIGN_SYSTEM_FA.md) ثبت شده است. این تغییر API و قرارداد
OIDC یا مرز tenant را تغییر نمی‌دهد.

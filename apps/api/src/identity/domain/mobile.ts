export function normalizeMobile(value: string) {
  const digits = value
    .replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)))
    .replace(/[\s-]/g, "");
  const n = digits.replace(/^(?:\+98|0098|98|0)/, "");
  return /^9\d{9}$/.test(n) ? "+98" + n : undefined;
}

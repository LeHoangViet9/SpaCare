import { z } from 'zod';

// Empty customer phones are absent identities, never duplicate keys.
export const customerPhone = z.preprocess(
  value => typeof value === 'string' && !value.trim() ? undefined : value,
  z.string().trim().transform(value => value.replace(/[\s().-]/g, '').replace(/^\+84/, '0'))
    .pipe(z.string().regex(/^0\d{9,10}$/, 'Số điện thoại phải có 10–11 chữ số, bắt đầu bằng 0 hoặc +84.')).optional(),
);

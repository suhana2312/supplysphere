import { describe, expect, it } from 'vitest';
import { barcodeSchema, createInspectionSchema, loginSchema } from '../lib/schemas';

describe('SupplySphere Frontend Zod Schemas', () => {
  it('accepts valid login credentials', () => {
    const res = loginSchema.safeParse({ email: 'planner@supplysphere.local', password: 'StrongPassword1!' });
    expect(res.success).toBe(true);
  });

  it('rejects invalid email and short password', () => {
    const res = loginSchema.safeParse({ email: 'not-an-email', password: '123' });
    expect(res.success).toBe(false);
  });

  it('rejects inspection when defectCount exceeds sampleSize', () => {
    const res = createInspectionSchema.safeParse({
      batchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
      inspectionType: 'incoming',
      sampleSize: 10,
      defectCount: 12,
      disposition: 'hold',
    });
    expect(res.success).toBe(false);
  });

  it('validates SupplySphere QR/barcode prefix', () => {
    expect(barcodeSchema.safeParse({ code: 'SS|SKU:RM-STL-001|LOT:LOT-1' }).success).toBe(true);
    expect(barcodeSchema.safeParse({ code: 'INVALID-123456' }).success).toBe(false);
  });
});

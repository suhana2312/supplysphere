import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid('Select a valid supplier'),
  warehouseId: z.string().uuid('Select a target warehouse'),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'),
  itemId: z.string().uuid('Select an item'),
  orderedQty: z.coerce.number().positive('Quantity must be greater than zero'),
  uom: z.enum(['kg', 'g', 'L', 'mL', 'ea', 'box', 'm']),
  unitPrice: z.coerce.number().min(0, 'Unit price cannot be negative'),
});

export const createInspectionSchema = z.object({
  batchId: z.string().uuid('Select a valid batch'),
  inspectionType: z.enum(['incoming', 'in_process', 'final']),
  sampleSize: z.coerce.number().int().positive(),
  defectCount: z.coerce.number().int().min(0),
  disposition: z.enum(['passed', 'hold', 'quarantine', 'rejected']),
  notes: z.string().max(500).optional(),
}).refine((d) => d.defectCount <= d.sampleSize, {
  message: 'Defect count cannot exceed sample size',
  path: ['defectCount'],
});

export const barcodeSchema = z.object({
  code: z.string().min(10, 'Scan or enter a valid SupplySphere barcode string').startsWith('SS|', 'Barcode must start with SS|'),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreatePoInput = z.infer<typeof createPurchaseOrderSchema>;
export type CreateInspectionInput = z.infer<typeof createInspectionSchema>;

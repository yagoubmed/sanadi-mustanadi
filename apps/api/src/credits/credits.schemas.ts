import { z } from 'zod';

export const creditEntriesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['OUTSTANDING', 'SETTLED']).optional(),
});

export type CreditEntriesQuery = z.infer<typeof creditEntriesQuerySchema>;

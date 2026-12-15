import { z } from 'zod';

const shortText = z.string().trim().min(1).max(200);
const longText = z.string().trim().min(1).max(5000);

export const roleSchema = z.enum(['GUEST', 'USER', 'TRANSLATOR', 'ADMIN']);
export const interfaceLangSchema = z.enum(['ar', 'en', 'fr']);
export const documentStatusSchema = z.enum([
  'UPLOADED', 'EXTRACTING', 'READY', 'FAILED', 'UNDER_COPYRIGHT_REVIEW',
]);
export const visibilitySchema = z.enum(['PUBLIC', 'PRIVATE', 'UNLISTED']);
export const taskStatusSchema = z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const translationStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
export const correctionStateSchema = z.enum(['PROPOSED', 'ACCEPTED', 'REJECTED']);
export const memoryApprovalSchema = z.enum(['APPROVED', 'PENDING', 'REJECTED']);
export const reportStatusSchema = z.enum(['OPEN', 'RESOLVED', 'DISMISSED']);
export const directionSchema = z.enum(['ltr', 'rtl']);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  status: z.string().trim().max(60).optional(),
});

export const createUserSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(10).max(128),
  displayName: shortText,
  role: roleSchema.default('USER'),
  interfaceLang: interfaceLangSchema.default('ar'),
  isActive: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  email: z.string().trim().email().max(200).optional(),
  displayName: shortText.optional(),
  interfaceLang: interfaceLangSchema.optional(),
});

export const roleUpdateSchema = z.object({ role: roleSchema });
export const activeUpdateSchema = z.object({ isActive: z.boolean() });

export const adminDocumentPatchSchema = z.object({
  title: shortText.optional(),
  subtitle: z.string().trim().max(400).nullable().optional(),
  authorName: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  status: documentStatusSchema.optional(),
  visibility: visibilitySchema.optional(),
  underCopyrightReview: z.boolean().optional(),
  allowOnlineRead: z.boolean().optional(),
  allowDownloadOriginal: z.boolean().optional(),
  allowDownloadTranslations: z.boolean().optional(),
  allowAiTranslation: z.boolean().optional(),
  allowCommunityCorrections: z.boolean().optional(),
  allowPublicTmReuse: z.boolean().optional(),
  allowSharing: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const taskStatusUpdateSchema = z.object({ status: taskStatusSchema });
export const translationStatusUpdateSchema = z.object({ status: translationStatusSchema });
export const correctionStateUpdateSchema = z.object({ state: correctionStateSchema });
export const memoryApprovalUpdateSchema = z.object({ status: memoryApprovalSchema });
export const reportStatusUpdateSchema = z.object({ status: reportStatusSchema });
export const reviewUpdateSchema = z.object({ comment: z.string().trim().max(2000).nullable().optional() })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const createLanguageSchema = z.object({
  code: z.string().trim().min(2).max(10).regex(/^[a-zA-Z-]+$/),
  nameAr: shortText,
  nameEn: shortText,
  nameFr: shortText,
  direction: directionSchema.optional(),
});
export const updateLanguageSchema = z.object({
  code: z.string().trim().min(2).max(10).regex(/^[a-zA-Z-]+$/).optional(),
  nameAr: shortText.optional(),
  nameEn: shortText.optional(),
  nameFr: shortText.optional(),
  direction: directionSchema.optional(),
  isSourceEnabled: z.boolean().optional(),
  isTargetEnabled: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const categorySchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  nameAr: shortText,
  nameEn: shortText,
  nameFr: shortText,
});
export const updateCategorySchema = categorySchema.partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const providerSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[a-z0-9_-]+$/),
  displayName: shortText,
  isEnabled: z.boolean().default(true),
});
export const providerToggleSchema = z.object({ isEnabled: z.boolean() });

export const policySchema = z.object({
  name: shortText,
  minReviewers: z.coerce.number().int().min(1).max(100).default(5),
  minAverageScore: z.coerce.number().min(0).max(5).default(4.5),
  blockOnCriticalReports: z.boolean().default(true),
  blockOnSuspiciousVoting: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  documentId: z.string().trim().max(60).nullable().optional(),
});
export const updatePolicySchema = policySchema.partial().extend({ isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const copyrightReportResolveSchema = z.object({
  status: reportStatusSchema,
  resolution: longText,
  restrictDocument: z.boolean().default(false),
});

export const creditEntryStatusSchema = z.enum(['OUTSTANDING', 'SETTLED']);
export const creditQuerySchema = paginationSchema.extend({ status: creditEntryStatusSchema.optional() });
export const creditRateSchema = z.object({
  sourceLanguageId: z.string().trim().min(1).max(60),
  targetLanguageId: z.string().trim().min(1).max(60),
  usdPerWords: z.coerce.number().min(0).max(100000),
  wordBase: z.coerce.number().int().min(1).max(100000).default(100),
  correctionFactor: z.coerce.number().min(0).max(1).default(0.25),
});
export const updateCreditRateSchema = creditRateSchema.partial().extend({
  isActive: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });
export const settleCreditSchema = z.object({
  note: z.string().trim().min(1).max(2000),
});
export const createNotificationSchema = z.object({
  userId: z.string().trim().min(1).max(60),
  type: shortText.default('ADMIN_MESSAGE'),
  title: shortText,
  body: longText,
});

export type PaginationInput = z.infer<typeof paginationSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type AdminDocumentPatch = z.infer<typeof adminDocumentPatchSchema>;
export type CreateLanguageInput = z.infer<typeof createLanguageSchema>;
export type UpdateLanguageInput = z.infer<typeof updateLanguageSchema>;
export type CategoryInput = z.infer<typeof categorySchema>;
export type ProviderInput = z.infer<typeof providerSchema>;
export type PolicyInput = z.infer<typeof policySchema>;
export type UpdatePolicyInput = z.infer<typeof updatePolicySchema>;
export type ResolveCopyrightReportInput = z.infer<typeof copyrightReportResolveSchema>;
export type CreateNotificationInput = z.infer<typeof createNotificationSchema>;
export type CreditQueryInput = z.infer<typeof creditQuerySchema>;
export type CreditRateInput = z.infer<typeof creditRateSchema>;
export type UpdateCreditRateInput = z.infer<typeof updateCreditRateSchema>;
export type SettleCreditInput = z.infer<typeof settleCreditSchema>;

import { z } from 'zod';

export const updateUserSchema = z
  .object({
    displayName: z.string().min(2).max(120).optional(),
    avatarUrl: z.string().url().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export type UpdateUserDto = z.infer<typeof updateUserSchema>;

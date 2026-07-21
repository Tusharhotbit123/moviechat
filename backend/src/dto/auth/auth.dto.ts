import { z } from 'zod';

export const registerSchema = z.object({
  email: z
    .string()
    .email()
    .max(320)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(2).max(120),
  deviceId: z.string().min(8).max(255),
  deviceName: z.string().max(255).optional(),
});
export const loginSchema = z.object({
  email: z
    .string()
    .email()
    .transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(128),
  deviceId: z.string().min(8).max(255),
  deviceName: z.string().max(255).optional(),
});
export const refreshSchema = z.object({ refreshToken: z.string().min(20) });
export const logoutSchema = z.object({
  refreshToken: z.string().min(20).optional(),
  allDevices: z.boolean().default(false),
});
export type RegisterDto = z.infer<typeof registerSchema>;
export type LoginDto = z.infer<typeof loginSchema>;

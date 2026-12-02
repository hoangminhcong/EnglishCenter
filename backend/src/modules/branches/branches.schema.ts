import { z } from 'zod';

export const publicBranchQuery = z.object({
  scope: z.enum(['all-active', 'map', 'schedule']).default('all-active'),
});

const httpUrl = z.url({ protocol: /^https?$/ });
export const branchBody = z.object({
  id: z.string().trim().min(1).max(64).default(''),
  name: z.string().trim().min(1).max(200),
  shortLabel: z.string().trim().max(100),
  studyMode: z.enum(['Offline', 'Online']),
  city: z.string().trim().max(120),
  district: z.string().trim().max(120),
  address: z.string().trim().min(1),
  phone: z.string().trim().min(1).max(30),
  email: z.string().trim().max(255).pipe(z.union([z.literal(''), z.email()])),
  workingHours: z.string().trim().max(255),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  mapUrl: z.union([z.literal(''), httpUrl]),
  image: z.union([z.literal(''), httpUrl, z.string().regex(/^\/(?![\/\\])/)]).optional(),
  isActive: z.boolean(),
  showOnMap: z.boolean(),
  showInSchedule: z.boolean(),
  displayOrder: z.int32().optional(),
});

export type BranchInput = z.infer<typeof branchBody>;
export type PublicBranchQuery = z.infer<typeof publicBranchQuery>;

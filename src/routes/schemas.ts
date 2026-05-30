/**
 * Zod schemas for validating request bodies and query parameters.
 */

import { z } from "zod";

export const createPersonSchema = z.object({
  name: z.string().min(1, "name is required"),
});

export const createRequirementSchema = z.object({
  name: z.string().min(1, "name is required"),
  qualifyingEventTypes: z
    .array(z.string().min(1))
    .min(1, "at least one qualifying event type is required"),
  requiredCount: z.number().int().positive(),
  recencyWindowDays: z.number().int().positive(),
});

export const createEventSchema = z.object({
  personId: z.string().min(1),
  eventType: z.string().min(1),
  timestamp: z
    .string()
    .datetime({ offset: true, message: "timestamp must be an ISO 8601 datetime" }),
});

export const asOfQuerySchema = z.object({
  asOf: z
    .string()
    .datetime({ offset: true, message: "asOf must be an ISO 8601 datetime" })
    .optional(),
});

export type CreatePersonInput = z.infer<typeof createPersonSchema>;
export type CreateRequirementInput = z.infer<typeof createRequirementSchema>;
export type CreateEventInput = z.infer<typeof createEventSchema>;

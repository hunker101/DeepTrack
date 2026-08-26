import { z } from 'zod';
import { CHANNELS } from './attribution.js';
import { DEVICE_TYPES } from './constants.js';

// Attribution fields are optional: the worker and the API deploy independently,
// so a worker still running the previous build must keep validating.
const attributionField = z.string().max(255).nullish();

export const IngestEventSchema = z.object({
  site_id: z.string().uuid(),
  visitor_id: z
    .string()
    .length(16)
    .regex(/^[0-9a-f]{16}$/),
  path: z.string().max(2048),
  referrer: z.string().max(2048),
  country: z.string().max(8),
  device: z.enum(DEVICE_TYPES),
  timestamp: z.number().int().nonnegative(),
  utm_source: attributionField,
  utm_medium: attributionField,
  utm_campaign: attributionField,
  utm_term: attributionField,
  utm_content: attributionField,
  click_id: attributionField,
  click_source: attributionField,
  referrer_host: attributionField,
  referrer_path: attributionField,
  channel: z.enum(CHANNELS).nullish(),
});

export type IngestEvent = z.infer<typeof IngestEventSchema>;

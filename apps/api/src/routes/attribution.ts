import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { sites, attributions, type Db } from '@deep2k/db';

// Body sent by order-attribution-capture.liquid on first-touch. All optional so
// a partial/edge-case capture (e.g. direct visit) still records a row.
const AttributionBody = z.object({
  shop: z.string().optional(),
  source: z.string().optional(),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  referrer_url: z.string().optional(),
  landing_page: z.string().optional(),
  captured_at: z.string().optional(),
});

function cors(res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

export function attributionRouter(db: Db): Router {
  const router = Router();

  router.options('/sites/:id/attribution', (_req, res) => {
    cors(res);
    res.status(204).end();
  });

  // POST /api/sites/:id/attribution
  // Public — identified by the site UUID in the URL (same model as /lead).
  // No API key: this runs in the browser where any secret would be visible.
  router.post('/sites/:id/attribution', async (req: Request, res: Response) => {
    cors(res);
    const id = req.params.id ?? '';
    const [site] = await db.select({ id: sites.id }).from(sites).where(eq(sites.id, id));
    if (!site) { res.status(404).end(); return; }

    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { res.status(400).end(); return; }
    }

    const parsed = AttributionBody.safeParse(body);
    if (!parsed.success) { res.status(400).end(); return; }
    const d = parsed.data;

    // Client timestamp is untrusted; keep only if it parses to a real date.
    let capturedAt: Date | null = null;
    if (d.captured_at) {
      const t = new Date(d.captured_at);
      if (!Number.isNaN(t.getTime())) capturedAt = t;
    }

    await db.insert(attributions).values({
      siteId: site.id,
      source: d.source || 'direct',
      medium: d.medium || 'none',
      campaign: d.campaign ?? '',
      referrerUrl: d.referrer_url ?? '',
      landingPage: d.landing_page ?? '',
      shop: d.shop ?? null,
      capturedAt,
    });

    res.status(204).end();
  });

  return router;
}

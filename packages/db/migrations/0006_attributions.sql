CREATE TABLE IF NOT EXISTS "attributions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE CASCADE,
  "source" text NOT NULL DEFAULT 'direct',
  "medium" text NOT NULL DEFAULT 'none',
  "campaign" text NOT NULL DEFAULT '',
  "referrer_url" text NOT NULL DEFAULT '',
  "landing_page" text NOT NULL DEFAULT '',
  "shop" text,
  "captured_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "attributions_site_created_idx" ON "attributions" ("site_id", "created_at");

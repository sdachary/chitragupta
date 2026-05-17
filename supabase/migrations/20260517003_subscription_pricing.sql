CREATE TABLE chitragupta.subscription_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tier TEXT NOT NULL CHECK (tier IN ('FREE', 'STARTER', 'PRO')),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  features TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_tier_cycle ON chitragupta.subscription_pricing (tier, billing_cycle);

INSERT INTO chitragupta.subscription_pricing (tier, billing_cycle, price, features) VALUES
  ('FREE', 'monthly', 0, '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}'),
  ('FREE', 'annual', 0, '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}'),
  ('STARTER', 'monthly', 499, '{"Up to 1000 transactions","Up to 20 members","GST compliance","TDS tracking","Priority email support"}'),
  ('STARTER', 'annual', 4999, '{"Up to 1000 transactions","Up to 20 members","GST compliance","TDS tracking","Priority email support","2 months free"}'),
  ('PRO', 'monthly', 1499, '{"Unlimited transactions","Unlimited members","GST compliance","TDS tracking","API access","Dedicated support","Advanced analytics","Custom reports"}'),
  ('PRO', 'annual', 14999, '{"Unlimited transactions","Unlimited members","GST compliance","TDS tracking","API access","Dedicated support","Advanced analytics","Custom reports","2 months free"}');

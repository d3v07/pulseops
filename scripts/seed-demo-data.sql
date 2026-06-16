-- Seed demo tenant and API key.
-- Actual key: demo_key_change_this
-- key_hash verified by scripts/test-hash.js.
-- key_fingerprint is SHA-256("demo_key_change_this").

INSERT INTO organizations (id, name, created_at)
VALUES ('00000000-0000-0000-0000-000000000001', 'Demo Organization', NOW())
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    updated_at = NOW();

INSERT INTO projects (id, org_id, name, created_at)
VALUES (
    '00000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000001',
    'Demo Project',
    NOW()
)
ON CONFLICT (id) DO UPDATE SET
    org_id = EXCLUDED.org_id,
    name = EXCLUDED.name,
    updated_at = NOW();

INSERT INTO api_keys (
    id,
    org_id,
    project_id,
    key_hash,
    key_fingerprint,
    name,
    active,
    created_at,
    last_used_at
)
VALUES (
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002',
    '$2b$10$NQbr7kAR4n9lQ1/JwS0jn.sEhYgR4Pi5VejnFudNV/LNpk9DIHSOy',
    '3543274f3d56b4b5860dd25cfb944d60e953fbe9c67f3de2d1deaf2befae1b7f',
    'Demo API Key',
    TRUE,
    NOW(),
    NOW()
)
ON CONFLICT (key_fingerprint) DO UPDATE SET
    org_id = EXCLUDED.org_id,
    project_id = EXCLUDED.project_id,
    key_hash = EXCLUDED.key_hash,
    name = EXCLUDED.name,
    active = EXCLUDED.active,
    last_used_at = EXCLUDED.last_used_at;

SELECT 'Seed data inserted successfully' AS status;

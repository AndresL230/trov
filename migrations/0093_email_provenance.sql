-- 0093_email_provenance: WHO set `persons.email` (security audit 1203, AUD-T3-03; docs/architecture/notifications.md ›
-- Address). A person is one row across every org and `persons.email` is where every org's digest for them went. An
-- org's admin may type it for a member who is in no other org (`PUT …/notifications/persons/:handle`) — and that
-- rule was checked only at the write, so the typed address later received ANOTHER org's digest once the person
-- joined it. The address now carries where it came from, and the rule is held at every send. ADDITIVE:
--   · persons.email_set_by_org — NULL: the address is the person's OWN (they typed it in Settings, or a sign-in
--     provider gave it). An org id: that org's admin typed it; it receives THAT org's mail only. '' (empty): an
--     admin typed it, of an org that can no longer be named (deleted since — src/deletion/org.ts — or unknown, from
--     the backfill below); it receives no org's mail. Where the stored address may not be used, the mail goes to the
--     person's newest provider-VERIFIED address (`identities.verified_email`), or is not sent
--     (src/notifications/run.ts `ORG_ADDRESS`). The person saving an address in Settings makes it their own (NULL).
-- BACKFILL (conservative: an address of unknown origin is treated as admin-set). Nothing recorded who wrote an
-- address before this, so:
--   · an address that equals one a provider verified for that person is theirs (stays NULL);
--   · any other address — the person typed it, or an admin did — is marked: with the person's ONE organization (a
--     Sample workspace is not counted, as in the route's own rule) when they are in exactly one, since an admin could
--     only ever write while the person was in no other org; with '' when they are in none or in several.
--   No address is changed or removed. What changes for the marked rows: a person in exactly one org keeps getting
--   that org's digest at the same address; a person in several, whose address is not a provider-verified one, gets
--   their digests at their newest verified address instead — or none, if no provider verified one — until they save
--   the address in Settings › Email notifications. CHECK BEFORE APPLYING who that is:
--     SELECT p.handle, p.email FROM persons p WHERE p.email IS NOT NULL AND p.email <> ''
--        AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.person = p.handle AND i.verified_email IS NOT NULL
--                          AND lower(i.verified_email) = lower(p.email))
--        AND (SELECT COUNT(*) FROM memberships m JOIN orgs o ON o.id = m.org_id
--              WHERE m.user_id = p.handle COLLATE NOCASE AND o.sample = 0) <> 1;
-- Rollback by hand (the old Worker never reads the column, so it may also simply stay):
--   ALTER TABLE persons DROP COLUMN email_set_by_org;
-- then DELETE FROM d1_migrations WHERE name = '0093_email_provenance.sql'.
ALTER TABLE persons ADD COLUMN email_set_by_org TEXT;

UPDATE persons SET email_set_by_org = CASE
    WHEN (SELECT COUNT(*) FROM memberships m JOIN orgs o ON o.id = m.org_id
           WHERE m.user_id = persons.handle COLLATE NOCASE AND o.sample = 0) = 1
    THEN (SELECT m.org_id FROM memberships m JOIN orgs o ON o.id = m.org_id
           WHERE m.user_id = persons.handle COLLATE NOCASE AND o.sample = 0)
    ELSE '' END
 WHERE email IS NOT NULL AND email <> ''
   AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.person = persons.handle AND i.verified_email IS NOT NULL
                     AND lower(i.verified_email) = lower(persons.email));

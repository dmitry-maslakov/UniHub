-- A link's mime says what its item's text is, for an item without bytes: the
-- pages of these connectors are HTML, which their next read of a page will
-- say itself, but a page that doesn't change isn't read again
UPDATE "Link" l
SET mime = 'text/html'
FROM "Connection" c
WHERE c.id = l."connectionId"
  AND c."connectorId" IN ('pmwiki', 'website')
  AND l."textHash" IS NOT NULL
  AND l."contentRefId" IS NULL;

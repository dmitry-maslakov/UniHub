-- What was kept while an app from before #278 (which stopped reading them) could still
-- run beside the new one, dropped now that none does (README, Updating):
-- personal API keys, a connector's url and owner, and the http transport.
-- Nothing writes them any longer and none was ever made: refuses to drop
-- anything if one was after all.

-- All of it or none: prisma runs a migration's statements one by one
BEGIN;

-- Nothing written between the check and the drop
LOCK TABLE "apikey", "Connector" IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "apikey")
    OR EXISTS (SELECT 1 FROM "Connector" WHERE "url" IS NOT NULL
      OR "ownerUserId" IS NOT NULL OR "transport" = 'http')
  THEN RAISE EXCEPTION 'API keys, connector urls, owners or http still in use'; END IF;
END $$;

DROP TABLE "apikey";

DROP INDEX "Connector_ownerUserId_idx";
ALTER TABLE "Connector" DROP CONSTRAINT "Connector_owner_check",
  DROP COLUMN "url",
  DROP COLUMN "ownerUserId",
  ADD CONSTRAINT "Connector_owner_check"
    CHECK (("trust" = 'personal') = "perUser");

-- Postgres can't drop an enum's value: a type without it takes its place
ALTER TYPE "ConnectorTransport" RENAME TO "ConnectorTransport_old";
CREATE TYPE "ConnectorTransport" AS ENUM ('builtin', 'grpc');
ALTER TABLE "Connector" ALTER COLUMN "transport"
  TYPE "ConnectorTransport" USING "transport"::text::"ConnectorTransport";
DROP TYPE "ConnectorTransport_old";

COMMIT;

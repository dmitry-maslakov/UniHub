-- no connector has an owner any more: the app no longer reads ownerUserId,
-- so a row with one would be every user's. Fails here if any has one. The
-- app before this one still writes the column, as null; it is dropped in a
-- later migration
ALTER TABLE "Connector" DROP CONSTRAINT "Connector_owner_check";
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_owner_check"
  CHECK ("ownerUserId" IS NULL AND ("trust" = 'personal') = "perUser");

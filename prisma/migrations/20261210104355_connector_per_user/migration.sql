-- a connector any user connects for themselves (perUser), and one whose
-- links no sync run confirms (confirms false): connections.prisma

-- AlterTable
ALTER TABLE "Connector" ADD COLUMN     "confirms" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "perUser" BOOLEAN NOT NULL DEFAULT false;

-- a personal connector is its owner's or (perUser) every user's for
-- themselves, a trusted one nobody's
ALTER TABLE "Connector" DROP CONSTRAINT "Connector_owner_check";
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_owner_check"
  CHECK (
    ("trust" = 'personal') = ("ownerUserId" IS NOT NULL OR "perUser")
    AND NOT ("perUser" AND "ownerUserId" IS NOT NULL)
  );

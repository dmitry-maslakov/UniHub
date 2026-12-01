-- the courses users ask for by an address, each with the account that
-- reads it (accounts.prisma, RequestedCourse)
-- CreateTable
CREATE TABLE "RequestedCourse" (
    "accountId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestedCourse_pkey" PRIMARY KEY ("accountId","externalId")
);

-- AddForeignKey
ALTER TABLE "RequestedCourse" ADD CONSTRAINT "RequestedCourse_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PortalAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

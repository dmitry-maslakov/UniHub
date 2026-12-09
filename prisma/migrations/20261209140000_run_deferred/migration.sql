-- what a run leaves for its Finish (catalog.prisma, RunDeferred)

-- CreateTable
CREATE TABLE "RunDeferred" (
    "runId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunDeferred_pkey" PRIMARY KEY ("runId","kind","scope")
);

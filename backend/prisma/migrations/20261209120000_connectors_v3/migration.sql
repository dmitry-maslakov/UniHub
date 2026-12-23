-- Connectors v3 (connectors-v3.md): connectors, connections, groups,
-- items and their links, contents, sets and runs. No data is carried over:
-- the old catalog (portal courses, items, files, their versions and
-- sights), ingest (sync state) and accounts (portal accounts, picks,
-- requested courses) are dropped, and users connect their sources again.
-- Kept: users and everything Better Auth's, Course, CourseAccess, and
-- what processing made of contents (Representation, Unpacking, Member),
-- keyed by sha256, so resynced bytes aren't processed again. Course links
-- and hidden courses named portal courses: they start empty, keyed by a
-- top item's (space, key) now.

-- DropTable: the old catalog, its triggers with it
DROP TABLE "CourseSight", "ItemSight", "FileSight", "AccountView",
  "CourseVersion", "ItemVersion", "FileVersion",
  "CourseLink", "File", "Item", "PortalCourse";

-- the functions those triggers ran (20261106120000_catalog_versions,
-- 20261107120000_instances)
DROP FUNCTION "catalog_in_versions"();
DROP FUNCTION "catalog_one_site"();

-- DropTable: ingest
DROP TABLE "SyncState";

-- DropTable: accounts
DROP TABLE "HiddenCourse", "Pick", "WantedCourse", "RequestedCourse",
  "PortalCredential", "PortalAccount";

-- CreateEnum
CREATE TYPE "ConnectorTransport" AS ENUM ('builtin', 'grpc', 'http');

-- CreateEnum
CREATE TYPE "ConnectorTrust" AS ENUM ('trusted', 'personal');

-- CreateEnum
CREATE TYPE "ConnectionOwner" AS ENUM ('user', 'group');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('active', 'rejected', 'disabled');

-- CreateEnum
CREATE TYPE "GroupMemberSource" AS ENUM ('manual', 'rule');

-- CreateEnum
CREATE TYPE "RunTrigger" AS ENUM ('schedule', 'manual', 'connector', 'configure');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "RunFailCode" AS ENUM ('auth', 'not_found', 'forbidden', 'rate_limited', 'down');

-- CreateTable
CREATE TABLE "Item" (
    "id" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Link" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "connectionId" TEXT,
    "setId" TEXT,
    "parentId" TEXT,
    "rootId" TEXT,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "mime" TEXT,
    "size" BIGINT,
    "publishedAt" TIMESTAMP(3),
    "sourceUpdatedAt" TIMESTAMP(3),
    "meta" JSONB,
    "attrs" JSONB,
    "textHash" TEXT,
    "contentRefId" TEXT,
    "confirmedRunId" TEXT,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Text" (
    "hash" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Text_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "ContentRef" (
    "id" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "contentId" TEXT NOT NULL,
    "hash" TEXT,
    "size" BIGINT,
    "leaseUntil" TIMESTAMP(3),
    "leaseRunId" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentRef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItemSet" (
    "id" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionSet" (
    "connectionId" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT '',
    "setId" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectionSet_pkey" PRIMARY KEY ("connectionId","scope")
);

-- CreateTable
CREATE TABLE "CourseLink" (
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "year" INTEGER,

    CONSTRAINT "CourseLink_pkey" PRIMARY KEY ("space","key")
);

-- CreateTable
CREATE TABLE "HiddenCourse" (
    "userId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,

    CONSTRAINT "HiddenCourse_pkey" PRIMARY KEY ("userId","space","key")
);

-- CreateTable
CREATE TABLE "Connector" (
    "id" TEXT NOT NULL,
    "transport" "ConnectorTransport" NOT NULL,
    "trust" "ConnectorTrust" NOT NULL,
    "url" TEXT,
    "ownerUserId" TEXT,
    "manifest" JSONB NOT NULL DEFAULT '{}',
    "announcedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Connector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectorKey" (
    "id" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ConnectorKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Connection" (
    "id" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ownerType" "ConnectionOwner" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "state" JSONB NOT NULL DEFAULT '{}',
    "status" "ConnectionStatus" NOT NULL DEFAULT 'active',
    "expiresAt" TIMESTAMP(3),
    "identity" TEXT,
    "space" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionSecret" (
    "connectionId" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectionSecret_pkey" PRIMARY KEY ("connectionId")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "userId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("userId","connectionId")
);

-- CreateTable
CREATE TABLE "Group" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emailDomains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupMember" (
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "GroupMemberSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupMember_pkey" PRIMARY KEY ("groupId","userId")
);

-- CreateTable
CREATE TABLE "Run" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "trigger" "RunTrigger" NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'queued',
    "jobId" TEXT,
    "tokenHash" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "upserts" INTEGER NOT NULL DEFAULT 0,
    "blobs" INTEGER NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "expected" INTEGER,
    "failCode" "RunFailCode",
    "failScope" TEXT,
    "failMessage" TEXT,
    "retryAfter" TIMESTAMP(3),

    CONSTRAINT "Run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Link_connectionId_parentId_idx" ON "Link"("connectionId", "parentId");

-- CreateIndex
CREATE INDEX "Link_rootId_idx" ON "Link"("rootId");

-- CreateIndex
CREATE INDEX "Link_contentRefId_idx" ON "Link"("contentRefId");

-- CreateIndex
CREATE INDEX "Link_itemId_idx" ON "Link"("itemId");

-- CreateIndex
CREATE INDEX "Link_textHash_idx" ON "Link"("textHash");

-- CreateIndex
CREATE UNIQUE INDEX "Link_connectionId_itemId_key" ON "Link"("connectionId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "Link_setId_itemId_key" ON "Link"("setId", "itemId");

-- CreateIndex
CREATE INDEX "ContentRef_hash_idx" ON "ContentRef"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "ContentRef_space_contentId_key" ON "ContentRef"("space", "contentId");

-- CreateIndex
CREATE UNIQUE INDEX "ItemSet_space_key_key" ON "ItemSet"("space", "key");

-- CreateIndex
CREATE INDEX "ConnectionSet_setId_idx" ON "ConnectionSet"("setId");

-- CreateIndex
CREATE INDEX "CourseLink_courseId_idx" ON "CourseLink"("courseId");

-- CreateIndex
CREATE INDEX "Connector_ownerUserId_idx" ON "Connector"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectorKey_hash_key" ON "ConnectorKey"("hash");

-- CreateIndex
CREATE INDEX "ConnectorKey_connectorId_idx" ON "ConnectorKey"("connectorId");

-- CreateIndex
CREATE INDEX "Connection_ownerType_ownerId_idx" ON "Connection"("ownerType", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "Connection_connectorId_ownerType_ownerId_identity_key" ON "Connection"("connectorId", "ownerType", "ownerId", "identity");

-- CreateIndex
CREATE INDEX "Subscription_connectionId_idx" ON "Subscription"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "Group_slug_key" ON "Group"("slug");

-- CreateIndex
CREATE INDEX "GroupMember_userId_idx" ON "GroupMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Run_tokenHash_key" ON "Run"("tokenHash");

-- CreateIndex
CREATE INDEX "Run_connectionId_createdAt_idx" ON "Run"("connectionId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Run_status_idx" ON "Run"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Item_space_key_key" ON "Item"("space", "key");

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_setId_fkey" FOREIGN KEY ("setId") REFERENCES "ItemSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_rootId_fkey" FOREIGN KEY ("rootId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Link" ADD CONSTRAINT "Link_contentRefId_fkey" FOREIGN KEY ("contentRefId") REFERENCES "ContentRef"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionSet" ADD CONSTRAINT "ConnectionSet_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionSet" ADD CONSTRAINT "ConnectionSet_setId_fkey" FOREIGN KEY ("setId") REFERENCES "ItemSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectorKey" ADD CONSTRAINT "ConnectorKey_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "Connector"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Connection" ADD CONSTRAINT "Connection_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "Connector"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionSecret" ADD CONSTRAINT "ConnectionSecret_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "Connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CourseLink" ADD CONSTRAINT "CourseLink_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What prisma's schema can't say

-- a link is a connection's or a set's, never both
ALTER TABLE "Link" ADD CONSTRAINT "Link_one_owner_check"
  CHECK (num_nonnulls("connectionId", "setId") = 1);

-- a connection's state is small (connectors-v3.md, §2)
ALTER TABLE "Connection" ADD CONSTRAINT "Connection_state_size_check"
  CHECK (octet_length("state"::text) <= 65536);

-- a personal connector is its owner's, a trusted one nobody's
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_owner_check"
  CHECK (("trust" = 'personal') = ("ownerUserId" IS NOT NULL));

-- at most one run of a connection waits or goes at a time
CREATE UNIQUE INDEX "Run_connectionId_active_key" ON "Run"("connectionId")
  WHERE "status" IN ('queued', 'running');

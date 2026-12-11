-- where a user shows a course of theirs in another course they read (README,
-- Course placement): connections.prisma. No foreign keys: the users are
-- identity's, the top items and courses catalog's
-- CreateTable
CREATE TABLE "CoursePlacement" (
    "userId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "intoCourseId" TEXT,
    "intoSpace" TEXT,
    "intoKey" TEXT,
    "year" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoursePlacement_pkey" PRIMARY KEY ("userId","space","key"),
    -- an admin's course, or the course of a top item (an anchor): one of them
    CONSTRAINT "CoursePlacement_one_target" CHECK (
      ("intoCourseId" IS NOT NULL)::int
      + ("intoSpace" IS NOT NULL AND "intoKey" IS NOT NULL)::int = 1
      AND ("intoSpace" IS NULL) = ("intoKey" IS NULL))
);

-- The move, all of it or none: prisma runs a migration's statements one by
-- one, so a failure partway would leave a folder in both or in neither
BEGIN;

-- CourseLink at once in the strongest mode: the copy takes every link
-- committed before it, and none comes in between. An app from before that
-- shows a folder in a course meanwhile waits for the commit, and the
-- trigger at the end refuses it (README, Updating)
LOCK TABLE "CourseLink" IN ACCESS EXCLUSIVE MODE;

-- a user's own top item (of a personal connector's connection they own:
-- their uploads' folder) shown in an admin's course was a CourseLink that
-- only they read; it's their placement into that course now, for the same
-- year
INSERT INTO "CoursePlacement" ("userId", "space", "key", "intoCourseId", "year")
SELECT c."ownerId", cl."space", cl."key", cl."courseId", cl."year"
FROM "CourseLink" cl
JOIN "Connection" c ON c."space" = cl."space" AND c."ownerType" = 'user'
JOIN "Connector" k ON k."id" = c."connectorId" AND k."trust" = 'personal'
ON CONFLICT DO NOTHING;

DELETE FROM "CourseLink" cl
USING "Connection" c, "Connector" k
WHERE c."space" = cl."space" AND c."ownerType" = 'user'
  AND k."id" = c."connectorId" AND k."trust" = 'personal';

-- An app from before, still running beside this one for a while, has a
-- user's own top item shown in a course refused rather than kept where
-- nothing reads it: a write conflict, tried again on the new app. A link of
-- a space no personal connection of a user's is goes as before, an
-- admin's; deleting one does too
CREATE FUNCTION "course_placements_moved"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Connection" c
    JOIN "Connector" k ON k."id" = c."connectorId" AND k."trust" = 'personal'
    WHERE c."space" = NEW."space" AND c."ownerType" = 'user'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'moved to CoursePlacement';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "CourseLink_personal_moved" BEFORE INSERT OR UPDATE ON "CourseLink"
  FOR EACH ROW EXECUTE FUNCTION "course_placements_moved"();

COMMIT;

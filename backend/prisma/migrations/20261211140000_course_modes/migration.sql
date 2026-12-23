-- how a user keeps each course they read, by its top items (README,
-- Course modes): connections.prisma. No foreign keys: the users are
-- identity's, the top items catalog's
-- CreateEnum
CREATE TYPE "CourseMode" AS ENUM ('main', 'search', 'background');

-- CreateTable
CREATE TABLE "CourseSetting" (
    "userId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "mode" "CourseMode" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourseSetting_pkey" PRIMARY KEY ("userId","space","key")
);

-- The moves and the triggers, all of it or none: prisma runs a migration's
-- statements one by one, so a failure partway would leave some rows moved
-- and the old tables still written to
BEGIN;

-- The old tables at once in the strongest mode: the copies below take
-- every write committed before them, and none comes in between. An app
-- from before that writes meanwhile waits for the commit, and the triggers
-- at the end refuse it (README, Updating)
LOCK TABLE "Subscription", "HiddenCourse" IN ACCESS EXCLUSIVE MODE;

-- a subscription to a group's connection is `main` for its top items:
-- those of its own links and of the sets it uses. A course the source
-- makes later is in the background, as any other group's
INSERT INTO "CourseSetting" ("userId", "space", "key", "mode", "updatedAt")
SELECT DISTINCT s."userId", i."space", i."key", 'main'::"CourseMode", now()
FROM "Subscription" s
JOIN "Link" l ON l."rootId" = l."itemId"
  AND (l."connectionId" = s."connectionId"
    OR l."setId" IN (SELECT cs."setId" FROM "ConnectionSet" cs
                     WHERE cs."connectionId" = s."connectionId"))
JOIN "Item" i ON i."id" = l."itemId"
ON CONFLICT DO NOTHING;

-- a hidden course is in the background, one subscribed to as well
INSERT INTO "CourseSetting" ("userId", "space", "key", "mode", "updatedAt")
SELECT h."userId", h."space", h."key", 'background'::"CourseMode", now()
FROM "HiddenCourse" h
ON CONFLICT ("userId", "space", "key")
DO UPDATE SET "mode" = 'background', "updatedAt" = now();

-- An app from before, still running beside this one for a while, has its
-- subscribing and hiding refused rather than lost, its unsubscribing and
-- showing too: a write conflict, tried again on the new app. What the
-- database removes with a connection (its foreign key's cascade, a
-- trigger's depth past 0) goes as before, and so does what the new app
-- removes of a deleted user's, saying so in its transaction. The tables
-- are dropped once no app from before runs
CREATE FUNCTION "course_settings_moved"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'moved to CourseSetting';
END $$;

CREATE TRIGGER "Subscription_moved" BEFORE INSERT OR UPDATE ON "Subscription"
  FOR EACH ROW EXECUTE FUNCTION "course_settings_moved"();
CREATE TRIGGER "HiddenCourse_moved" BEFORE INSERT OR UPDATE ON "HiddenCourse"
  FOR EACH ROW EXECUTE FUNCTION "course_settings_moved"();
CREATE TRIGGER "Subscription_moved_delete" BEFORE DELETE ON "Subscription"
  FOR EACH ROW WHEN (pg_trigger_depth() = 0
    AND current_setting('unihub.old_course_rows', true) IS DISTINCT FROM 'remove')
  EXECUTE FUNCTION "course_settings_moved"();
CREATE TRIGGER "HiddenCourse_moved_delete" BEFORE DELETE ON "HiddenCourse"
  FOR EACH ROW WHEN (pg_trigger_depth() = 0
    AND current_setting('unihub.old_course_rows', true) IS DISTINCT FROM 'remove')
  EXECUTE FUNCTION "course_settings_moved"();

COMMIT;

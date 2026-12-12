-- What was kept while an app from before admin courses and school emails
-- were removed could still run beside the new one, dropped now that none
-- does (README, Updating): admins' courses, their links and grants, a
-- placement's target by such a course's id, and school emails. None was
-- ever made: refuses to drop anything if one was after all.

-- All of it or none: prisma runs a migration's statements one by one
BEGIN;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "Course") OR EXISTS (SELECT 1 FROM "CourseAccess")
    OR EXISTS (SELECT 1 FROM "CourseLink")
    OR EXISTS (SELECT 1 FROM "CoursePlacement" WHERE "intoCourseId" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "UserEmail")
  THEN RAISE EXCEPTION 'admin courses or school emails still in use'; END IF;
END $$;

ALTER TABLE "CoursePlacement" DROP CONSTRAINT "CoursePlacement_one_target",
  DROP COLUMN "intoCourseId",
  ALTER COLUMN "intoSpace" SET NOT NULL,
  ALTER COLUMN "intoKey" SET NOT NULL;

DROP TABLE "CourseAccess", "CourseLink", "Course", "UserEmail";

COMMIT;

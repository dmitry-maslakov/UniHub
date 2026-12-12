-- What was kept while an app from before admin courses and school emails
-- were removed could still run beside the new one, dropped now that none
-- does (README, Updating): admins' courses, their links and grants, a
-- placement's target by such a course's id, and school emails. None was
-- ever made: refuses to drop anything if one was after all. A school email
-- whose code was asked for but never entered counted for nothing, so it
-- does not stop the drop.

-- All of it or none: prisma runs a migration's statements one by one
BEGIN;

-- Nothing written between the check and the drop
LOCK TABLE "Course", "CourseAccess", "CourseLink", "CoursePlacement", "UserEmail"
  IN ACCESS EXCLUSIVE MODE;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "Course") OR EXISTS (SELECT 1 FROM "CourseAccess")
    OR EXISTS (SELECT 1 FROM "CourseLink")
    OR EXISTS (SELECT 1 FROM "CoursePlacement" WHERE "intoCourseId" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "UserEmail" WHERE "verifiedAt" IS NOT NULL)
  THEN RAISE EXCEPTION 'admin courses or school emails still in use'; END IF;
END $$;

ALTER TABLE "CoursePlacement" DROP CONSTRAINT "CoursePlacement_one_target",
  DROP COLUMN "intoCourseId",
  ALTER COLUMN "intoSpace" SET NOT NULL,
  ALTER COLUMN "intoKey" SET NOT NULL;

DROP TABLE "CourseAccess", "CourseLink", "Course", "UserEmail";

COMMIT;

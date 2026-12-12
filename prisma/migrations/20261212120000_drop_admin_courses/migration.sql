-- Admin courses and their grants are gone (no row of either was ever made):
-- every top item is a course of its own, and a placement's target is always
-- another top item (an anchor). A placement into an admin's course, of
-- which there is none, would be one nobody follows: it goes.

BEGIN;

DELETE FROM "CoursePlacement" WHERE "intoCourseId" IS NOT NULL;

ALTER TABLE "CoursePlacement" DROP CONSTRAINT "CoursePlacement_one_target",
  DROP COLUMN "intoCourseId",
  ALTER COLUMN "intoSpace" SET NOT NULL,
  ALTER COLUMN "intoKey" SET NOT NULL;

DROP TABLE "CourseAccess";
DROP TABLE "CourseLink";
DROP TABLE "Course";

COMMIT;

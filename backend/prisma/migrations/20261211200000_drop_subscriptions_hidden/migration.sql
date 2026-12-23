-- What was kept while an app from before course modes and placements
-- (20261211140000_course_modes, 20261211160000_course_placements) could
-- still run beside the new one, dropped now that none does (README,
-- Updating): the tables subscriptions and hidden courses were in, moved to
-- CourseSetting, and the triggers that refused the old app's writes.

-- All of it or none: prisma runs a migration's statements one by one
BEGIN;

-- The move of the users' own CourseLinks into placements once more, should
-- one have come in past the trigger (a link made before its space's
-- connection was): a user's own top item (of a personal connector's
-- connection they own, their uploads' folder) shown in an admin's course
-- is their placement into that course, for the same year. A placement they
-- made since stays as they made it. Under the lock, as the first move was
LOCK TABLE "CourseLink" IN ACCESS EXCLUSIVE MODE;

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

DROP TRIGGER "CourseLink_personal_moved" ON "CourseLink";
DROP FUNCTION "course_placements_moved"();

-- their triggers (Subscription_moved, HiddenCourse_moved and their deletes')
-- go with them
DROP TABLE "Subscription", "HiddenCourse";
DROP FUNCTION "course_settings_moved"();

COMMIT;

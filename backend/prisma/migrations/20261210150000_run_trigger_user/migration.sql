-- a write of a connection's own user (an upload), a run of its own:
-- runs.prisma
ALTER TYPE "RunTrigger" ADD VALUE 'user';

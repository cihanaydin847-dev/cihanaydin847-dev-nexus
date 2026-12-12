-- AlterTable
ALTER TABLE "player_profiles" ALTER COLUMN "citizen_no" DROP DEFAULT;
DROP SEQUENCE "player_profiles_citizen_no_seq";

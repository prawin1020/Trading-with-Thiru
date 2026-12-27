-- AlterTable
ALTER TABLE "indicators" ADD COLUMN "avg_volume_20d" REAL;

-- CreateTable
CREATE TABLE "saved_screens" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "slug" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "query" TEXT NOT NULL,
    "ast" JSONB NOT NULL,
    "universe" TEXT NOT NULL,
    "columns" JSONB,
    "sort" JSONB,
    "limit" INTEGER,
    "pending" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "saved_screens_slug_key" ON "saved_screens"("slug");

-- Written by hand from here on.

-- Fills the new column for the days that already have figures. From now on the sync writes it.
UPDATE "indicators" SET "avg_volume_20d" = b."volume" / "indicators"."volume_vs_20d"
FROM "daily_bars" AS b
WHERE b."symbol" = "indicators"."symbol" AND b."date" = "indicators"."date";
UPDATE "indicators" SET "unadjusted_fields" = replace("unadjusted_fields", 'volume_vs_20d', 'avg_volume_20d,volume_vs_20d')
WHERE "unadjusted_fields" LIKE '%volume_vs_20d%';

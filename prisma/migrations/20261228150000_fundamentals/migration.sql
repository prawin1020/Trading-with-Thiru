-- CreateTable
CREATE TABLE "fundamental_snapshots" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "as_of" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "synthetic" BOOLEAN NOT NULL,
    "scope" TEXT,
    "file" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "stocks" INTEGER NOT NULL,
    "columns" JSONB NOT NULL,
    "imported_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "fundamental_rows" (
    "snapshot_id" INTEGER NOT NULL,
    "line" INTEGER NOT NULL,
    "company" TEXT NOT NULL,
    "cells" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "symbol" TEXT,
    "reason" TEXT NOT NULL,

    PRIMARY KEY ("snapshot_id", "line"),
    CONSTRAINT "fundamental_rows_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "fundamental_snapshots" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "fundamental_rows_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "fundamental_values" (
    "snapshot_id" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "number" REAL,
    "text" TEXT,

    PRIMARY KEY ("snapshot_id", "symbol", "field"),
    CONSTRAINT "fundamental_values_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "fundamental_snapshots" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "fundamental_values_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "fundamental_flags" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "snapshot_id" INTEGER NOT NULL,
    "line" INTEGER NOT NULL,
    "symbol" TEXT,
    "field" TEXT,
    "detail" TEXT NOT NULL,
    CONSTRAINT "fundamental_flags_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "fundamental_snapshots" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "fundamental_snapshots_as_of_sha256_key" ON "fundamental_snapshots"("as_of", "sha256");

-- CreateIndex
CREATE INDEX "fundamental_rows_snapshot_id_symbol_idx" ON "fundamental_rows"("snapshot_id", "symbol");

-- CreateIndex
CREATE INDEX "fundamental_flags_snapshot_id_symbol_idx" ON "fundamental_flags"("snapshot_id", "symbol");

-- Written by hand from here on.

-- What an export said on its day stays as it was. Importing the same file again replaces the whole snapshot.
CREATE TRIGGER "fundamental_snapshots_no_update" BEFORE UPDATE ON "fundamental_snapshots"
BEGIN SELECT RAISE(ABORT, 'fundamental_snapshots describes an export and cannot be changed'); END;
CREATE TRIGGER "fundamental_rows_no_update" BEFORE UPDATE ON "fundamental_rows"
BEGIN SELECT RAISE(ABORT, 'fundamental_rows holds an export word for word and cannot be changed'); END;
CREATE TRIGGER "fundamental_values_no_update" BEFORE UPDATE ON "fundamental_values"
BEGIN SELECT RAISE(ABORT, 'fundamental_values holds the figures of an export and cannot be changed'); END;

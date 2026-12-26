-- CreateTable
CREATE TABLE "symbols" (
    "symbol" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT,
    "industry" TEXT,
    "industry_source" TEXT,
    "isin" TEXT
);

-- CreateTable
CREATE TABLE "indices" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "constituents_as_of" TEXT
);

-- CreateTable
CREATE TABLE "constituent_membership" (
    "index_id" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "valid_from" TEXT NOT NULL,
    "valid_to" TEXT,

    PRIMARY KEY ("index_id", "symbol", "valid_from"),
    CONSTRAINT "constituent_membership_index_id_fkey" FOREIGN KEY ("index_id") REFERENCES "indices" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "constituent_membership_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "daily_bars" (
    "symbol" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "open" REAL NOT NULL,
    "high" REAL NOT NULL,
    "low" REAL NOT NULL,
    "close" REAL NOT NULL,
    "prev_close" REAL,
    "volume" REAL NOT NULL,
    "turnover" REAL,
    "series" TEXT,
    "source" TEXT NOT NULL,
    "fetched_at" DATETIME NOT NULL,

    PRIMARY KEY ("symbol", "date"),
    CONSTRAINT "daily_bars_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "index_bars" (
    "index_id" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "open" REAL,
    "high" REAL,
    "low" REAL,
    "close" REAL NOT NULL,
    "pct_change" REAL,
    "volume" REAL,
    "turnover_cr" REAL,
    "pe" REAL,
    "pb" REAL,
    "dividend_yield" REAL,
    "source" TEXT NOT NULL,
    "fetched_at" DATETIME NOT NULL,

    PRIMARY KEY ("index_id", "date"),
    CONSTRAINT "index_bars_index_id_fkey" FOREIGN KEY ("index_id") REFERENCES "indices" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "corporate_actions" (
    "symbol" TEXT NOT NULL,
    "ex_date" TEXT NOT NULL,
    "action_type" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "factor" REAL NOT NULL,

    PRIMARY KEY ("symbol", "ex_date", "purpose"),
    CONSTRAINT "corporate_actions_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "price_adjustments" (
    "symbol" TEXT NOT NULL,
    "ex_date" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "factor" REAL,
    "cumulative_factor" REAL,
    "reason" TEXT NOT NULL,

    PRIMARY KEY ("symbol", "ex_date", "status"),
    CONSTRAINT "price_adjustments_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "indicators" (
    "symbol" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "close" REAL NOT NULL,
    "ret_1d" REAL,
    "ret_1w" REAL,
    "ret_1m" REAL,
    "ret_3m" REAL,
    "ret_6m" REAL,
    "ret_ytd" REAL,
    "ret_1y" REAL,
    "ret_3y" REAL,
    "ret_5y" REAL,
    "dma_20" REAL,
    "dma_50" REAL,
    "dma_100" REAL,
    "dma_200" REAL,
    "ema_20" REAL,
    "ema_50" REAL,
    "rsi_14" REAL,
    "atr_14" REAL,
    "volatility_30d" REAL,
    "volume_vs_20d" REAL,
    "high_52w" REAL,
    "high_52w_on" TEXT,
    "low_52w" REAL,
    "low_52w_on" TEXT,
    "pct_from_52w_high" REAL,
    "pct_from_52w_low" REAL,
    "rs_nifty_3m" REAL,
    "rs_nifty_6m" REAL,
    "dma_50_over_200_cross" INTEGER,
    "ema_20_over_50_cross" INTEGER,
    "price_over_dma_200_cross" INTEGER,
    "golden_cross_on" TEXT,
    "death_cross_on" TEXT,
    "history_from" TEXT NOT NULL,
    "unadjusted_fields" TEXT,
    "unadjusted_reason" TEXT,

    PRIMARY KEY ("symbol", "date"),
    CONSTRAINT "indicators_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "symbols" ("symbol") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sync_state" (
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "covered_from" TEXT,
    "covered_to" TEXT,
    "at_start" BOOLEAN NOT NULL DEFAULT false,
    "actions_from" TEXT,
    "actions_to" TEXT,
    "error" TEXT,
    "updated_at" DATETIME NOT NULL,

    PRIMARY KEY ("kind", "name")
);

-- CreateTable
CREATE TABLE "mcp_call_log" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sent_at" DATETIME NOT NULL,
    "day" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "server" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "tool" TEXT,
    "args" TEXT,
    "http_status" INTEGER,
    "error" TEXT,
    "duration_ms" INTEGER
);

-- CreateTable
CREATE TABLE "mcp_cache" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "fetched_at" DATETIME NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "data" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "data_issues" (
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "found_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("kind", "subject", "date")
);

-- CreateIndex
CREATE UNIQUE INDEX "indices_name_key" ON "indices"("name");

-- CreateIndex
CREATE INDEX "constituent_membership_symbol_idx" ON "constituent_membership"("symbol");

-- CreateIndex
CREATE INDEX "daily_bars_date_idx" ON "daily_bars"("date");

-- CreateIndex
CREATE INDEX "index_bars_date_idx" ON "index_bars"("date");

-- CreateIndex
CREATE INDEX "indicators_date_idx" ON "indicators"("date");

-- CreateIndex
CREATE INDEX "mcp_call_log_day_job_idx" ON "mcp_call_log"("day", "job");

-- CreateIndex
CREATE INDEX "mcp_call_log_sent_at_idx" ON "mcp_call_log"("sent_at");

-- Written by hand from here on.

-- Prices are kept exactly as published. Adjusting them happens in price_adjustments and adjusted_bars.
CREATE TRIGGER "daily_bars_no_update" BEFORE UPDATE ON "daily_bars"
BEGIN SELECT RAISE(ABORT, 'daily_bars holds prices as published and cannot be changed'); END;
CREATE TRIGGER "daily_bars_no_delete" BEFORE DELETE ON "daily_bars"
BEGIN SELECT RAISE(ABORT, 'daily_bars holds prices as published and cannot be deleted'); END;
-- INSERT OR REPLACE would otherwise delete the old row without firing the trigger above.
CREATE TRIGGER "daily_bars_no_replace" BEFORE INSERT ON "daily_bars"
WHEN EXISTS (SELECT 1 FROM "daily_bars" WHERE "symbol" = NEW."symbol" AND "date" = NEW."date")
BEGIN SELECT RAISE(ABORT, 'daily_bars already holds this day'); END;
CREATE TRIGGER "index_bars_no_update" BEFORE UPDATE ON "index_bars"
BEGIN SELECT RAISE(ABORT, 'index_bars holds values as published and cannot be changed'); END;
CREATE TRIGGER "index_bars_no_delete" BEFORE DELETE ON "index_bars"
BEGIN SELECT RAISE(ABORT, 'index_bars holds values as published and cannot be deleted'); END;
CREATE TRIGGER "index_bars_no_replace" BEFORE INSERT ON "index_bars"
WHEN EXISTS (SELECT 1 FROM "index_bars" WHERE "index_id" = NEW."index_id" AND "date" = NEW."date")
BEGIN SELECT RAISE(ABORT, 'index_bars already holds this day'); END;

-- Daily bars restated on today's share count.
-- The next applied event after a bar carries the product of itself and everything later, so one lookup is enough.
-- unadjusted is 1 when a demerger or an unexplained jump lies between the bar and today.
-- A stock whose corporate actions were never fetched is left out, because its raw prices would pass for adjusted ones.
CREATE VIEW "adjusted_bars" AS
SELECT
  "symbol", "date",
  "open" * "adjustment_factor" AS "open",
  "high" * "adjustment_factor" AS "high",
  "low" * "adjustment_factor" AS "low",
  "close" * "adjustment_factor" AS "close",
  "volume" / "adjustment_factor" AS "volume",
  "turnover",
  "adjustment_factor",
  "unadjusted"
FROM (
  SELECT
    b.*,
    COALESCE(
      (SELECT a."cumulative_factor" FROM "price_adjustments" a
       WHERE a."symbol" = b."symbol" AND a."status" = 'applied' AND a."ex_date" > b."date"
       ORDER BY a."ex_date" LIMIT 1),
      1.0
    ) AS "adjustment_factor",
    EXISTS (
      SELECT 1 FROM "price_adjustments" a
      WHERE a."symbol" = b."symbol" AND a."status" = 'unadjusted' AND a."ex_date" > b."date"
    ) AS "unadjusted"
  FROM "daily_bars" b
  JOIN "sync_state" s ON s."kind" = 'stock' AND s."name" = b."symbol" AND s."actions_from" IS NOT NULL
);

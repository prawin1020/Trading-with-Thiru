-- Past memberships keep a backtest from picking only the stocks that survived. A row can be ended, and nothing else.
CREATE TRIGGER "constituent_membership_only_ends" BEFORE UPDATE ON "constituent_membership"
WHEN NEW."index_id" <> OLD."index_id" OR NEW."symbol" <> OLD."symbol" OR NEW."valid_from" <> OLD."valid_from"
  OR CASE
    WHEN OLD."valid_to" IS NULL THEN NEW."valid_to" < OLD."valid_from"
    -- A stock that joined and left on the same day was never a member, so a corrected list may bring it back.
    WHEN OLD."valid_to" = OLD."valid_from" THEN NEW."valid_to" IS NOT NULL
    ELSE 1
  END
BEGIN SELECT RAISE(ABORT, 'constituent_membership keeps its history: a membership can only be ended'); END;
CREATE TRIGGER "constituent_membership_no_delete" BEFORE DELETE ON "constituent_membership"
BEGIN SELECT RAISE(ABORT, 'constituent_membership keeps its history and cannot be deleted'); END;
CREATE TRIGGER "constituent_membership_no_replace" BEFORE INSERT ON "constituent_membership"
WHEN EXISTS (SELECT 1 FROM "constituent_membership" WHERE "index_id" = NEW."index_id" AND "symbol" = NEW."symbol" AND "valid_from" = NEW."valid_from")
BEGIN SELECT RAISE(ABORT, 'constituent_membership already holds this membership'); END;

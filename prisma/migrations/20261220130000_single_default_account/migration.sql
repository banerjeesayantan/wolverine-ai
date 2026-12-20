-- Keep the single-default-account invariant under concurrent account creation and switching.
-- If older data already contains duplicate defaults, preserve the oldest default for each user.
WITH ranked_defaults AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY "userId"
      ORDER BY "createdAt" ASC, id ASC
    ) AS position
  FROM "accounts"
  WHERE "isDefault" = true
)
UPDATE "accounts"
SET "isDefault" = false
WHERE id IN (
  SELECT id
  FROM ranked_defaults
  WHERE position > 1
);

CREATE UNIQUE INDEX "accounts_one_default_per_user"
ON "accounts" ("userId")
WHERE "isDefault" = true;

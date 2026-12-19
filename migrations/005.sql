ALTER TABLE stock_history ADD COLUMN expected int, ADD COLUMN counted int, ADD COLUMN bin text;
ALTER TABLE stock_history ADD CONSTRAINT valid_counts CHECK (
 (expected IS NULL AND counted IS NULL) OR (expected>0 AND counted>=0 AND expected IS NOT NULL AND counted IS NOT NULL)
);
CREATE INDEX count_by_stock ON stock_history(unit,id DESC) WHERE counted IS NOT NULL;
INSERT INTO migrations VALUES(5);

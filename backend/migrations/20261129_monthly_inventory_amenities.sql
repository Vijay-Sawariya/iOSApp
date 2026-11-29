-- Apply once before enabling monthly book amenity capture.
ALTER TABLE monthly_inventory_entries ADD COLUMN required_amenities TEXT NULL;

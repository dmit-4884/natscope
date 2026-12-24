-- The live view reads a stream one way, so there is no mode to choose.
ALTER TABLE settings DROP COLUMN subscription_mode;

-- No relation to accounts. Only schema-validated, bounded error events.
CREATE TABLE IF NOT EXISTS client_diagnostics (
  id TEXT PRIMARY KEY,
  received INTEGER NOT NULL DEFAULT (unixepoch()),
  event TEXT NOT NULL CHECK (length(event) <= 1024)
);
CREATE INDEX IF NOT EXISTS client_diagnostics_received ON client_diagnostics(received);
CREATE TRIGGER IF NOT EXISTS prune_client_diagnostics AFTER INSERT ON client_diagnostics
BEGIN
  DELETE FROM client_diagnostics WHERE received < unixepoch() - 604800;
END;

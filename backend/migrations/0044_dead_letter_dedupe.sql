-- One dead letter per event: a retried event that fails again must update the
-- existing row, not pile up duplicates (the replay endpoint deletes by id).
DELETE FROM notify.dead_letters a
USING notify.dead_letters b
WHERE a.event_id = b.event_id AND a.ctid < b.ctid;

CREATE UNIQUE INDEX dead_letters_event_idx ON notify.dead_letters (event_id);

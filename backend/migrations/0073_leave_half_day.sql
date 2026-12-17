-- Half-day leave (enterprise HR depth): a single-day request may be a
-- half day (0.5 working day). The range must be one calendar day.

ALTER TABLE leave.leave_requests
    ADD COLUMN IF NOT EXISTS half_day boolean NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_half_day_single_day'
    ) THEN
        ALTER TABLE leave.leave_requests
            ADD CONSTRAINT leave_requests_half_day_single_day
            CHECK (NOT half_day OR start_date = end_date);
    END IF;
END $$;

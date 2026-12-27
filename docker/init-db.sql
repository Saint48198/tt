-- Only runs when the PostgreSQL volume is first initialized.
\getenv app_password APP_DB_PASSWORD
CREATE ROLE trip_tracker LOGIN PASSWORD :'app_password';
ALTER DATABASE trip_tracker OWNER TO trip_tracker;

-- Portal8 monitored raw values and immutable discovery. Failover has no enable default.
CREATE TABLE p8_launches (portal TEXT NOT NULL,token TEXT PRIMARY KEY,record TEXT NOT NULL,block INTEGER NOT NULL) STRICT;
CREATE TABLE p8_cursors (key TEXT PRIMARY KEY,block INTEGER NOT NULL,hash TEXT NOT NULL) STRICT;
CREATE TABLE p8_values (
 token TEXT NOT NULL,field TEXT NOT NULL,raw TEXT NOT NULL,block INTEGER NOT NULL,
 observed_at INTEGER NOT NULL,last_decrease_at INTEGER NOT NULL,
 PRIMARY KEY(token,field)
) STRICT;

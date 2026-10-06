-- GK14 keyless monitors: cursors, observed activity and durable threshold clocks.
CREATE TABLE p9_monitor_cursors (stream TEXT PRIMARY KEY,block INTEGER NOT NULL,hash TEXT NOT NULL) STRICT;
CREATE TABLE p9_monitor_state (key TEXT PRIMARY KEY,value TEXT NOT NULL,at INTEGER NOT NULL) STRICT;
CREATE TABLE p9_monitor_conditions (key TEXT PRIMARY KEY,since INTEGER NOT NULL) STRICT;
CREATE TABLE p9_monitor_activity (
 token TEXT NOT NULL,actor TEXT NOT NULL,kind TEXT NOT NULL,at INTEGER NOT NULL,
 PRIMARY KEY(token,actor,kind)
) STRICT;

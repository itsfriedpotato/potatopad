-- GK-5 observations are independent from immutable launch registry data.
CREATE TABLE keeper_observations (
 module TEXT NOT NULL,
 portal TEXT NOT NULL,
 token TEXT NOT NULL,
 block INTEGER NOT NULL,
 at INTEGER NOT NULL,
 metrics TEXT NOT NULL,
 PRIMARY KEY(module, token)
) STRICT;
CREATE INDEX keeper_observations_portal ON keeper_observations(module,portal);
CREATE TABLE keeper_runtime (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL,
 at INTEGER NOT NULL
) STRICT;

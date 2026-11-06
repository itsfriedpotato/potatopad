/** Audit F-4 fake: open (and so migrate) the store at argv[2], then exit 0; a StoreError exits 1. */
import { Store } from "../../src/core/store/index.ts";
Store.open(process.argv[2]!).close();

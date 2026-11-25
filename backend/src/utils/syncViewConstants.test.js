import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { syncViewConstants } from "./syncViewConstants.js";
import {
  SESSION_RESUME_WINDOW_HOURS,
  BOOKING_ELIGIBILITY_DAYS,
  AWAY_GAP_MINUTES,
  RESUME_BREAK_SECONDS,
} from "../config/constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_VIEWS_PATH = path.join(__dirname, "../../scripts/schema/create_views.sql");

describe("syncViewConstants", () => {
  let dir;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "views-"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("writes every constant over its literal, all occurrences", async () => {
    const file = path.join(dir, "views.sql");
    await fs.writeFile(file, "INTERVAL 1 HOUR INTERVAL 2 HOUR INTERVAL 1 DAY INTERVAL 1 MINUTE INTERVAL 1 SECOND");

    await syncViewConstants(file);

    expect(await fs.readFile(file, "utf-8")).toBe(
      `INTERVAL ${SESSION_RESUME_WINDOW_HOURS} HOUR INTERVAL ${SESSION_RESUME_WINDOW_HOURS} HOUR ` +
      `INTERVAL ${BOOKING_ELIGIBILITY_DAYS} DAY INTERVAL ${AWAY_GAP_MINUTES} MINUTE ` +
      `INTERVAL ${RESUME_BREAK_SECONDS} SECOND`
    );
  });

  // The committed SQL is what gets pasted into production by hand (no shell
  // there to run `npm run db:views`), so it must already carry the current
  // values. Also catches a new `INTERVAL n MINUTE/SECOND` added to the file
  // for some unrelated purpose: the sync would silently overwrite it.
  it("is a no-op on the committed create_views.sql", async () => {
    const committed = await fs.readFile(REAL_VIEWS_PATH, "utf-8");
    const file = path.join(dir, "views.sql");
    await fs.writeFile(file, committed);

    await syncViewConstants(file);

    expect(await fs.readFile(file, "utf-8")).toBe(committed);
    expect(committed.match(/INTERVAL \d+ MINUTE/g)).toHaveLength(2);
    expect(committed.match(/INTERVAL \d+ SECOND/g)).toHaveLength(1);
  });
});

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("../db/connection.js", () => ({ default: {} }));
vi.mock("../utils/logger.js", () => ({ logToFile: vi.fn() }));

// UPLOAD_DIR is read from DATA_PATH when the controller module loads. It is
// a subfolder of this test's own temp folder, so a file that escapes it (see
// the path test below) still lands in a folder this test owns and removes.
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), "recordings-test-"));
const dataDir = path.join(testRoot, "uploads");
process.env.DATA_PATH = dataDir;
const { saveAudioTimingSidecar, uploadRecording } = await import("./recordingController.js");
const pool = (await import("../db/connection.js")).default;
const { logToFile } = await import("../utils/logger.js");

afterAll(() => fs.rmSync(testRoot, { recursive: true, force: true }));

describe("saveAudioTimingSidecar", () => {
  beforeAll(() => logToFile.mockClear());

  it("stores the segment timing next to the recording", async () => {
    const timing = { format: "audio-timing-v1", sampleRate: 48000, segments: [{ startSample: 0, endSample: 4800 }] };
    const name = await saveAudioTimingSidecar(JSON.stringify(timing), "S1_O1_Cmonologue_R1_D2026", 1);

    expect(name).toBe("S1_O1_Cmonologue_R1_D2026.segments.json");
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"))).toEqual(timing);
  });

  it("does nothing when the upload carries no timing", async () => {
    expect(await saveAudioTimingSidecar(undefined, "S1_none", 1)).toBeNull();
    expect(fs.existsSync(path.join(dataDir, "S1_none.segments.json"))).toBe(false);
  });

  it("skips and logs malformed payloads instead of failing the upload", async () => {
    for (const raw of ["{not json", JSON.stringify({ segments: "nope" }), "x".repeat(1024 * 1024 + 1)]) {
      expect(await saveAudioTimingSidecar(raw, "S1_bad", 1)).toBeNull();
    }
    expect(fs.existsSync(path.join(dataDir, "S1_bad.segments.json"))).toBe(false);
    expect(logToFile).toHaveBeenCalledTimes(3);
    expect(logToFile).toHaveBeenCalledWith("WARN", "Audio timing not saved", expect.objectContaining({ sessionId: 1 }));
  });
});

describe("uploadRecording filename", () => {
  // The DB part is stubbed; what's checked is where the files land on disk.
  let insertParams;
  beforeAll(() => {
    pool.getConnection = async () => ({
      beginTransaction: async () => {},
      query: async (sql, params) => { insertParams = params; },
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
  });

  const upload = async (fields) => {
    const req = {
      body: { sessionId: "5", token: "tok", taskCategory: "voice", ...fields },
      files: { audio: [{ buffer: Buffer.from("fLaC-test-audio") }] },
    };
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await uploadRecording(req, res);
    expect(res.status).not.toHaveBeenCalled();
    return res.json.mock.calls[0][0].filename;
  };

  it("names the file from the task order and repeat index the app sends", async () => {
    const filename = await upload({ taskOrder: "3", repeatIndex: "2" });

    expect(filename).toMatch(/^S5_O3_Cvoice_R2_D\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}Z\.flac$/);
    expect(fs.existsSync(path.join(dataDir, filename))).toBe(true);
    expect(insertParams[4]).toBe("2");
  });

  it("keeps the file inside the upload folder when taskOrder/repeatIndex carry a path", async () => {
    // Unchecked, these would put the file one folder up: <testRoot>/x_D....flac
    const filename = await upload({ taskOrder: "/../../escaped", repeatIndex: "/../x" });

    expect(filename).toMatch(/^S5_O_Cvoice_R1_D\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}Z\.flac$/);
    expect(fs.existsSync(path.join(dataDir, filename))).toBe(true);
    expect(fs.readdirSync(testRoot)).toEqual(["uploads"]);
    expect(insertParams[4]).toBe("1");
  });

  it("defaults the repeat index to 1 when it is missing, as before", async () => {
    const filename = await upload({ taskOrder: "1" });

    expect(filename).toMatch(/^S5_O1_Cvoice_R1_D/);
    expect(insertParams[4]).toBe("1");
  });
});

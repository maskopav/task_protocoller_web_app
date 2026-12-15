// The custom speech task over MCP: catalogue help, defaults on save, the
// preview's per-language view, the diff of texts and the validation error.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("../db/queryHelper.js", () => ({ executeQuery: vi.fn(), executeTransaction: vi.fn() }));
vi.mock("../utils/logger.js", () => ({ logToFile: vi.fn(), logFrontendToFile: vi.fn() }));

const { executeQuery, executeTransaction } = await import("../db/queryHelper.js");
const { buildMcpServer } = await import("./server.js");
const { diffProtocol } = await import("./protocolPreview.js");
const {
  CUSTOM_SPEECH_HELP, normalizeCustomSpeechParams, resolveCustomSpeech, customSpeechTextChanges,
} = await import("./customSpeech.js");

const CS_ID = 42;
const master = { id: 1, role: "master", tokenId: 9 };

// Reference tables and a master's create path; anything else answers [].
const mockDb = () => executeQuery.mockImplementation(async (sql, params = []) => {
  if (sql.includes("FROM tasks t JOIN task_types")) {
    return [{ id: 1, category: "phonation", type: "voice" }, { id: CS_ID, category: "customSpeech", type: "voice" }];
  }
  if (sql.includes("FROM languages ORDER BY")) return [{ id: 1, code: "en", name: "English" }];
  if (sql.includes("FROM tasks WHERE category = ?")) return [{ id: CS_ID }];
  if (sql.includes("SELECT id, category FROM tasks WHERE id IN")) {
    return params[0].map((id) => ({ id, category: Number(id) === CS_ID ? "customSpeech" : "phonation" }));
  }
  if (sql.includes("SELECT id, code FROM languages WHERE id IN")) {
    return [{ id: 1, code: "en" }, { id: 2, code: "cs" }, { id: 3, code: "de" }].filter((l) => params[0].includes(l.id));
  }
  if (sql.includes("SELECT is_active FROM projects")) return [{ is_active: 1 }];
  return [];
});

async function connect() {
  const server = buildMcpServer(master);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const callTool = async (client, name, args) => {
  const r = await client.callTool({ name, arguments: args });
  return { isError: !!r.isError, body: JSON.parse(r.content[0].text) };
};

const texts = {
  en: { title: "Count to ten", instructions: ["<strong>Count</strong> aloud.", "Take {length} seconds."] },
  cs: { title: "Počítejte do deseti" },
};
const saveArgs = (t) => ({ study_id: 5, name: "P", language_ids: [1, 2, 3], tasks: [{ task_id: CS_ID, params: { texts: t } }] });

beforeEach(() => { mockDb(); });

describe("customSpeech helpers", () => {
  it("fills the tasksBase defaults, keeps what was sent", () => {
    expect(normalizeCustomSpeechParams({ duration: 10, texts })).toEqual({
      texts, duration: 10, repeat: 1, recordVideo: false, canRepeat: true, canSkip: false, showIndicator: false,
    });
    expect(normalizeCustomSpeechParams(undefined).texts).toEqual({});
  });

  it("resolves title and cards per language, each falling back on its own", () => {
    const r = resolveCustomSpeech(texts, ["en", "cs", "de"], "en");
    expect(r.en).toEqual({ title: "Count to ten", titleFrom: "en", cards: ["**Count** aloud.", "Take {length} seconds."], cardsFrom: "en" });
    expect(r.cs).toMatchObject({ title: "Počítejte do deseti", titleFrom: "cs", cardsFrom: "en" });
    expect(r.de).toMatchObject({ titleFrom: "en", cardsFrom: "en" });
    // default language without text: the other languages in code order
    expect(resolveCustomSpeech({ de: { title: "D" }, cs: { title: "C" } }, ["en"], "en").en.titleFrom).toBe("cs");
    // titles are plain text: markup is text, only whitespace is empty
    expect(resolveCustomSpeech({ en: { title: "<strong></strong>" } }, ["en"]).en.title).toBe("<strong></strong>");
    // markup-only card and blank title count as empty
    expect(resolveCustomSpeech({ en: { title: "  ", instructions: ["<strong> </strong>"] } }, ["en"]).en)
      .toEqual({ title: null, titleFrom: null, cards: [], cardsFrom: null });
  });

  it("names the changed language and field", () => {
    const after = { ...texts, en: { ...texts.en, instructions: ["<strong>Count</strong> aloud.", "Take your time."] } };
    expect(customSpeechTextChanges(texts, after)).toEqual([{ language: "en", field: "instructions[1]" }]);
    expect(customSpeechTextChanges(texts, { en: texts.en })).toEqual([{ language: "cs", field: "title" }]);
  });
});

describe("diffProtocol", () => {
  it("reports a changed card of a customSpeech task by position, language and field", () => {
    const current = { protocol: { name: "P" }, tasks: [{ task_id: 1, params: {} }, { task_id: CS_ID, params: { texts } }] };
    const body = { name: "P", tasks: [{ task_id: 1, params: {} }, { task_id: CS_ID, params: { texts: { ...texts, en: { ...texts.en, instructions: ["Other"] } } } }] };
    const d = diffProtocol(current, body);
    expect(d.tasks.changedPositions).toEqual([2]);
    expect(d.tasks.textChanges).toEqual([
      { position: 2, language: "en", field: "instructions[0]" },
      { position: 2, language: "en", field: "instructions[1]" },
    ]);
    expect(diffProtocol(current, { name: "P", tasks: current.tasks }).tasks.textChanges).toBeUndefined();
  });
});

describe("MCP tools", () => {
  it("document the texts shape in save_protocol and the catalogue", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const save = tools.find((t) => t.name === "save_protocol");
    expect(save.description).toMatch(/customSpeech/);
    expect(save.description).toMatch(/<strong>, <em> and <br>/);
    expect(JSON.stringify(save.inputSchema)).toMatch(/texts per language/);

    const cat = await callTool(client, "list_task_catalog", {});
    const cs = cat.body.tasks.find((t) => t.category === "customSpeech");
    expect(cs.about).toBe(CUSTOM_SPEECH_HELP);
    for (const s of ["texts", "instructions", "plain text", "<strong>", "{length}", "Please perform the same task again.", "fall back", "20 cards"]) {
      expect(cs.about).toContain(s);
    }
    expect(cs.defaults).toMatchObject({ texts: {}, duration: 30, canRepeat: true });
    expect(cat.body.tasks.find((t) => t.category === "phonation").about).toBeUndefined();
  });

  it("preview shows each language's title and cards and where they fall back from", async () => {
    const client = await connect();
    const r = await callTool(client, "save_protocol", saveArgs(texts));
    expect(r.isError).toBe(false);
    expect(r.body.preview).toBe(true);
    const [task] = r.body.customSpeech.tasks;
    expect(task.position).toBe(1);
    expect(task.languages.en.cards).toEqual(["**Count** aloud.", "Take {length} seconds."]);
    expect(task.languages.cs).toMatchObject({ title: "Počítejte do deseti", titleFrom: "cs", cardsFrom: "en" });
    expect(task.languages.de).toMatchObject({ title: "Count to ten", titleFrom: "en", cardsFrom: "en" });
    expect(r.body.customSpeech.note).toMatch(/fallback/);
  });

  it("a protocol without customSpeech has no customSpeech preview", async () => {
    const client = await connect();
    const r = await callTool(client, "save_protocol", { study_id: 5, name: "P", language_ids: [1], tasks: [{ task_id: 1, params: {} }] });
    expect(r.isError).toBe(false);
    expect(r.body.customSpeech).toBeUndefined();
  });

  it("invalid texts are refused with the save's error, task index and reason", async () => {
    const client = await connect();
    const r = await callTool(client, "save_protocol", saveArgs({ en: { title: "T", instructions: "not a list" } }));
    expect(r).toEqual({
      isError: true,
      body: { error: "custom_speech_texts_invalid", status: 400, index: 0, detail: expect.stringMatching(/texts\.en\.instructions/) },
    });
    const long = await callTool(client, "save_protocol", saveArgs({ en: { instructions: ["x".repeat(5001)] } }));
    expect(long.body).toMatchObject({ error: "custom_speech_texts_invalid", detail: expect.stringMatching(/5000/) });
  });

  it("confirm stores the defaults together with the sanitized cards", async () => {
    const inserts = [];
    executeTransaction.mockImplementation(async (cb) => cb({
      query: async (sql, params = []) => {
        if (sql.includes("next_group_id")) return [[{ next_group_id: 1 }]];
        if (sql.includes("INSERT INTO protocol_tasks")) inserts.push(JSON.parse(params[3]));
        return [sql.includes("INSERT") ? { insertId: 7 } : []];
      },
    }));
    const client = await connect();
    const r = await callTool(client, "save_protocol", {
      ...saveArgs({ en: { title: "T", instructions: ['<b onclick="x()">Go</b><script>bad()</script>'] } }),
      language_ids: [1], confirm: true,
    });
    expect(r.isError).toBe(false);
    expect(inserts[0]).toEqual({
      texts: { en: { title: "T", instructions: ["<strong>Go</strong>"] } },
      duration: 30, repeat: 1, recordVideo: false, canRepeat: true, canSkip: false, showIndicator: false,
    });
  });
});

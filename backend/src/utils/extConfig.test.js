import { describe, it, expect } from 'vitest';
import { buildExtConfig, clientResolvesRelativeAssets, loadLocales, htmlToParagraphs, resolveText } from './extConfig.js';
import { CASES, SAMPLE_TOKEN, generateAll } from '../../scripts/gen-ext-configs.js';

const locales = loadLocales();
const all = generateAll(locales);

// Every key the config references must resolve in every served language.
const referencedKeys = (config) => {
  const keys = new Set();
  for (const protocol of config.protocols) {
    for (const f of protocol.patientFields) { keys.add(f.labelKey); keys.add(f.helpKey); (f.options || []).forEach((o) => keys.add(o.labelKey)); }
    for (const t of protocol.tasks) {
      keys.add(t.titleKey);
      (t.instructionKeys || []).forEach((k) => keys.add(k));
      for (const q of t.questions || []) { keys.add(q.questionTextKey); (q.questionOptions || []).forEach((k) => keys.add(k)); }
    }
  }
  return [...keys];
};

describe('buildExtConfig — spec invariants over every fixture', () => {
  for (const [name, { config }] of Object.entries(all)) {
    describe(name, () => {
      it('has the ext envelope with real booleans', () => {
        expect(config.schemaVersion).toBe(1);
        expect(config.configVersion).toMatch(/^\d{4}-\d{2}-\d{2}\.\d{6}$/);
        expect(config.siteName).toBe('Sample Site');
        for (const p of config.protocols) expect(Number.isInteger(p.version) && p.version >= 1).toBe(true);
        expect(typeof config.enableEditor).toBe('boolean');
        expect(typeof config.useCalibration).toBe('boolean');
        if ('defaultMicGain' in config) expect(Number.isInteger(config.defaultMicGain) && config.defaultMicGain >= 0 && config.defaultMicGain <= 100).toBe(true);
        expect(['CIRCLE', 'WAVEFORM']).toContain(config.indicatorType);
        expect(config.languages).toContain(config.defaultLanguage);
        for (const t of config.protocols.flatMap((p) => p.tasks)) {
          expect(typeof t.canRepeat).toBe('boolean');
          expect(typeof t.canSkip).toBe('boolean');
          expect(Number.isInteger(t.nrepetition) && t.nrepetition >= 1).toBe(true);
          if (t.type === 'VOCAL') expect(typeof t.showIndicator).toBe('boolean');
          // recordVideo: a real boolean on every VOCAL task, never on other types
          if (t.type === 'VOCAL') expect(typeof t.recordVideo).toBe('boolean');
          else expect(t).not.toHaveProperty('recordVideo');
        }
      });

      it('never emits CALIBRATION/INFO/VIDEO and every recordingsFileName contains ${taskIndex}', () => {
        for (const protocol of config.protocols) {
          expect(protocol.recordingsFileName).toContain('${taskIndex}');
          for (const t of protocol.tasks) expect(['VOCAL', 'QUESTIONNAIRE']).toContain(t.type);
        }
      });

      it('resolves every referenced key in every served language', () => {
        expect(Object.keys(config.strings).sort()).toEqual([...config.languages].sort());
        for (const lang of config.languages) {
          for (const key of referencedKeys(config)) expect(config.strings[lang], `${lang}:${key}`).toHaveProperty(key);
        }
      });

      it('leaks no internal ids, native fields or the site token', () => {
        const json = JSON.stringify(config);
        for (const forbidden of ['"id"', '"task_id"', '"language_id"', '"config_json"', '"access_token"', '"site"', '"global_contents"', '"randomization"', SAMPLE_TOKEN]) {
          expect(json).not.toContain(forbidden);
        }
      });
    });
  }
});

describe('buildExtConfig — case specifics', () => {
  it('single_en: subtypes, lengths, audio URL and settings', () => {
    const { config } = all.single_en;
    expect(config.languages).toEqual(['en']);
    expect(config).toMatchObject({ defaultMicName: 'USB audio CODEC', defaultMicGain: 63, enableEditor: true, useCalibration: true });
    const [protocol] = config.protocols;
    expect(protocol.protocolInstructionsPdfUrl).toMatch(/^https:\/\//);
    expect(protocol.tasks.map((t) => t.subtype)).toEqual(['PHONATION', 'PATAKA', 'READING', 'MONOLOGUE', 'RETELLING']);
    expect(protocol.tasks[0]).toMatchObject({ length: 10, showIndicator: true, audioExamplePath: 'https://example.org/test/dist/audio/illustrations/phonation_a.wav' });
    expect(protocol.tasks[1]).toMatchObject({ length: 7, audioExamplePath: 'https://example.org/test/dist/audio/illustrations/syllableRepeating_pataka.wav' });
    expect(protocol.tasks[2].audioExamplePath).toBeUndefined(); // reading has no example
    expect(protocol.tasks[2].length).toBe(150); // minDuration 0 -> maxDuration
    // every VOCAL task has the two instruction cards; READING gets the passage as a third (last) paragraph
    for (const t of protocol.tasks) {
      const base = t.titleKey.replace(/_title$/, '');
      expect(t.instructionKeys).toEqual(t.subtype === 'READING' ? [`${base}_instr1`, `${base}_instr2`, `${base}_instr3`] : [`${base}_instr1`, `${base}_instr2`]);
    }
    expect(config.strings.en[protocol.tasks[2].titleKey]).toBe('Reading - The North Wind and the Sun');
    // a card keeps its bold/italic paragraphs inside one string
    expect(config.strings.en[protocol.tasks[0].instructionKeys[1]]).toMatch(/^<bold>Start now\.<\/bold>\n\n<italic>Press the START button/);
    // only the monologue is filmed
    expect(protocol.tasks.map((t) => t.recordVideo)).toEqual([false, false, false, true, false]);
    expect(protocol.patientFields).toEqual([
      { name: 'patient_code', labelKey: 'p10_f_patient_code_label', helpKey: 'p10_f_patient_code_help', placeholder: 'HC001', regex: '[A-Za-z0-9_-]+', required: true },
    ]);
    expect(config.strings.en.p10_f_patient_code_label).toBe('Participant code');
  });

  it('READING: the topic passage is the last instruction paragraph, after the Start-now card', () => {
    const reading = (cfg) => cfg.protocols[0].tasks.find((t) => t.subtype === 'READING');
    const { config: en } = all.single_en;
    const t = reading(en);
    expect(t.instructionKeys).toHaveLength(3);
    expect(en.strings.en[t.instructionKeys[1]]).toMatch(/^<bold>Start now\./);
    expect(en.strings.en[t.instructionKeys[2]]).toMatch(/^The North Wind and the Sun were/);
    expect(en.strings.en[t.instructionKeys[2]]).toBe(resolveText('{{text}}', { topic: 'northWind' }, 'reading', 'en', locales).trim());
    // every served language carries its own passage
    const { config: multi } = all.variants_en_cs;
    const rt = reading(multi);
    for (const lang of multi.languages) {
      expect(rt.instructionKeys).toHaveLength(3);
      expect(multi.strings[lang][rt.instructionKeys[2]]).toBe(lang === 'en' ? resolveText('{{text}}', { topic: 'rainbow' }, 'reading', 'en', locales).trim() : locales[lang].tasks.reading.params.topic.values.rainbow.label); // cs/de ship labels only
      expect(multi.strings[lang][rt.instructionKeys[2]]).not.toBe('');
    }
  });

  it('READING uses a a language own passage when its tasks.json has one', () => {
    const own = structuredClone(locales);
    own.cs.tasks.reading.params.topic.values.rainbow.text = 'CS PASSAGE';
    const { config } = buildExtConfig({ ...CASES.variants_en_cs(own), locales: own });
    const t = config.protocols[0].tasks[1];
    expect(config.strings.cs[t.instructionKeys[2]]).toBe('CS PASSAGE');
    expect(config.strings.en[t.instructionKeys[2]]).toMatch(/^When the sunlight/);
  });

  it('READING always has 3 keys; passage = own text, else own label, else "" (Start-now stays second-to-last)', () => {
    const build = (topic, lang) => {
      const args = CASES.single_en(locales);
      const tk = args.projects[0].protocols[0].tasks.find((t) => t.task_id === 4);
      tk.params.topic = topic;
      args.projects[0].protocols[0].protocol.language_code = lang;
      args.site.config_json = { defaultLanguage: lang, languages: [lang] };
      const { config } = buildExtConfig({ ...args, locales });
      const t = config.protocols[0].tasks.find((x) => x.subtype === 'READING');
      return { t, strings: config.strings[lang] };
    };
    const label = (l, k) => locales[l].tasks.reading.params.topic.values[k].label;
    let r = build('northWind', 'en');
    expect(r.t.instructionKeys).toHaveLength(3);
    expect(r.strings[r.t.instructionKeys[2]]).toBe(locales.en.tasks.reading.params.topic.values.northWind.text.trim());
    r = build('seedling', 'cs');
    expect(r.t.instructionKeys).toHaveLength(3);
    expect(r.strings[r.t.instructionKeys[2]]).toBe(label('cs', 'seedling'));
    r = build('northWind', 'de');
    expect(r.strings[r.t.instructionKeys[2]]).toBe(label('de', 'northWind'));
    expect(r.strings[r.t.instructionKeys[2]]).not.toMatch(/North Wind and the Sun were/);
    for (const topic of ['noSuchTopic', undefined]) {
      r = build(topic, 'en');
      expect(r.t.instructionKeys).toHaveLength(3);
      expect(r.strings[r.t.instructionKeys[2]]).toBe('');
      expect(r.strings[r.t.instructionKeys[1]]).toMatch(/^<bold>Start now\./);
    }
  });

  it('non-READING tasks keep exactly their two instruction cards', () => {
    const { config } = all.single_en;
    for (const t of config.protocols[0].tasks.filter((x) => x.subtype !== 'READING')) expect(t.instructionKeys).toHaveLength(2);
  });

  it('multi_project: flat protocols, each naming its parent project', () => {
    const { config } = all.multi_project;
    expect(config).not.toHaveProperty('projects');
    expect(config.protocols.map((p) => [p.project, p.name])).toEqual([
      ['Project A', 'Speech battery'],
      ['Project A', 'Short screening'],
      ['Project B', 'Speech battery'],
      ['Project B', 'Picture description'],
    ]);
    expect(config.protocols[1].tasks[1].subtype).toBe('SYLLABLES');
    expect(config.protocols[1].protocolInstructionsPdfUrl).toBeUndefined();
    // picture description has its own subtype; the monologue topic resolves into card 1
    const [picture, monologue] = config.protocols[3].tasks;
    expect(picture).toMatchObject({ subtype: 'PICTURE_DESCRIPTION', length: 90 });
    expect(picture.instructionKeys).toHaveLength(2);
    expect(config.strings.en[picture.titleKey]).toBe('Picture description - A');
    expect(config.strings.en[monologue.instructionKeys[0]]).toMatch(/at least 90 seconds\. Tell me about your hobbies/);
  });

  it('variants_en_cs: merges variants into one protocol with per-language strings', () => {
    const { config } = all.variants_en_cs;
    expect(config.languages).toEqual(['cs', 'en']);
    expect(config.defaultLanguage).toBe('cs');
    expect(config.useCalibration).toBe(false);
    expect(config.protocols).toHaveLength(1);
    const [protocol] = config.protocols;
    const q = protocol.tasks[2];
    expect(q.type).toBe('QUESTIONNAIRE');
    expect(config.strings.cs[q.titleKey]).toBe('Dotazník spokojenosti');
    expect(config.strings.en[q.titleKey]).toBe('Satisfaction questionnaire');
    expect(q.questions[0]).toMatchObject({ questionType: 'SINGLE_CHOICE', questionOptions: ['p40_t3_q1_o1', 'p40_t3_q1_o2'] });
    expect(config.strings.cs.p40_t3_q1_o1).toBe('Dobře');
    expect(config.strings.en.p40_t3_q1_o1).toBe('Good');
    expect(q.questions[1]).toMatchObject({ questionType: 'OPEN', questionRegex: '.*' });
    // phonation title resolved per language with the phoneme placeholder
    expect(config.strings.en[protocol.tasks[0].titleKey]).toContain('/eee/');
    expect(config.strings.cs[protocol.tasks[0].titleKey]).toBe('Prodloužená fonace - /eee/');
    expect(config.strings.cs[protocol.tasks[0].instructionKeys[1]]).toMatch(/^<bold>Začněte teď\.<\/bold>\n\n<italic>Stiskněte tlačítko START/);
  });

  it('skipped_vision: serves the protocol without the unsupported task', () => {
    const { config, skipped } = all.skipped_vision;
    expect(skipped.map((s) => s.category)).toEqual(['d15colour']);
    expect(config.protocols[0].tasks).toHaveLength(1);
  });

  it('questionnaires: maps every web question type', () => {
    const { config } = all.questionnaires;
    const [protocol] = config.protocols;
    expect(protocol.tasks.map((t) => t.type)).toEqual(['QUESTIONNAIRE', 'QUESTIONNAIRE', 'QUESTIONNAIRE']);
    expect(config.strings.en[protocol.tasks[0].titleKey]).toBe('RBD-SQ');
    expect(protocol.tasks[0].questions).toHaveLength(13);
    const custom = protocol.tasks[2];
    expect(custom).toMatchObject({ canRepeat: false, canSkip: true, length: 300, nrepetition: 1 });
    expect(custom.questions.map((q) => q.questionType)).toEqual(['OPEN', 'OPEN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'SINGLE_CHOICE', 'SINGLE_CHOICE', 'OPEN', 'SINGLE_CHOICE']);
    expect(custom.questions[0].questionRegex).toBe('.+');
    expect(custom.questions[1].questionRegex).toBe('.*');
    expect(custom.questions[5].questionOptions).toEqual(['rating_1', 'rating_2', 'rating_3', 'rating_4', 'rating_5']);
    expect(config.strings.en.rating_5).toBe('Very good');
    expect(custom.questions[0].questionOptions).toBeUndefined();
  });

  it('questionnaires: emits showIf only for conditional questions, as earlier keys', () => {
    const custom = all.questionnaires.config.protocols[0].tasks[2];
    expect(custom.questions[6]).toMatchObject({ questionKey: 'p60_t3_q7', showIf: { questionKey: 'p60_t3_q3', optionKeys: ['p60_t3_q3_o2', 'p60_t3_q3_o3'] } });
    expect(custom.questions[7].showIf).toEqual({ questionKey: 'p60_t3_q4', optionKeys: ['p60_t3_q4_o1'] });
    for (const q of custom.questions.slice(0, 6)) expect(q).not.toHaveProperty('showIf');
    // every showIf references an earlier choice question and its own option keys
    for (const { config } of Object.values(all)) {
      for (const t of config.protocols.flatMap((p) => p.tasks)) {
        (t.questions || []).forEach((q, i) => {
          if (!q.showIf) return;
          const src = t.questions.findIndex((s) => s.questionKey === q.showIf.questionKey);
          expect(src).toBeGreaterThanOrEqual(0);
          expect(src).toBeLessThan(i);
          expect(['SINGLE_CHOICE', 'MULTIPLE_CHOICE']).toContain(t.questions[src].questionType);
          expect(q.showIf.optionKeys.every((k) => t.questions[src].questionOptions.includes(k))).toBe(true);
        });
      }
    }
  });

  it('identifiers_full: catalogue overrides, custom fields, legacy ids', () => {
    const { config } = all.identifiers_full;
    const [protocol] = config.protocols;
    const names = protocol.patientFields.map((f) => f.name);
    // external_id -> patient_code duplicate of the catalogue entry is kept as-is (editor prevents this); first_name is dropped
    expect(names).toEqual(['current_date', 'sex', 'education', 'patient_code', 'surname', 'year_of_birth', 'visit_number', 'medication_state', 'patient_code']);
    expect(protocol.patientFields[2].required).toBe(true);
    expect(protocol.patientFields[3].placeholder).toBe('PD001');
    expect(protocol.patientFields[6]).toMatchObject({ regex: 'V\\d+', required: true, placeholder: 'V0' });
    expect(config.strings.en.p70_f_visit_number_label).toBe('Visit number');
    expect(config.strings.en.p70_f_visit_number_help).toMatch(/baseline/);
    expect(config.strings.en.p70_f_sex_label).toBe('Sex');
    expect(protocol.recordingsFileName).toContain('${field.surname}');
    for (const f of protocol.patientFields) expect(f).not.toHaveProperty('useInFilename');
  });

  it('identifier_types: typed custom fields, with a text fallback for older desktop builds', () => {
    const { config } = all.identifier_types;
    const fields = Object.fromEntries(config.protocols[0].patientFields.map((f) => [f.name, f]));
    expect(fields.visit_number).toEqual({
      name: 'visit_number', labelKey: 'p120_f_visit_number_label', helpKey: 'p120_f_visit_number_help', placeholder: 'V0', regex: 'V\\d+', required: true,
    }); // text: no type key
    expect(fields.handedness).toMatchObject({
      type: 'SINGLE_CHOICE', display: 'RADIO', required: true, regex: 'left|right|both',
      options: [{ value: 'left', labelKey: 'p120_f_handedness_o1' }, { value: 'right', labelKey: 'p120_f_handedness_o2' }, { value: 'both', labelKey: 'p120_f_handedness_o3' }],
    });
    for (const lang of ['en', 'cs']) expect(config.strings[lang].p120_f_handedness_o1).toBe('Left-handed');
    expect(fields.diagnosis.display).toBe('DROPDOWN');
    expect(fields.symptoms).toMatchObject({ type: 'MULTIPLE_CHOICE' });
    expect(fields.symptoms).not.toHaveProperty('display');
    expect(fields.weight).toMatchObject({ type: 'NUMBER', min: 30, max: 250, decimals: true, unit: 'kg', placeholder: '30 – 250 kg' });
    expect(fields.updrs).toMatchObject({ type: 'NUMBER', min: 0, max: 132, decimals: false });
    expect(fields.updrs).not.toHaveProperty('unit');
    expect(fields.diagnosis_date).toMatchObject({ type: 'DATE' });

    const matches = (name, v) => new RegExp(`^(?:${fields[name].regex})$`).test(v);
    expect(matches('symptoms', 'tremor;rigidity')).toBe(true);
    expect(matches('symptoms', 'tremor;other')).toBe(false);
    expect(matches('weight', '72.5')).toBe(true);
    expect(matches('updrs', '72.5')).toBe(false);
    expect(matches('updrs', '-1')).toBe(false);
    expect(matches('diagnosis_date', '2020-01-31')).toBe(true);
  });

  it('a malformed stored type is served as text and never breaks the config', () => {
    const args = CASES.identifier_types(locales);
    for (const type of [['single'], ['date'], 'slider', {}, 5]) {
      const broken = structuredClone(args);
      broken.projects[0].protocols.forEach((p) => { p.protocol.required_identifiers = [{ name: 'x', catalogue: false, label: 'X', type }]; });
      const { config } = buildExtConfig({ ...broken, locales });
      expect(config.protocols[0].patientFields[0]).toMatchObject({ name: 'x', regex: '' });
      expect(config.protocols[0].patientFields[0]).not.toHaveProperty('type');
    }
  });

  it('empty_settings: falls back to defaults and still serves audio for allowlisted examples', () => {
    const { config } = all.empty_settings;
    expect(config).toMatchObject({ defaultLanguage: 'en', languages: ['en'], defaultMicName: '', enableEditor: false, indicatorType: 'CIRCLE', useCalibration: true });
    expect(config).not.toHaveProperty('defaultMicGain');
    const [protocol] = config.protocols;
    expect(protocol.tasks[1].audioExamplePath).toMatch(/retelling_redRidingHood\.wav$/);
  });

  it('restricted_languages: site setting narrows the served languages', () => {
    const { config } = all.restricted_languages;
    expect(config.languages).toEqual(['cs']);
    expect(config.defaultLanguage).toBe('cs');
    expect(config.strings.en).toBeUndefined();
    expect(config.protocols).toHaveLength(1);
  });

  it('legacy_protocol: default template, mapped legacy identifiers, string booleans', () => {
    const { config } = all.legacy_protocol;
    const [protocol] = config.protocols;
    expect(protocol.recordingsFileName).toBe('${siteName}_${taskIndex}_${task.subtype}_Rep${repetition}');
    expect(protocol.patientFields.map((f) => f.name)).toEqual(['patient_code', 'sex', 'year_of_birth']);
    expect(protocol.patientFields[2]).toMatchObject({ regex: '\\d{4}', required: false });
    expect(protocol.tasks[0].subtype).toBe('SYLLABLES');
    expect(protocol.tasks[0].audioExamplePath).toBeUndefined();
    // stored "true" and tinyint 1 both become a real boolean
    expect(protocol.tasks.map((t) => t.recordVideo)).toEqual([true, true]);
  });

  it('F-069: the legacy "Auto-created from AdminTaskEditor" description is treated as empty', () => {
    const build = (description) => {
      const input = CASES.single_en(locales);
      for (const pr of input.projects) for (const a of pr.protocols) a.protocol.description = description;
      return buildExtConfig({ ...input, locales }).config;
    };
    for (const d of ['Auto-created from AdminTaskEditor', null, '  ']) {
      const config = build(d);
      expect(config.protocols[0]).not.toHaveProperty('descriptionKey');
      expect(JSON.stringify(config.strings)).not.toContain('Auto-created');
    }
    // a real description still goes out
    expect(build('Real text').protocols[0]).toHaveProperty('descriptionKey');
  });

  it('serves a site with no protocols as an empty but valid config', () => {
    const { config } = buildExtConfig({ site: { name: 'Empty', config_json: { defaultLanguage: 'de' } }, projects: [], tasksById: {}, locales, now: new Date('2026-01-01T00:00:00Z') });
    expect(config).toMatchObject({ languages: ['de'], defaultLanguage: 'de', protocols: [], strings: { de: {} }, configVersion: '2026-01-01.000000' });
  });

  it('omits audioExamplePath when ASSET_BASE_URL is not configured', () => {
    const { config } = buildExtConfig({ ...CASES.single_en(locales), locales, assetBaseUrl: '' });
    for (const t of config.protocols[0].tasks) expect(t.audioExamplePath).toBeUndefined();
  });
});

describe('audioExamplePath: relative for apps >= 1.0.2, absolute otherwise', () => {
  const ABS = 'https://example.org/test/dist';
  // What getSiteConfig passes for a given ?appVersion= and ASSET_BASE_URL.
  const audioPaths = (appVersion, assetBaseUrl) => {
    const { config } = buildExtConfig({ ...CASES.single_en(locales), locales, assetBaseUrl, relativeAssets: clientResolvesRelativeAssets(appVersion) });
    return config.protocols[0].tasks.slice(0, 3).map((t) => t.audioExamplePath);
  };

  it('1.0.2 and 1.1.0 get the relative path, even with ASSET_BASE_URL unset', () => {
    for (const v of ['1.0.2', '1.1.0', '1.0.10', '2.0.0']) {
      for (const base of [ABS, '']) {
        expect(audioPaths(v, base), `${v} ${base}`).toEqual(['audio/illustrations/phonation_a.wav', 'audio/illustrations/syllableRepeating_pataka.wav', undefined]);
      }
    }
  });

  it('1.0.1 (and older) get the absolute ASSET_BASE_URL form', () => {
    for (const v of ['1.0.1', '1.0.0', '0.9.99']) {
      expect(audioPaths(v, ABS), v).toEqual([`${ABS}/audio/illustrations/phonation_a.wav`, `${ABS}/audio/illustrations/syllableRepeating_pataka.wav`, undefined]);
    }
  });

  it('a missing or garbage appVersion counts as an old client (absolute)', () => {
    for (const v of [undefined, null, '', 'x', '1.0', '1.0.2-SNAPSHOT', 'v1.0.2', ' 1.0.2', '1.0.2.0', ['1.0.2'], 102]) {
      expect(audioPaths(v, ABS)[0], String(v)).toBe(`${ABS}/audio/illustrations/phonation_a.wav`);
    }
  });

  it('garbage appVersion and ASSET_BASE_URL unset: no audioExamplePath at all', () => {
    for (const v of [undefined, 'garbage', '1.0.1']) expect(audioPaths(v, ''), String(v)).toEqual([undefined, undefined, undefined]);
  });

  it('clientResolvesRelativeAssets compares x.y.z as integers', () => {
    expect(clientResolvesRelativeAssets('1.0.2')).toBe(true);
    expect(clientResolvesRelativeAssets('1.0.10')).toBe(true);
    expect(clientResolvesRelativeAssets('1.0.1')).toBe(false);
    expect(clientResolvesRelativeAssets('0.10.0')).toBe(false);
  });
});

describe('htmlToParagraphs', () => {
  it('converts Quill/tasks.json markup to ext inline markup and paragraphs', () => {
    expect(htmlToParagraphs('<p><strong>Start now.</strong> Press <em>START</em>.</p><p>Second&nbsp;para</p>'))
      .toEqual(['<bold>Start now.</bold> Press <italic>START</italic>.', 'Second para']);
    expect(htmlToParagraphs('Line one<br/>line two<br/><br/>Para two')).toEqual(['Line one\nline two', 'Para two']);
    expect(htmlToParagraphs('<span style="color:red">kept text</span> &amp; more')).toEqual(['kept text & more']);
    expect(htmlToParagraphs('')).toEqual([]);
  });
});

describe('entity decoding on emission', () => {
  it('decodes named and numeric entities in one pass (&amp; never decodes twice)', () => {
    expect(htmlToParagraphs('Caf&eacute; &#60;3 &#x2192; &scaron;')).toEqual(['Café <3 → š']);
    expect(htmlToParagraphs('&amp;lt;bold&amp;gt;x')).toEqual(['&lt;bold&gt;x']);
    expect(htmlToParagraphs('&unknown; &amp;amp;')).toEqual(['&unknown; &amp;']);
  });
  it('an entity-made <bold>/<italic> gets a word joiner so the desktop does not style it', () => {
    expect(htmlToParagraphs('&lt;bold&gt;x&lt;/bold&gt; &#60;italic>y')).toEqual(['<\u2060bold>x<\u2060/bold> <\u2060italic>y']);
    expect(htmlToParagraphs('<b>real</b> &lt;b&gt;')).toEqual(['<bold>real</bold> <b>']);
  });
  it('save then emit: Caf&eacute; &#60;3 is stored as "Café &lt;3" and emitted as "Café <3"', async () => {
    const { sanitizeCardHtml } = await import('./customSpeechText.js');
    const stored = sanitizeCardHtml('Caf&eacute; &#60;3');
    expect(stored).toBe('Café &lt;3');
    expect(htmlToParagraphs(stored)).toEqual(['Café <3']);
    // the author typed the text "&lt;bold&gt;x": stored escaped, emitted as that literal text
    expect(htmlToParagraphs(sanitizeCardHtml('&amp;lt;bold&amp;gt;x'))).toEqual(['&lt;bold&gt;x']);
    // the author typed "<bold>x": stored escaped, emitted without styling
    expect(htmlToParagraphs(sanitizeCardHtml('&lt;bold&gt;x'))).toEqual(['<\u2060bold>x']);
  });
});

describe('resolveText', () => {
  it('substitutes translated param values and drops UI-only placeholders', () => {
    const out = resolveText('Say /{{phoneme}}/ for {{minDuration}} s. {{example}} Done.', { phoneme: 'a', minDuration: 10 }, 'phonation', 'en', locales);
    expect(out).toBe('Say /aaa/ for 10 s. Done.');
  });
  it('hoists object values (reading topic text) into the scope', () => {
    expect(resolveText('{{text}}', { topic: 'rainbow' }, 'reading', 'en', locales)).toMatch(/^When the sunlight/);
    expect(resolveText('Reading {{topic}}', { topic: 'rainbow' }, 'reading', 'en', locales)).toBe('Reading The Rainbow');
  });
});
describe('customSpeech -> VOCAL CUSTOM with per-language author texts', () => {
  // One protocol served in `languages` (default `def`), one customSpeech task.
  const build = (params, { languages = ['cs', 'en', 'de'], def = 'cs' } = {}) => {
    const args = CASES.custom_speech(locales);
    args.site.config_json = { defaultLanguage: def, languages };
    for (const a of args.projects[0].protocols) a.tasks = [{ id: 1, task_id: 13, task_order: 1, params, contents: [] }];
    const out = buildExtConfig({ ...args, locales });
    const task = out.config.protocols[0].tasks[0];
    const s = (lang) => ({ title: out.config.strings[lang][task.titleKey], cards: task.instructionKeys.map((k) => out.config.strings[lang][k]) });
    return { ...out, task, s };
  };

  it('emits subtype CUSTOM with the standard voice defaults and no audio example', () => {
    const { task } = build({ texts: { en: { title: 'T', instructions: ['a'] } } });
    expect(task).toMatchObject({ type: 'VOCAL', subtype: 'CUSTOM', length: 0, showIndicator: false, recordVideo: false, canRepeat: true, canSkip: false, nrepetition: 1 });
    expect(task).not.toHaveProperty('audioExamplePath');
    const t2 = build({ texts: {}, duration: '45', repeat: 0, showIndicator: 1, recordVideo: 'true', canRepeat: false, canSkip: true }).task;
    expect(t2).toMatchObject({ length: 45, nrepetition: 1, showIndicator: true, recordVideo: true, canRepeat: false, canSkip: true });
    expect(build({ repeat: 3 }).task.nrepetition).toBe(3);
  });

  it('serves each language its own title and cards, one key per card', () => {
    const { task, s, fallbacks } = build({ texts: {
      en: { title: 'Read', instructions: ['one', 'two'] },
      cs: { title: 'Čtěte', instructions: ['jedna', 'dvě'] },
      de: { title: 'Lesen', instructions: ['eins', 'zwei'] },
    } });
    expect(task.instructionKeys).toEqual(['p110_t1_instr1', 'p110_t1_instr2']);
    expect(s('en')).toEqual({ title: 'Read', cards: ['one', 'two'] });
    expect(s('cs')).toEqual({ title: 'Čtěte', cards: ['jedna', 'dvě'] });
    expect(s('de')).toEqual({ title: 'Lesen', cards: ['eins', 'zwei'] });
    expect(fallbacks).toEqual([]);
  });

  it('a language without text falls back to the default language, then the first written language', () => {
    let r = build({ texts: { en: { title: 'Read', instructions: ['one'] }, cs: { title: 'Čtěte', instructions: ['jedna'] } } });
    expect(r.s('de')).toEqual({ title: 'Čtěte', cards: ['jedna'] }); // default cs
    expect(r.fallbacks).toEqual([
      { protocol: 'Custom speech', order: 1, category: 'customSpeech', language: 'de', field: 'title', from: 'cs' },
      { protocol: 'Custom speech', order: 1, category: 'customSpeech', language: 'de', field: 'instructions', from: 'cs' },
    ]);
    // default language empty too: first language with text, in sorted code order
    r = build({ texts: { en: { title: 'Read', instructions: ['one'] }, de: { title: 'Lesen', instructions: ['eins'] }, cs: { title: ' ', instructions: [''] } } });
    expect(r.s('cs')).toEqual({ title: 'Lesen', cards: ['eins'] });
    // a language outside the served set still counts as a source
    r = build({ texts: { fr: { title: 'Lisez', instructions: ['un'] } } });
    expect(r.s('en')).toEqual({ title: 'Lisez', cards: ['un'] });
  });

  it('no text anywhere: translated task name and no instruction keys', () => {
    for (const params of [{}, { texts: {} }, { texts: { en: { title: '', instructions: ['<p> </p>', ''] } } }, { texts: { en: null } }]) {
      const { task, s, config } = build(params);
      expect(task.instructionKeys).toEqual([]);
      expect(s('en').title).toBe(locales.en.tasks.customSpeech?.name || 'customSpeech');
      expect(s('cs').title).toBe(locales.cs.tasks.customSpeech?.name || locales.en.tasks.customSpeech?.name || 'customSpeech');
      expect(config.strings.en).not.toHaveProperty('p110_t1_instr1');
    }
  });

  it('title-only and cards-only languages fall back field by field', () => {
    const { s } = build({ texts: {
      cs: { title: 'Čtěte', instructions: ['jedna'] },
      en: { title: 'Read only a title' },
      de: { title: '', instructions: ['nur Karten'] },
    } });
    expect(s('en')).toEqual({ title: 'Read only a title', cards: ['jedna'] });
    expect(s('de')).toEqual({ title: 'Čtěte', cards: ['nur Karten'] });
  });

  it('pads languages with fewer cards with "" up to the longest', () => {
    const { task, s } = build({ texts: {
      en: { title: 'Read', instructions: ['one', 'two', 'three'] },
      cs: { title: 'Čtěte', instructions: ['jedna', '', '<br>'] },
    } });
    expect(task.instructionKeys).toHaveLength(3);
    expect(s('cs').cards).toEqual(['jedna', '', '']); // empty cards dropped, then padded
    expect(s('de').cards).toEqual(['jedna', '', '']); // falls back to cs
    expect(s('en').cards).toEqual(['one', 'two', 'three']);
  });

  it('converts card markup inline and never splits a card', () => {
    const { task, s } = build({ texts: { en: { title: 'Plain title', instructions: [
      '<strong>Say</strong> it <em>slowly</em>.<br>Then <i>stop</i>.',
      '<span style="color:red">Kept</span> &lt;text&gt; &amp; <u>more</u>&nbsp;here',
      'Para one<br><br>para two',
      '<b>Press START</b>',
    ] } } }, { languages: ['en'], def: 'en' });
    expect(task.instructionKeys).toHaveLength(4);
    expect(s('en')).toEqual({ title: 'Plain title', cards: [
      '<bold>Say</bold> it <italic>slowly</italic>.\nThen <italic>stop</italic>.',
      'Kept <text> & more here',
      'Para one\n\npara two',
      '<bold>Press START</bold>',
    ] });
  });

  it('cards with nothing but markup and whitespace-only titles count as empty (fallback applies)', () => {
    const { task, s, fallbacks } = build({ texts: {
      cs: { title: ' \n\t ', instructions: ['<b></b>', '<em><br></em>', '<p><strong> </strong></p>'] },
      en: { title: 'Real', instructions: ['real'] },
    } });
    expect(task.instructionKeys).toHaveLength(1);
    expect(s('cs')).toEqual({ title: 'Real', cards: ['real'] });
    expect(fallbacks.filter((f) => f.language === 'cs').map((f) => [f.field, f.from])).toEqual([['title', 'en'], ['instructions', 'en']]);
  });

  it('a title is plain text: whitespace collapsed, nothing stripped or decoded', () => {
    const t = (title) => build({ texts: { en: { title, instructions: ['x'] } } }, { languages: ['en'], def: 'en' }).s('en').title;
    expect(t('  Say <name>\n now ')).toBe('Say <name> now');
    expect(t('a<br>b &amp; <b>c</b>')).toBe('a<br>b &amp; <b>c</b>');
  });

  it('fallbacks: no text anywhere reports only the task-name title (from: null), no instructions entries', () => {
    const { fallbacks } = build({ texts: {} }, { languages: ['cs', 'en'], def: 'cs' });
    expect(fallbacks).toEqual(['cs', 'en'].map((language) => ({ protocol: 'Custom speech', order: 1, category: 'customSpeech', language, field: 'title', from: null })));
  });

  it('fallbacks: the only language with text is not served -> every served language reports it as the source', () => {
    const { s, fallbacks, config } = build({ texts: { de: { title: 'Lesen', instructions: ['eins'] } } }, { languages: ['cs', 'en'], def: 'cs' });
    expect(config.languages).toEqual(['cs', 'en']);
    expect(s('cs')).toEqual({ title: 'Lesen', cards: ['eins'] });
    expect(s('en')).toEqual({ title: 'Lesen', cards: ['eins'] });
    expect(fallbacks.map((f) => [f.language, f.field, f.from])).toEqual([
      ['cs', 'title', 'de'], ['cs', 'instructions', 'de'], ['en', 'title', 'de'], ['en', 'instructions', 'de'],
    ]);
  });

  it('a variant own entry for its language wins over the primary copy', () => {
    const args = CASES.custom_speech(locales);
    args.site.config_json = { defaultLanguage: 'cs', languages: ['cs', 'en'] };
    const [en, cs] = args.projects[0].protocols;
    args.projects[0].protocols = [en, cs];
    en.tasks = [{ id: 1, task_id: 13, task_order: 1, params: { texts: { en: { title: 'EN', instructions: ['e'] } } }, contents: [] }];
    cs.tasks = [{ id: 2, task_id: 13, task_order: 1, params: { texts: { cs: { title: 'CS', instructions: ['c'] } } }, contents: [] }];
    const { config } = buildExtConfig({ ...args, locales });
    expect(config.strings.cs.p110_t1_title).toBe('CS');
    expect(config.strings.en.p110_t1_title).toBe('EN');
  });

  it('custom_speech sample: three CUSTOM tasks, fallbacks and padding as documented', () => {
    const { config } = all.custom_speech;
    const [t1, t2, t3] = config.protocols[0].tasks;
    expect(config.protocols[0].tasks.map((t) => t.subtype)).toEqual(['CUSTOM', 'CUSTOM', 'CUSTOM']);
    expect(t1.instructionKeys).toHaveLength(3);
    expect(config.strings.cs[t1.instructionKeys[2]]).toBe('');
    expect(config.strings.de[t1.titleKey]).toBe('Přečtěte větu');
    expect(config.strings.cs[t2.titleKey]).toBe('Count to ten');
    expect(t2.instructionKeys).toHaveLength(1);
    expect(t3.instructionKeys).toEqual([]);
  });
});

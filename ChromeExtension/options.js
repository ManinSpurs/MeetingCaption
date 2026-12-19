import { merge, newEntry, parseCSV, toCSV } from './lib/glossary.js';
import { STT_MODELS } from './lib/openai-stt.js';
import { KEY_FIELDS, loadAll, saveGlossary, saveKeys, saveSettings } from './lib/settings.js';

const $ = (id) => document.getElementById(id);
let state;

function flash(id, text) {
  $(id).textContent = text;
  setTimeout(() => { $(id).textContent = ''; }, 2500);
}

function row(entry) {
  const tr = document.createElement('tr');
  tr.dataset.id = entry.id;
  for (const field of ['term', 'ko', 'en', 'ja', 'variants']) {
    const td = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.field = field;
    input.value = field === 'variants' ? entry.variants.join(', ') : entry[field];
    td.appendChild(input);
    tr.appendChild(td);
  }
  const td = document.createElement('td');
  const remove = document.createElement('button');
  remove.textContent = '삭제';
  remove.addEventListener('click', () => tr.remove());
  td.appendChild(remove);
  tr.appendChild(td);
  return tr;
}

function renderGlossary(entries) {
  const body = $('glossaryRows');
  body.textContent = '';
  for (const entry of entries) body.appendChild(row(newEntry(entry)));
  if (!entries.length) body.appendChild(row(newEntry()));
}

function readGlossary() {
  return [...$('glossaryRows').querySelectorAll('tr')].map((tr) => {
    const get = (f) => tr.querySelector(`[data-field=${f}]`).value;
    return newEntry({ id: tr.dataset.id, term: get('term'), ko: get('ko'), en: get('en'), ja: get('ja'), variants: get('variants') });
  }).filter((e) => e.term);
}

async function init() {
  state = await loadAll();
  for (const field of KEY_FIELDS) $(field).value = state.keys[field] || '';
  const model = $('sttModel');
  for (const name of STT_MODELS) model.add(new Option(name, name));
  model.value = state.settings.sttModel;
  $('pauseMs').value = String(state.settings.pauseMs);
  renderGlossary(state.glossary);

  $('saveKeys').addEventListener('click', async () => {
    const keys = {};
    for (const field of KEY_FIELDS) keys[field] = $(field).value;
    state.keys = await saveKeys(keys);
    state.settings = { ...state.settings, sttModel: model.value, pauseMs: Number($('pauseMs').value) };
    await saveSettings(state.settings);
    flash('keysSaved', '저장했어요.');
  });
  $('addRow').addEventListener('click', () => $('glossaryRows').appendChild(row(newEntry())));
  $('saveGlossary').addEventListener('click', async () => {
    state.glossary = readGlossary();
    await saveGlossary(state.glossary);
    flash('glossarySaved', `${state.glossary.length}개 저장했어요.`);
  });
  $('exportCsv').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([toCSV(readGlossary())], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'MeetingCaption_glossary.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('importButton').addEventListener('click', (e) => { e.preventDefault(); $('importCsv').click(); });
  $('importCsv').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const imported = parseCSV(await file.text());
    const merged = merge(readGlossary(), imported);
    renderGlossary(merged);
    flash('glossarySaved', `${imported.length}개를 불러왔어요. ‘용어집 저장’을 눌러야 적용돼요.`);
    e.target.value = '';
  });
}

init();

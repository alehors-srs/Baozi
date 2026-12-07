import json
import subprocess
import shutil
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


from scripts import build_file_app, prepare_site as prepare, sync_common as common, sync_dictionary as dictionary


class CommonCodeTests(unittest.TestCase):
    def test_sync_preserves_site_identity_and_data(self):
        with tempfile.TemporaryDirectory() as temp:
            source, target = Path(temp) / 'source', Path(temp) / 'target'
            for name in common.COMMON_FILES:
                path = source / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('shared ' + name)
            preserved = ('site-config.js', 'words.js', 'names.js', 'manifest.json',
                         'images/background.jpg', '.github/workflows/sync-dictionaries.yml', '.github/workflows/update-common-code.yml')
            for name in preserved:
                path = target / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('own ' + name)
            common.synchronize(source, target, 'a' * 40)
            for name in preserved:
                self.assertEqual((target / name).read_text(), 'own ' + name)
            for name in common.COMMON_FILES:
                self.assertEqual((target / name).read_bytes(), (source / name).read_bytes(), name)
            self.assertEqual(json.loads((target / 'common-version.json').read_text())['sourceCommit'], 'a' * 40)

    def test_incomplete_source_does_not_change_target(self):
        with tempfile.TemporaryDirectory() as temp:
            source, target = Path(temp) / 'source', Path(temp) / 'target'
            source.mkdir(); target.mkdir()
            (source / 'index.html').write_text('new')
            (target / 'index.html').write_text('old')
            with self.assertRaises(ValueError):
                common.synchronize(source, target, 'a' * 40)
            self.assertEqual((target / 'index.html').read_text(), 'old')

    def test_symlink_is_not_followed(self):
        with tempfile.TemporaryDirectory() as temp:
            source, target = Path(temp) / 'source', Path(temp) / 'target'
            for name in common.COMMON_FILES:
                path = source / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('new')
            target.mkdir()
            outside = Path(temp) / 'outside'
            outside.write_text('keep')
            try:
                (target / 'index.html').symlink_to(outside)
            except OSError as error:
                if getattr(error, 'winerror', None) == 1314:
                    self.skipTest('Windows account cannot create symbolic links')
                raise
            with self.assertRaises(ValueError):
                common.synchronize(source, target, 'a' * 40)
            self.assertEqual(outside.read_text(), 'keep')

    def test_build_versions_change_with_settings_and_do_not_publish_scripts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'root'
            root.mkdir()
            for name in prepare.PUBLIC_FILES:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, path)
            for folder in ('images', 'fonts', 'scripts', 'apps-script'):
                (root / folder).mkdir()
                (root / folder / 'sample').write_text('sample')
            first, second = Path(temp) / 'first', Path(temp) / 'second'
            version = prepare.prepare(root, first)
            self.assertIn('?v=' + version, (first / 'index.html').read_text(encoding='utf-8'))
            self.assertNotIn('__SITE_BUILD__', (first / 'sw.js').read_text(encoding='utf-8'))
            self.assertFalse((first / 'scripts').exists())
            self.assertFalse((first / 'apps-script').exists())
            (root / 'site-config.js').write_text('different site')
            second_version = prepare.prepare(root, second)
            self.assertNotEqual(version, second_version)
            third = Path(temp) / 'third'
            module_path = root / 'js' / 'utils.js'
            with module_path.open('a', encoding='utf-8') as file:
                file.write('\n// A module-only change.\n')
            with self.assertRaisesRegex(ValueError, 'is out of date'):
                prepare.prepare(root, third)
            (root / build_file_app.FILE_APP).write_text(build_file_app.render_file_app(root), encoding='utf-8')
            third_version = prepare.prepare(root, third)
            self.assertNotEqual(third_version, version)
            self.assertNotEqual(third_version, second_version)

    def test_local_configuration_has_two_csv_sources_and_separate_keys(self):
        urls = dictionary.load_sources(ROOT / 'site-config.js')
        self.assertNotEqual(urls['words'], urls['names'])

    def test_other_csv_hosts_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'site-config.js'
            path.write_text('window.TRAINER_CONFIG = Object.freeze(' + json.dumps({
                'csv': {'words': 'https://example.com/data.csv', 'names': 'https://example.com/data.csv'}
            }) + ');')
            with self.assertRaises(ValueError):
                dictionary.load_sources(path)



    def test_voice_priority_readiness_retry_and_cancellation(self):
        script = r"""
import assert from 'node:assert/strict';
import { preloadSpeech, speakChineseWithCallback, stopSpeech } from './js/speech.js';

const scripts = [], native = [], responsive = [];
globalThis.document = {
  readyState: 'complete',
  createElement: () => ({ remove() { this.removed = true; } }),
  head: { appendChild: script => scripts.push(script) }
};
globalThis.window = new EventTarget();
window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
window.speechSynthesis = {
  speak: utterance => native.push(utterance),
  cancel: () => native.at(-1).onerror()
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const completed = [];
const say = text => speakChineseWithCallback(text, () => completed.push(text));

assert.equal(scripts.length, 0);
say('first');
const firstLoad = preloadSpeech();
assert.equal(preloadSpeech(), firstLoad);
assert.equal(scripts.length, 1);
assert.equal(native.length, 0);
scripts[0].onerror();
await flush();
assert.equal(scripts[0].removed, true);
assert.equal(native[0].text, 'first');
assert.equal(native[0].rate, 0.72);
assert.equal(native[0].lang, 'zh-CN');
native[0].onend();
native[0].onerror();

say('cancelled during load')();
say('second');
const retry = preloadSpeech();
assert.equal(scripts.length, 2);
let initializations = 0;
const voice = window.responsiveVoice = {
  rvsMapped: false,
  init() { initializations++; this.is_bundle = false; },
  speak: (text, name, options) => responsive.push({ text, name, options }),
  cancel: () => responsive.at(-1).options.onend()
};
scripts[1].onload();
await flush();
assert.equal(initializations, 1);
assert.equal(responsive.length, 0);
assert.equal(native.length, 1);
assert.equal(preloadSpeech(), retry);
voice.rvsMapped = true;
window.dispatchEvent(new Event('ResponsiveVoice_OnReady'));
await flush();
assert.deepEqual(responsive.map(call => call.text), ['second']);
assert.equal(responsive[0].name, 'Chinese Female');
assert.equal(responsive[0].options.rate, 0.72);
responsive[0].options.onend();
responsive[0].options.onend();
assert.equal(native.length, 1);

say('warm');
assert.equal(responsive[1].text, 'warm'); // synchronous, within the gesture
const cancelled = responsive[1].options;
voice.scheduledSpeak = { parameters: cancelled };
stopSpeech();
assert.equal(voice.scheduledSpeak, null);
cancelled.onend();
cancelled.onerror();
assert.deepEqual(completed, ['first', 'second']);
assert.equal(native.length, 1);
"""
        subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT, check=True)

    def test_voice_error_and_timeout_allow_the_round_to_advance(self):
        script = r"""
import assert from 'node:assert/strict';
import { createPlayback, preloadSpeech, speakChineseWithCallback } from './js/speech.js';

let serial = 0, advanced = 0, active;
const timers = new Map(), native = [], responsive = [], scripts = [];
globalThis.setTimeout = (fn, delay) => { timers.set(++serial, { fn, delay }); return serial; };
globalThis.clearTimeout = timer => timers.delete(timer);
function run(delay) {
  const entry = [...timers].find(([, timer]) => timer.delay === delay);
  assert(entry, 'missing timer ' + delay);
  timers.delete(entry[0]);
  entry[1].fn();
}
const flush = () => new Promise(resolve => setImmediate(resolve));
globalThis.document = {
  createElement: () => ({ remove() { this.removed = true; } }),
  head: { appendChild: script => scripts.push(script) }
};
const voice = {
  speak(text, name, options) {
    assert(!active);
    active = 'responsive';
    responsive.push(options);
    if (text === 'throw') throw new Error('unavailable');
    if (text === 'reject') return false;
  },
  cancel() {
    assert.equal(active, 'responsive');
    active = undefined;
    responsive.at(-1).onerror();
  }
};
globalThis.window = {
  SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
  speechSynthesis: {
    speak(utterance) { assert(!active); active = 'native'; native.push(utterance); },
    cancel() { assert.equal(active, 'native'); active = undefined; native.at(-1).onerror(); }
  }
};
const playback = createPlayback({ onAdvance: () => advanced++, isActive: () => true });
playback.schedule(true, 'offline');
assert.deepEqual([...timers.values()].map(timer => timer.delay), [5000]);
const load = preloadSpeech();
run(5000);
await load;
await flush();
assert(scripts[0].removed);
assert.equal(native.length, 1);
native.at(-1).onerror();
run(505);
assert.equal(advanced, 1);

window.responsiveVoice = voice;
for (const text of ['throw', 'reject', 'error', 'never starts']) {
  playback.schedule(true, text);
  const attempt = responsive.at(-1);
  if (text === 'error') attempt.onerror();
  if (text === 'never starts') run(4000);
  assert.equal(active, 'native');
  assert.equal(native.at(-1).text, text);
  attempt.onend(); attempt.onerror();
  assert.equal(timers.size, 1);
  run(4000); // The native engine can also fail to dispatch events.
  run(505);
}
assert.equal(advanced, 5);

playback.schedule(true, 'started without end');
responsive.at(-1).onstart();
run(8000);
run(505);
assert.equal(advanced, 6);
assert.equal(native.length, 5); // Sound already started, so no second reading.

let completed = 0;
delete window.responsiveVoice;
delete window.speechSynthesis;
speakChineseWithCallback('neither provider', () => completed++);
scripts.at(-1).onerror();
await flush();
assert.equal(completed, 1);
assert.equal(timers.size, 0);
"""
        subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT, check=True)

    def test_hanzi_practice_input_pool_reinforcement_and_ime(self):
        # Execute the real logic without a DOM, network, or pinyin dependency.
        script = r"""
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { HanziPractice as p } from './js/hanzi.js';
const context = { window: {} };
vm.createContext(context);
assert(p.check('你', '你'));
assert(p.check(' \n你\u3000', '你'));
for (const input of ['妳', '他', '你你', '你好', 'ni3', 'nǐ', 'Ты', '', ' ', '😀', '<script>']) {
 assert(!p.check(input, '你'), input);
}
assert(!p.check('國', '国')); // no automatic simplified/traditional substitution
assert(p.check('𠮷', '𠮷')); // supplementary-plane ideographs remain intact
vm.runInContext(fs.readFileSync('words.js', 'utf8') + fs.readFileSync('names.js', 'utf8'), context);
const pool = p.buildPool(context.window.dictionary, context.window.names);
assert.equal(new Set(pool.cards.map(card => card.char)).size, pool.total);
assert(pool.cards.some(card => card.char === '李'));
const filtered = p.buildPool([{char:'你你，好 123😀'}], [{char:'好你𠮷'}]);
assert.equal(filtered.total, 3);
assert.equal(filtered.cards.length, 3);
const extended = p.buildPool([{char:'龘'}], []);
assert.equal(extended.cards[0].char, '龘'); // new characters need no readings/API
for (const count of [10, 25]) {
 const round = p.begin(p.createRound(pool.cards, count, a => [...a]));
 assert.equal(round.current.length, count);
 assert.equal(new Set(round.current.map(c => c.char)).size, count);
 const original = round.current[0].char;
 pool.cards[0].char = '改';
 assert.equal(round.current[0].char, original); // independent snapshot
 pool.cards.splice(0, pool.cards.length, ...p.buildPool(context.window.dictionary, context.window.names).cards);
}
const round = p.begin(p.createRound(pool.cards, 10, a => [...a]));
assert.equal(p.advance(round, a => [...a]), 'unanswered');
assert.equal(p.answer(round, '').correct, false);
assert.equal(p.answer(round, '你'), null); // no double submission
for (let i=0; i<9; i++) {
 assert.equal(p.advance(round, a => [...a]), 'next');
 p.answer(round, round.current[round.index].char);
}
assert.equal(p.advance(round, a => [...a]), 'reinforcement');
assert.equal(round.current.length, 1);
assert.equal(round.mainResults.filter(r => r.correct).length, 9);
p.answer(round, 'wrong');
assert.equal(p.advance(round, a => [...a]), 'reinforcement');
p.answer(round, round.current[0].char);
assert.equal(p.advance(round, a => [...a]), 'complete');
assert.equal(round.mainResults[0].correct, false);
assert.equal(round.mainResults.filter(r => r.correct).length, 9);
const perfect = p.begin(p.createRound(pool.cards, 25, a => [...a]));
for (let i=0; i<25; i++) {
 p.answer(perfect, perfect.current[i].char);
 assert.equal(p.advance(perfect, a => [...a]), i===24 ? 'complete' : 'next');
}
assert.equal(perfect.mainResults.filter(r => r.correct).length, 25);
assert.throws(() => p.createRound([], 10, a=>a));
assert.throws(() => p.createRound(pool.cards, 50, a=>a));
assert(!p.canSubmit(true, -Infinity, 100));
assert(!p.canSubmit(false, -Infinity, 100, {isComposing:true}));
assert(!p.canSubmit(false, -Infinity, 100, {keyCode:229}));
assert(!p.canSubmit(false, 100, 105)); // Enter used to commit an IME candidate
assert(p.canSubmit(false, 100, 200)); // deliberate later Enter submits
assert(p.canSubmit(false, -Infinity, 0));
console.log('Hanzi input: exact matches, unique pool, new characters, snapshots, 10/25 cards, repeated reinforcement and IME OK');
"""
        result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT, text=True, encoding='utf-8', capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)



    def test_hanzi_history_and_audio_cancellation(self):
        script = r"""
import assert from 'node:assert/strict';
import { HanziPractice as p } from './js/hanzi.js';
const cards = Array.from('你好我他她国人天大中', char => ({ char }));
const round = p.begin(p.createRound(cards, 10, a => [...a]));
assert.equal(p.previous(round, ''), false);
p.answer(round, '错');
p.advance(round, a => [...a]);
assert.equal(p.previous(round, 'unfinished draft'), true);
assert.equal(round.index, 0);
assert.equal(round.attempts[0].user, '错');
assert.equal(round.attempts[0].correct, false);
assert.equal(p.answer(round, '你'), null);
p.advance(round, a => [...a]);
assert.equal(round.index, 1);
assert.equal(round.drafts[1], 'unfinished draft');
assert.equal(round.attempts[1], undefined);
p.answer(round, '好');
p.previous(round, '');
p.advance(round, a => [...a]);
assert.equal(round.attempts[1].user, '好');
assert.equal(round.mistakes.length, 1); // review does not add mistakes
for(let i=2; i<10; i++) {
 p.advance(round, a => [...a]);
 p.answer(round, round.current[i].char);
}
p.advance(round, a => [...a]);
assert.equal(round.reinforcement, true);
assert.equal(round.index, 0);
assert.equal(round.drafts.length, 0);
assert.equal(p.previous(round, ''), false);
assert.equal(round.mainResults.filter(a => a.correct).length, 9);
let serial=0, advances=0, stops=0, active=true;
const timers = new Map(), spoken=[];
const playback = p.createPlayback({
 speak(char, end) { spoken.push({char,end}); return () => stops++; },
 setTimer(fn,ms) { const id=++serial; timers.set(id,{fn,ms}); return id; },
 clearTimer(id) { timers.delete(id); }, onAdvance() { advances++; }, isActive() { return active; }
});
function run(ms) {
 const entry = [...timers].find(([,t])=>t.ms===ms);
 assert(entry, 'missing timer '+ms);
 timers.delete(entry[0]); entry[1].fn();
}
playback.schedule(true,'你');
assert.equal(spoken[0].char,'你');
assert(playback.isPending());
spoken[0].end(); spoken[0].end();
assert.equal(timers.size,1);
run(505);
assert.equal(advances,1);
assert(!playback.isPending());
playback.schedule(false,'好');
assert.equal(spoken.length,1);
run(1005);
assert.equal(advances,2);
playback.schedule(true,'我');
const staleEnd=spoken.at(-1).end;
playback.cancel(); // previous/reset/section exit invalidates both callbacks
staleEnd();
assert.equal(timers.size,0);
assert.equal(advances,2);
playback.schedule(true,'他');
const earlierEnd=spoken.at(-1).end;
playback.schedule(false,'他'); // mute while sound is playing
assert(stops>0);
earlierEnd(); run(1005);
assert.equal(advances,3);
playback.schedule(true,'国');
playback.play('国'); // manual replay pauses automatic advance
assert(!playback.isPending());
spoken.at(-1).end();
assert.equal(timers.size,0);
assert.equal(advances,3);
playback.schedule(true,'人');
const interrupted = spoken.at(-1).end;
playback.play('人', true); // Words can replay while keeping the scheduled transition.
interrupted();
assert(playback.isPending());
assert.equal(timers.size,0);
spoken.at(-1).end();
run(505);
assert.equal(advances,4);
playback.schedule(true,'天');
active=false;
spoken.at(-1).end(); run(505);
assert.equal(advances,4); // a hidden section never advances
let syncAdvances=0;
const sync=p.createPlayback({
 speak(c,end){ end(); },setTimer(fn,ms){const id=++serial;timers.set(id,{fn,ms});return id;},
 clearTimer(id){timers.delete(id);},onAdvance(){syncAdvances++;},isActive(){return true;}
});
sync.schedule(true,'大');run(505);assert.equal(syncAdvances,1);
sync.cancel();playback.cancel();
console.log('Hanzi: immutable history, drafts, reinforcement, audio end/timeout/mute/replay/cancel races OK');
"""
        result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT, text=True, encoding='utf-8', capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)



    def test_hanzi_all_readings_examples_and_snapshot(self):
        script = r"""
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { HanziPractice as p } from './js/hanzi.js';
const context={window:{}};vm.createContext(context);
// Test doubles exercise the provider contract without a bundled reading dictionary.
const provider={pinyin(char) {
  if(char==='你') return ['nǐ'];
  if(char==='好') return ['hǎo','hào'];
  return [];
}};
assert.equal(p.getReadings('好',provider).join(','),'hǎo,hào');
assert.equal(p.getReadings('龘',provider).length,0);
assert.equal(p.getReadings('好').length,0);
assert.equal(p.getReadings('好',{}).length,0);
for(const invalid of [undefined,null,'hǎo',42]) {
  assert.equal(p.getReadings('好',{pinyin(){return invalid;}}).length,0);
}
let requested;
const live=p.getReadings('龘',{pinyin(char,options){requested={char,...options};return ['DÁ','dá','龘',''];}});
assert.equal(live.join(','),'dá');assert(requested.multiple);assert.equal(requested.type,'array');
assert.equal(requested.toneType,'symbol');
const unavailable={pinyin(){throw new Error('offline');}};
assert.equal(p.getReadings('好',unavailable).length,0);
vm.runInContext(fs.readFileSync('words.js','utf8')+fs.readFileSync('names.js','utf8'),context);
const pool=p.buildPool(context.window.dictionary,context.window.names);
assert(pool.cards.length>=10);
assert(pool.cards.every(c=>c.readings.length===0));
const unavailablePool=p.buildPool(context.window.dictionary,context.window.names,unavailable);
assert.equal(unavailablePool.total,pool.total);
assert(unavailablePool.cards.every(c=>c.readings.length===0));
const offlineRound=p.begin(p.createRound(unavailablePool.cards,10,a=>[...a]));
for(let i=0;i<10;i++) {
  assert.equal(p.answer(offlineRound,offlineRound.current[i].char).correct,true);
  assert.equal(p.advance(offlineRound,a=>[...a]),i===9?'complete':'next');
}
assert(pool.cards.every(c=>c.examples.length>0 && c.examples.length<=3));
const namesCard=pool.cards.find(c=>c.char==='李');
assert(namesCard.examples.some(e=>e.char.includes('李')));
const sources=[{char:'你好',pinyin:'nǐhǎo',translation:'Привет'},
 {char:'好',pinyin:'hǎo',translation:'хорошо'}];
const examples=p.buildPool(sources,[sources[0]]).cards.find(c=>c.char==='好').examples;
assert.equal(examples.length,2); // duplicate source entries do not duplicate examples
assert.equal(examples[0].translation,'Привет'); // preserve meaning of the whole word
const requestedChars=[];
const withProvider=p.buildPool([{char:'你好一二三四五六七八',pinyin:'',translation:'fixture'}],[],{
  pinyin(char,options) {
    requestedChars.push(char);
    assert.equal(options.multiple,true);
    assert.equal(options.type,'array');
    assert.equal(options.toneType,'symbol');
    return provider.pinyin(char);
  }
});
assert.equal(requestedChars.join(''),'你好一二三四五六七八');
assert.equal(withProvider.cards.find(c=>c.char==='好').readings.join(','),'hǎo,hào');
assert.equal(withProvider.cards.find(c=>c.char==='一').readings.length,0);
const round=p.begin(p.createRound(withProvider.cards,10,a=>[...a]));
const first=round.current[0];
const originalReadings=first.readings.join(','), originalExample=first.examples[0].translation;
assert.equal(originalReadings,'nǐ');
withProvider.cards[0].readings.splice(0);withProvider.cards[0].examples[0].translation='changed';
assert.equal(first.readings.join(','),originalReadings);
assert.equal(first.examples[0].translation,originalExample);
const accepted=p.answer(round,first.char);
assert.equal(accepted.correct,true);assert.equal(accepted.readings.join(','),originalReadings);
console.log('Hanzi pinyin: provider readings, unavailable provider, name/word examples, metadata snapshots OK');
"""
        result=subprocess.run(['node','-e',script],cwd=ROOT,text=True,encoding='utf-8',capture_output=True)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)


if __name__ == '__main__':
    unittest.main()




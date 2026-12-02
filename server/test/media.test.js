import test from 'node:test';
import assert from 'node:assert/strict';
import { normLang, trackLabel, parseProbe, parseSrt, parseAss, matchExternalSubs, decodeSubtitle, cleanCueText } from '../src/media.js';

test('lingue normalizzate', () => {
  assert.equal(normLang('it'), 'ita');
  assert.equal(normLang('ITA'), 'ita');
  assert.equal(normLang('ger'), 'deu');
  assert.equal(normLang('English'), 'eng');
  assert.equal(normLang('und'), null);
  assert.equal(normLang('xyz'), null);
});

test('etichette delle tracce', () => {
  assert.equal(trackLabel({ lang: 'ita', title: '', channels: 6 }, 0, 'audio'), 'Italiano (5.1)');
  assert.equal(trackLabel({ lang: 'eng', title: 'Commento del regista', channels: 2 }, 1, 'audio'), 'Inglese (Commento del regista)');
  assert.equal(trackLabel({ lang: null, title: '', channels: 2 }, 1, 'audio'), 'Audio 2');
  assert.equal(trackLabel({ lang: 'ita', title: 'Italian', forced: true }, 0, 'sub'), 'Italiano (forzati)');
});

test('output di ffprobe', () => {
  const info = parseProbe({
    format: { duration: '1450.5', start_time: '0.000' },
    streams: [
      { codec_type: 'video', codec_name: 'h264' },
      { codec_type: 'audio', codec_name: 'ac3', channels: 6, tags: { language: 'ita' }, disposition: { default: 1 } },
      { codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'jpn' }, disposition: { default: 0 } },
      { codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'ita', title: 'Forced' }, disposition: { forced: 0 } },
      { codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
    ],
  });
  assert.equal(info.duration, 1450.5);
  assert.equal(info.videoCodec, 'h264');
  assert.deepEqual(info.audio.map((a) => [a.index, a.lang, a.codec, a.default]), [[0, 'ita', 'ac3', true], [1, 'jpn', 'aac', false]]);
  assert.equal(info.subs[0].forced, true);
  assert.equal(info.subs[0].text, true);
  assert.equal(info.subs[1].text, false);
});

test('SRT e WebVTT', () => {
  const srt = '﻿1\r\n00:00:01,500 --> 00:00:03,000\r\nCiao <i>mondo</i>\r\n<font color="red">rosso</font>\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\nSeconda\r\n';
  assert.deepEqual(parseSrt(srt), [
    { s: 1.5, e: 3, t: 'Ciao <i>mondo</i>\nrosso' },
    { s: 62, e: 64.25, t: 'Seconda' },
  ]);
  const vtt = 'WEBVTT\n\nNOTE commento\n\n00:05.000 --> 00:07.000 line:90%\n- Uno\n- Due\n';
  assert.deepEqual(parseSrt(vtt), [{ s: 5, e: 7, t: '- Uno\n- Due' }]);
});

test('ASS', () => {
  const ass = '[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' +
    'Dialogue: 0,0:00:10.50,0:00:12.00,Default,,0,0,0,,{\\an8}Ciao, come va?\\N{\\i1}Bene{\\i0}\n';
  assert.deepEqual(parseAss(ass), [{ s: 10.5, e: 12, t: 'Ciao, come va?\n<i>Bene</i>' }]);
});

test('testo delle battute: solo i/b/u', () => {
  assert.equal(cleanCueText('<b>Forte</b> <span class="x">e</span> {\\pos(1,2)}<u>sotto</u>'), '<b>Forte</b> e <u>sotto</u>');
});

test('sottotitoli esterni nella cartella', () => {
  const names = ['Film.mkv', 'Film.srt', 'Film.ita.srt', 'Film.en.forced.srt', 'Altro.srt', 'cover.jpg', 'Film2.mkv'];
  const r = matchExternalSubs('Film.mkv', names);
  assert.deepEqual(r.map((s) => [s.name, s.lang, s.forced]), [
    ['Film.en.forced.srt', 'eng', true],
    ['Film.ita.srt', 'ita', false],
    ['Film.srt', null, false],
  ]);
  // un solo video nella cartella: si prendono tutti i sottotitoli
  const one = matchExternalSubs('Episodio 1.mp4', ['Episodio 1.mp4', 'ita.srt', 'subs.eng.ass']);
  assert.deepEqual(one.map((s) => s.lang), ['ita', 'eng']);
});

test('codifica dei sottotitoli', () => {
  assert.equal(decodeSubtitle(Buffer.from('perché', 'utf8')), 'perché');
  assert.equal(decodeSubtitle(Buffer.from([0x70, 0x65, 0x72, 0x63, 0x68, 0xe9])), 'perché'); // windows-1252
});

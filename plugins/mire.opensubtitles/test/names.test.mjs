// Titre, année, saison et épisode d'après le nom d'un fichier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileNameOf, parseName } from '../src/names.mjs';

test('film : titre et année, sans les mots de release', () => {
  assert.deepEqual(parseName('Amelie.2001.1080p.BluRay.x264.mkv'), { title: 'Amelie', year: 2001 });
  assert.deepEqual(parseName('Le Fabuleux Destin (2001) [1080p].mp4'), { title: 'Le Fabuleux Destin', year: 2001 });
  assert.deepEqual(parseName('Blade_Runner_2049_2017_MULTi_1080p.mkv'), { title: 'Blade Runner 2049', year: 2017 });
});

test('film sans année : le titre s’arrête au premier mot de release', () => {
  assert.deepEqual(parseName('Le.Grand.Bleu.VFF.720p.mkv'), { title: 'Le Grand Bleu' });
  assert.deepEqual(parseName('Film simple.avi'), { title: 'Film simple' });
});

test('une année au tout début fait partie du titre', () => {
  assert.deepEqual(parseName('2001 A Space Odyssey.mkv'), { title: '2001 A Space Odyssey' });
  assert.deepEqual(parseName('1917.2019.1080p.mkv'), { title: '1917', year: 2019 });
});

test('série : SxxExx ou 1x02', () => {
  assert.deepEqual(parseName('La.Serie.S02E05.720p.HDTV.mkv'), { title: 'La Serie', season: 2, episode: 5 });
  assert.deepEqual(parseName('La Serie - s2e05 - Titre.mkv'), { title: 'La Serie', season: 2, episode: 5 });
  assert.deepEqual(parseName('Autre Serie 1x12.avi'), { title: 'Autre Serie', season: 1, episode: 12 });
});

test('nom inexploitable : titre vide', () => {
  assert.equal(parseName('').title, '');
  assert.equal(parseName(undefined).title, '');
  assert.equal(parseName('1080p.mkv').title, '');
  assert.equal(parseName('S01E02.mkv').title, '');
});

test('fileNameOf : chemins de Windows comme des autres systèmes', () => {
  assert.equal(fileNameOf('/films/Amelie.2001.mkv'), 'Amelie.2001.mkv');
  assert.equal(fileNameOf('C:\\Films\\Amelie.2001.mkv'), 'Amelie.2001.mkv');
  assert.equal(fileNameOf('Amelie.mkv'), 'Amelie.mkv');
});

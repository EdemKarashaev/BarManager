import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { encyclopediaQuestions } from '../src/lib/encyclopedia-questions.ts';
import { MAX_BOOK_BYTES, validateBookFile, validateBookMetadata } from '../src/lib/encyclopedia-library-model.ts';
import { articles, categories, linkedRecipes, searchArticles } from '../src/lib/encyclopedia.ts';

test('every category has detailed lessons, practice and no embedded quizzes', () => {
  assert.equal(new Set(articles.map(a => a.id)).size, articles.length);
  for (const category of categories) assert.ok(articles.some(a => a.category === category.id));
  for (const article of articles) {
    assert.ok(article.source.title && article.source.author && !('url' in article.source));
    assert.ok(!('quiz' in article));
    assert.ok(article.sections.length >= 6 && article.practice && article.errors.length && article.recipes.length);
    assert.ok(article.sections.map(s => s.text).join(' ').split(/\s+/).length >= 200);
  }
});
test('assessment questions are retained separately for future use', () => {
  for (const article of articles) assert.ok(encyclopediaQuestions[article.id].options[encyclopediaQuestions[article.id].correct]);
});
test('book uploads accept explicit document formats and bounded metadata only', () => {
  assert.deepEqual(validateBookFile({name: 'manual.PDF', size: 1024}), { extension: 'pdf', mime: 'application/pdf' });
  assert.throws(() => validateBookFile({name: 'book.html', size: 100}));
  assert.throws(() => validateBookFile({name: 'book.pdf', size: 0}));
  assert.throws(() => validateBookFile({name: 'book.pdf', size: MAX_BOOK_BYTES + 1}));
  assert.throws(() => validateBookMetadata({title: ' ', author: '', description: ''}));
  assert.deepEqual(validateBookMetadata({title: ' Бар ', author: ' Автор ', description: ' Текст '}), {title: 'Бар', author: 'Автор', description: 'Текст'});
});
test('search finds drinks and respects category and skill level', () => {
  assert.ok(searchArticles('клубника милкпанч').some(a => a.id === 'milk-punch'));
  assert.ok(searchArticles('лед').some(a => a.id === 'ice'));
  assert.ok(searchArticles('', 'lab', 'Expert').every(a => a.category === 'lab' && a.level === 'Expert'));
  assert.equal(searchArticles('zzzz').length, 0);
});
test('recipe links require exact normalized name or explicit alias and active accessible cards', () => {
  const ref = {title: 'Клубника МилкПанч', aliases: ['Клубника МилкПанч П/Ф'], application: ''};
  const active = {id: 1, name: 'КЛУБНИКА Милк Панч', status: 'active', admin_only: false, archived_at: null};
  const rows = [active, {...active, id:2, admin_only:true}, {...active,id:3,archived_at:'2026-01-01'}, {...active,id:4,status:'phasing_out'},
    {...active,id:5,name:'Клубника МилкПанч П/Ф'}, {...active,id:6,name:'Клубника МилкПанч другой'}, {...active,id:7,status:'coming_soon'}];
  assert.deepEqual(linkedRecipes(ref, rows).map(r => r.id), [1,5]);
});

test('five technique lessons remain searchable with their original levels and recipes', () => {
  const cases = [
    ['shake-technique', 'Base', 'Личи Физ'],
    ['stir-technique', 'Base', 'Негрони'],
    ['build-technique', 'Base', 'Мохито'],
    ['hard-shake', 'Professional', 'Арбузная маргарита'],
    ['fine-strain', 'Professional', 'Арбузная маргарита'],
  ];
  for (const [id, level, recipe] of cases) {
    const lesson = articles.find(item => item.id === id);
    assert.ok(lesson);
    assert.equal(lesson.level, level);
    assert.equal(lesson.category, 'basics');
    assert.ok(lesson.recipes.some(ref => ref.title === recipe));
    assert.ok(searchArticles(recipe, 'basics', level).includes(lesson));
  }
});

test('all 35 lessons have two distinct educational images, three visual cues and four workflow steps', () => {
  const lessons = articles.filter(article => !article.id.startsWith('history-'));
  assert.equal(lessons.length, 35);
  for (const article of lessons) {
    assert.ok(article.visual, article.id);
    assert.ok(article.visual.detail, article.id);
    assert.notEqual(article.visual.image, article.visual.detail.image, article.id);
    assert.equal(article.visual.cards.length, 3, article.id);
    assert.equal(article.visual.flow.length, 4, article.id);
    assert.ok(article.visual.cards.every(item => item.label && item.value && item.detail));
  }
  for (const id of ['jigger-accuracy','citrus-aromas','tea-cordials','glass-garnish','hot-bar']) {
    assert.ok(articles.some(article => article.id === id && article.recipes.length >= 3));
  }
});

test('five new production lessons include real TTK examples and are searchable', () => {
  for (const [id, title] of [
    ['milk-texture','Латте/Латте на альтернативном молоке'],
    ['syrup-control','Сироп медовы п\\ф'],
    ['fruit-puree','Клубничное пюре п\\ф'],
    ['cold-coffee','Эспрессо-тоник'],
    ['matcha-service','Матча - латте/латте на альтернативном молоке'],
  ]) {
    const lesson = articles.find(item => item.id === id);
    assert.ok(lesson);
    assert.ok(lesson.recipes.some(ref => ref.title === title));
    assert.ok(searchArticles(title).includes(lesson));
  }
});

test('wine and ice lessons offer distinct topics, TTK examples, and search', () => {
  for (const [id, category, query] of [
    ['wine-styles','wine','сорт'],
    ['wine-pairing','wine','соус'],
    ['wine-service','wine','игристое'],
    ['ice-quality','standards','лед'],
    ['ice-dilution-lab','lab','разбавление'],
  ]) {
    const lesson = articles.find(item => item.id === id);
    assert.ok(lesson);
    assert.equal(lesson.category, category);
    assert.ok(lesson.recipes.length >= 3);
    assert.ok(searchArticles(query, category).includes(lesson));
  }
});

test('cocktail histories and Negroni have individual bundled canonical JPEGs', () => {
  const cases = [
    ['history-mai-tai', 'classic-mai-tai'],
    ['history-mojito', 'classic-mojito'],
    ['history-pina-colada', 'classic-pina-colada'],
    ['history-singapore', 'classic-singapore-sling'],
    ['history-aperol', 'classic-aperol-spritz'],
    ['history-paloma', 'classic-paloma'],
    ['negroni', 'classic-negroni'],
    ['history-margarita', 'classic-margarita'],
    ['history-daiquiri', 'classic-daiquiri'],
    ['history-moscow-mule', 'classic-moscow-mule'],
    ['history-white-russian', 'classic-white-russian'],
    ['history-el-presidente', 'classic-el-presidente'],
    ['history-gin-basil-smash', 'classic-gin-basil-smash'],
    ['history-cuba-libre', 'classic-cuba-libre'],
    ['history-bloody-mary', 'classic-bloody-mary'],
    ['history-sangria', 'classic-sangria'],
    ['history-campari-spritz', 'classic-campari-spritz'],
  ];
  const photos = readFileSync(new URL('../src/components/encyclopedia-lesson-visual.tsx', import.meta.url), 'utf8');
  const hashes = new Set();
  for (const [id, image] of cases) {
    const article = articles.find(item => item.id === id);
    assert.ok(article, id);
    assert.equal(article.visual.image, image, id);
    assert.ok(article.visual.caption.length > 30, id);
    assert.equal(article.visual.cards.length, 3, id);
    assert.equal(article.visual.flow.length, 4, id);
    const bytes = readFileSync(new URL('../assets/encyclopedia/lessons/' + image + '.jpg', import.meta.url));
    assert.deepEqual([...bytes.subarray(0, 3)], [255, 216, 255], id);
    assert.ok(bytes.length > 10000 && bytes.length < 350000, id);
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.ok(!hashes.has(hash), id);
    hashes.add(hash);
    assert.ok(photos.includes("require('../../assets/encyclopedia/lessons/" + image + ".jpg')"), id);
  }
  assert.match(articles.find(item => item.id === 'history-paloma').visual.caption, /прототип/);
  assert.match(articles.find(item => item.id === 'history-singapore').visual.caption, /прототип/);
});

test('ten new histories preserve Base level, exact TTK references, and archived access rules', () => {
  const cases = [
    ['history-margarita', 'Арбузная маргарита', true],
    ['history-daiquiri', 'Дынный дайкири', true],
    ['history-moscow-mule', 'Московский мул', true],
    ['history-white-russian', 'Белый Русский', true],
    ['history-el-presidente', 'Эль президенте', true],
    ['history-gin-basil-smash', 'Джин Бейзил Смэш', true],
    ['history-cuba-libre', 'Ром-кола', false],
    ['history-bloody-mary', 'КЕТЧАП мэри BBQ', false],
    ['history-sangria', 'Сангрия', true],
    ['history-campari-spritz', 'Кампари Спритц', false],
  ];
  assert.equal(articles.length, 51);
  assert.equal(articles.filter(a => a.id.startsWith('history-')).length, 16);
  for (const [id, name, archived] of cases) {
    const lesson = articles.find(a => a.id === id);
    assert.ok(lesson, id);
    assert.equal(lesson.level, 'Base');
    assert.equal(lesson.category, 'cocktails');
    assert.ok(searchArticles(name, 'cocktails', 'Base').includes(lesson));
    const ref = lesson.recipes.find(r => r.title === name);
    assert.ok(ref);
    const row = { id: 1, name, status: 'active', admin_only: archived, archived_at: archived ? '2026-11-26' : null };
    assert.deepEqual(linkedRecipes(ref, [row]), archived ? [] : [row], id);
  }
  const sangria = articles.find(a => a.id === 'history-sangria');
  assert.equal(sangria.visual.detail.image, 'classic-sangria-pitcher');
  const bytes = readFileSync(new URL('../assets/encyclopedia/lessons/classic-sangria-pitcher.jpg', import.meta.url));
  assert.deepEqual([...bytes.subarray(0, 3)], [255, 216, 255]);
});

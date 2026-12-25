import assert from 'node:assert/strict';
import test from 'node:test';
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


test('illustrated library lessons have unique images, useful cards, sources and workflow', () => {
  const lessons = articles.filter(article => article.visual);
  assert.equal(lessons.length, 8);
  assert.equal(new Set(lessons.map(article => article.visual.image)).size, 8);
  for (const article of lessons) {
    assert.ok(article.sourceNote.includes('стр.'));
    assert.ok(article.visual.caption && article.visual.cards.length === 3);
    assert.ok(article.visual.flow.length === 4);
    assert.ok(article.sections.length >= 6 && article.recipes.length >= 3 || article.id === 'milk-punch');
  }
  assert.ok(searchArticles('аперитив').some(article => article.id === 'aperitif-culture'));
  assert.ok(searchArticles('танины').some(article => article.id === 'wine-sensory'));
});

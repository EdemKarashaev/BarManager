import assert from 'node:assert/strict';
import test from 'node:test';
import { articles, categories, linkedRecipes, searchArticles } from '../src/lib/encyclopedia.ts';

test('every category has useful lessons, an attributable source, quiz and practice', () => {
  assert.equal(new Set(articles.map(a => a.id)).size, articles.length);
  for (const category of categories) assert.ok(articles.some(a => a.category === category.id));
  for (const article of articles) {
    assert.ok(article.source.url.startsWith('https://'));
    assert.ok(article.quiz.options[article.quiz.correct]);
    assert.ok(article.sections.length >= 2 && article.practice && article.errors.length && article.recipes.length);
  }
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

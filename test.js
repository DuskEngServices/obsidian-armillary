// Self-check for the graph model, layout and projection math: node test.js
const assert = require('assert');
const Module = require('module');
const load = Module._load;
Module._load = (r, ...a) => (r === 'obsidian' ? { Plugin: class {}, ItemView: class {} } : load(r, ...a));
const { step, project, unproject, buildGraph, compileQuery, colorKey, keyColor, DEFAULTS } = require('./main.js');

/* ---------- query parsing ---------- */

const n = (name, path, tags = []) => ({ name, path, tags });
assert.ok(compileQuery('')(n('anything', 'a.md')), 'empty query should match everything');
assert.ok(compileQuery('foo')(n('foo bar', 'x/foo bar.md')));
assert.ok(!compileQuery('-foo')(n('foo bar', 'x/foo bar.md')), 'negation ignored');
assert.ok(compileQuery('path:notes')(n('c', 'notes/c.md')));
assert.ok(!compileQuery('file:notes')(n('c', 'notes/c.md')), 'file: must not match the folder');
assert.ok(compileQuery('tag:#proj')(n('a', 'a.md', ['proj/x'])));
assert.ok(compileQuery('"two words"')(n('two words', 'two words.md')), 'quoted phrase');
assert.ok(!compileQuery('foo -bar')(n('foo bar', 'foo bar.md')), 'terms must AND together');

/* ---------- graph building / filters ---------- */

const data = {
  resolved: {
    'a.md': { 'b.md': 1, 'img.png': 1 },
    'b.md': { 'a.md': 1 },
    'lonely.md': {},
    'notes/c.md': { 'b.md': 1 },
  },
  unresolved: { 'a.md': { ghost: 1 } },
  tags: { 'a.md': ['proj/x'] },
};
const opts = (o) => Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), o);
const ids = (g) => g.nodes.map((x) => x.id).sort();

let g = buildGraph(data, opts({}));
assert.deepStrictEqual(ids(g), ['?ghost', 'a.md', 'b.md', 'lonely.md', 'notes/c.md'], 'default node set');
assert.strictEqual(g.links.length, 3, 'a<->b must collapse to one line');
assert.strictEqual(g.links.find((l) => l.a.id === 'a.md' && l.b.id === 'b.md').both, true, 'bidirectional flag');
assert.strictEqual(g.nodes.find((x) => x.id === 'a.md').deg, 2, 'degree counts each line once');

assert.ok(!ids(buildGraph(data, opts({ showOrphans: false }))).includes('lonely.md'), 'orphans filter');
assert.ok(ids(buildGraph(data, opts({ showAttachments: true }))).includes('img.png'), 'attachments filter');
assert.strictEqual(buildGraph(data, opts({ showAttachments: true })).nodes.find((x) => x.id === 'img.png').kind, 'attachment');
assert.ok(!ids(buildGraph(data, opts({ existingOnly: true }))).includes('?ghost'), 'existing-files-only filter');
assert.ok(ids(buildGraph(data, opts({ showTags: true }))).includes('#proj/x'), 'tags filter');

g = buildGraph(data, opts({ search: 'path:notes' }));
assert.deepStrictEqual(ids(g), ['notes/c.md'], 'search narrows the node set');
assert.strictEqual(g.links.length, 0, 'links to filtered-out nodes must go too');
assert.deepStrictEqual(ids(buildGraph(data, opts({ search: 'tag:proj' }))), ['a.md'], 'tag search');

// a rebuild keeps positions so the layout does not jump
const first = buildGraph(data, opts({}));
first.nodes.find((x) => x.id === 'b.md').x = 123.5;
const again = buildGraph(data, opts({}), new Map(first.nodes.map((x) => [x.id, x])));
assert.strictEqual(again.nodes.find((x) => x.id === 'b.md').x, 123.5, 'rebuild lost node positions');

/* ---------- automatic node colouring ---------- */

const cnode = (o) => Object.assign({ name: 'n', path: 'n.md', tags: [], kind: 'file', deg: 1 }, o);
assert.strictEqual(colorKey(cnode({}), 'none'), null, 'default mode must not colour');
assert.strictEqual(colorKey(cnode({ path: 'Areas/Health/Sleep.md' }), 'folder'), 'Areas/Health');
assert.strictEqual(colorKey(cnode({ path: 'Inbox.md' }), 'folder'), 'Vault root');
assert.strictEqual(colorKey(cnode({ path: null }), 'folder'), null, 'tag/ghost nodes have no folder');
assert.strictEqual(colorKey(cnode({ tags: ['project', 'x'] }), 'tag'), 'project', 'first tag wins');
assert.strictEqual(colorKey(cnode({ kind: 'tag', name: '#idea' }), 'tag'), '#idea', 'a tag node colours as itself');

// same key -> same colour every time; different keys -> different colours
assert.deepStrictEqual(keyColor('Areas/Health', true), keyColor('Areas/Health', true), 'colours must be stable');
assert.notDeepStrictEqual(keyColor('Areas/Health', true), keyColor('Projects', true), 'folders must differ');
for (const c of keyColor('Projects/Helix', true)) assert.ok(c >= 0 && c <= 255, `channel out of range: ${c}`);
assert.notDeepStrictEqual(keyColor('Projects', true), keyColor('Projects', false), 'light theme needs darker nodes');

// link-count buckets ramp cold -> warm, so hubs read hotter than leaves
const cold = keyColor(colorKey(cnode({ deg: 1 }), 'links', 64), true);
const hot = keyColor(colorKey(cnode({ deg: 64 }), 'links', 64), true);
assert.ok(hot[0] > hot[2] && cold[2] > cold[0], `link ramp is backwards: cold=${cold} hot=${hot}`);

/* ---------- layout ---------- */

const pt = (x, y, z) => ({ x, y, z, vx: 0, vy: 0, vz: 0 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// two linked nodes settle near the link distance, from both too-close and too-far starts
for (const start of [[pt(1, 0, 0), pt(2, 0, 0)], [pt(-400, 0, 0), pt(400, 0, 0)]]) {
  const [a, b] = start;
  const links = [{ a, b }];
  let alpha = 1;
  for (let i = 0; i < 4000; i++) { step(start, links, alpha); alpha *= 0.999; }
  assert.ok(Number.isFinite(dist(a, b)), 'layout blew up to NaN/Infinity');
  assert.ok(dist(a, b) > 45 && dist(a, b) < 160, `linked pair settled at ${dist(a, b).toFixed(1)}`);
}

// the link-distance setting actually moves the resting distance
const far = [pt(1, 0, 0), pt(2, 0, 0)];
let alpha = 1;
for (let i = 0; i < 4000; i++) { step(far, [{ a: far[0], b: far[1] }], alpha, opts({ linkDistance: 300 })); alpha *= 0.999; }
assert.ok(dist(far[0], far[1]) > 200, `linkDistance ignored (settled at ${dist(far[0], far[1]).toFixed(1)})`);

// and the top of the slider's range still resolves rather than flying apart
const wide = [pt(1, 0, 0), pt(2, 0, 0)];
alpha = 1;
for (let i = 0; i < 6000; i++) { step(wide, [{ a: wide[0], b: wide[1] }], alpha, opts({ linkDistance: 1200 })); alpha *= 0.999; }
assert.ok(dist(wide[0], wide[1]) > 900 && dist(wide[0], wide[1]) < 1600, `max linkDistance settled at ${dist(wide[0], wide[1]).toFixed(1)}`);

// pinned nodes never move
const pin = [Object.assign(pt(50, 0, 0), { pinned: true }), pt(-50, 0, 0)];
for (let i = 0; i < 200; i++) step(pin, [], 1);
assert.strictEqual(pin[0].x, 50, 'pinned node drifted');

// coincident unlinked nodes must separate, not divide by zero
const same = [pt(0, 0, 0), pt(0, 0, 0)];
for (let i = 0; i < 200; i++) step(same, [], 1);
assert.ok(dist(same[0], same[1]) > 1, 'coincident nodes never separated');

/* ---------- camera ---------- */

const cam = { yaw: 0.4, pitch: -0.3, dist: 900, focal: 700, cx: 100, cy: 50 };
const o = project(pt(0, 0, 0), cam);
assert.ok(Math.abs(o.sx - 100) < 1e-9 && Math.abs(o.sy - 50) < 1e-9, 'origin off-centre');
assert.ok(project(pt(0, 0, 0), { ...cam, yaw: 0, pitch: 0, dist: 1800 }).scale < o.scale, 'no perspective');
assert.strictEqual(project(pt(0, 0, 0), { ...cam, yaw: 0, pitch: 0, dist: 0 }), null, 'behind camera not culled');

// dragging a node by (dx,dy) on screen must move it exactly that far on screen
const node = pt(70, -30, 45);
const p0 = project(node, cam);
const d = unproject(25, -12, cam, p0.scale);
const p1 = project({ x: node.x + d.x, y: node.y + d.y, z: node.z + d.z }, cam);
assert.ok(Math.abs(p1.sx - p0.sx - 25) < 1e-6 && Math.abs(p1.sy - p0.sy + 12) < 1e-6, 'node drag does not track the pointer');

console.log('ok');

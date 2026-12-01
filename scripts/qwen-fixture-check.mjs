import assert from 'assert';

export function checkFixture(before, after) {
  // Check for duplicate-branch, duplicate-arrow, and questions-frame
  assert.ok(after.some(e => e.id === 'duplicate-branch'), 'duplicate-branch should exist');
  assert.ok(after.some(e => e.id === 'duplicate-arrow'), 'duplicate-arrow should exist');
  assert.ok(after.some(e => e.id === 'questions-frame'), 'questions-frame should exist');

  // Check if duplicates.y increased by 100
  const duplicateBranch = before.find(e => e.id === 'duplicates');
  const duplicateBranchAfter = after.find(e => e.id === 'duplicates');
  assert.strictEqual(duplicateBranchAfter.y - duplicateBranch.y, 100, 'duplicate-branch.y should increase by 100');

  // Check geometry preservation for sku, range, preview, confirm, result
  const geometries = ['sku', 'range', 'preview', 'confirm', 'result'];
  geometries.forEach(geo => {
    const geoBefore = before.find(e => e.id === geo);
    const geoAfter = after.find(e => e.id === geo);
    assert.strictEqual(geoAfter.x, geoBefore.x, `${geo} x coordinate should remain consistent`);
    assert.strictEqual(geoAfter.y, geoBefore.y, `${geo} y coordinate should remain consistent`);
    assert.strictEqual(geoAfter.width, geoBefore.width, `${geo} width should remain consistent`);
    assert.strictEqual(geoAfter.height, geoBefore.height, `${geo} height should remain consistent`);
  });

  // Check arrow startBinding and endBinding reference existing IDs
  after.filter(e => e.type === 'arrow').forEach(arrow => {
    assert.ok(after.some(e => e.id === arrow.startBinding.elementId), 'Arrow startBinding should reference an existing ID');
    assert.ok(after.some(e => e.id === arrow.endBinding.elementId), 'Arrow endBinding should reference an existing ID');
  });

  // Check retry-note and partial-note have frameId questions-frame
  assert.strictEqual(after.find(e => e.id === 'retry-note').frameId, 'questions-frame', 'retry-note should have frameId questions-frame');
  assert.strictEqual(after.find(e => e.id === 'partial-note').frameId, 'questions-frame', 'partial-note should have frameId questions-frame');
}
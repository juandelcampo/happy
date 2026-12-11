// El susurro, lejos de la piedra (audio/stoneWhisper.ts): cuándo se oye.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { whisperLevel } from '../src/audio/stoneWhisper.ts';

test('el susurro: solo lejos, de espaldas a la piedra; mirándola, se calla', () => {
  assert.equal(whisperLevel(0.4, -1), 0);
  assert.equal(whisperLevel(1, -1), 1);
  assert.equal(whisperLevel(1, 1), 0);
  assert.ok(whisperLevel(0.7, -1) > 0 && whisperLevel(0.7, -1) < 1);
  assert.ok(whisperLevel(1, 0.1) < whisperLevel(1, -0.2));
});

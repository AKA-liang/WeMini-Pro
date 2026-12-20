'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {proof} = require('../../server/mesh.cjs');

const challenge = randomBytes(32).toString('hex');
const output = execFileSync(process.argv[2], [challenge], {encoding: 'utf8'});
const lines = output.trim().split(/\r?\n/);
assert.equal(lines.length, 3);
const [first, repeated, other] = lines.map(line => proof(challenge, line));
assert.equal(first, repeated);
assert.notEqual(first, other);
assert.throws(() => proof(randomBytes(32).toString('hex'), lines[0]), /设备验证失败/);

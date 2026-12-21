'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../assets/pension720-domain.js');

const draw = { round: 10, date: '2026-01-01', group: 3, number: '123456', bonus: '654321' };

test('checks first and second prize with the group distinction', () => {
  assert.equal(domain.evaluateTicket({ group: 3, number: '123456' }, draw).title, '1등');
  assert.equal(domain.evaluateTicket({ group: 1, number: '123456' }, draw).title, '2등');
});

test('checks the bonus before lower trailing digit ranks', () => {
  assert.equal(domain.evaluateTicket({ group: 1, number: '654321' }, draw).title, '보너스');
  assert.equal(domain.evaluateTicket({ group: 1, number: '993456' }, draw).title, '3등');
});

test('checks trailing digits from third through seventh prize', () => {
  assert.equal(domain.evaluateTicket({ group: 1, number: '993456' }, draw).rank, 3);
  assert.equal(domain.evaluateTicket({ group: 1, number: '993456' }, draw).rank, 3);
  assert.equal(domain.evaluateTicket({ group: 1, number: '993456' }, draw).prize, '100만원');
  assert.equal(domain.evaluateTicket({ group: 1, number: '993455' }, draw).title, '낙첨');
  assert.equal(domain.evaluateTicket({ group: 1, number: '000006' }, { ...draw, number: '555556' }).rank, 7);
});

test('preserves leading zeroes and rejects invalid ticket input', () => {
  assert.deepEqual(domain.normalizeTicket({ group: 2, number: '000001' }), { group: 2, number: '000001' });
  assert.equal(domain.normalizeTicket({ group: 0, number: '000001' }), null);
  assert.equal(domain.normalizeTicket({ group: 2, number: '12345' }), null);
});

test('generates the requested number of unique tickets within the product range', () => {
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const tickets = domain.generateTickets(20, random);
  assert.equal(tickets.length, 20);
  assert.equal(new Set(tickets.map(ticket => `${ticket.group}-${ticket.number}`)).size, 20);
  assert.ok(tickets.every(ticket => ticket.group >= 1 && ticket.group <= 5 && /^\d{6}$/.test(ticket.number)));
});

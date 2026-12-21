(function (root, factory) {
  const domain = factory();
  if (typeof module === 'object' && module.exports) module.exports = domain;
  if (root) root.Pension720Domain = domain;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const prizeRules = {
    1: { rank: 1, title: '1등', prize: '월 700만원 × 20년' },
    2: { rank: 2, title: '2등', prize: '월 100만원 × 10년' },
    bonus: { rank: 'bonus', title: '보너스', prize: '월 100만원 × 10년' },
    3: { rank: 3, title: '3등', prize: '100만원' },
    4: { rank: 4, title: '4등', prize: '10만원' },
    5: { rank: 5, title: '5등', prize: '5만원' },
    6: { rank: 6, title: '6등', prize: '5천원' },
    7: { rank: 7, title: '7등', prize: '1천원' }
  };

  function normalizeTicket(ticket) {
    const group = Number(ticket?.group);
    const rawNumber = String(ticket?.number ?? '').trim();
    if (!Number.isInteger(group) || group < 1 || group > 5 || !/^\d{6}$/.test(rawNumber)) {
      return null;
    }
    return { group, number: rawNumber };
  }

  function evaluateTicket(ticket, draw) {
    const normalized = normalizeTicket(ticket);
    if (!normalized || !draw || !/^\d{6}$/.test(String(draw.number ?? '')) ||
        !/^\d{6}$/.test(String(draw.bonus ?? ''))) {
      return { won: false, invalid: true, title: '번호를 확인해 주세요', prize: '' };
    }

    let rule = null;
    if (normalized.number === draw.number) {
      rule = normalized.group === Number(draw.group) ? prizeRules[1] : prizeRules[2];
    } else if (normalized.number === draw.bonus) {
      rule = prizeRules.bonus;
    } else {
      let matchedDigits = 0;
      for (let index = 1; index <= 5; index += 1) {
        if (normalized.number.slice(-index) !== draw.number.slice(-index)) break;
        matchedDigits = index;
      }
      if (matchedDigits >= 1) rule = prizeRules[8 - matchedDigits];
    }

    if (!rule) return { won: false, invalid: false, title: '낙첨', prize: '' };
    return { won: true, invalid: false, ...rule };
  }

  function generateTickets(count, random = Math.random) {
    const total = Math.min(20, Math.max(1, Number.parseInt(count, 10) || 1));
    const tickets = [];
    const seen = new Set();
    while (tickets.length < total) {
      const group = Math.floor(random() * 5) + 1;
      const number = String(Math.floor(random() * 1000000)).padStart(6, '0');
      const key = `${group}-${number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tickets.push({ group, number });
    }
    return tickets;
  }

  return { prizeRules, normalizeTicket, evaluateTicket, generateTickets };
});

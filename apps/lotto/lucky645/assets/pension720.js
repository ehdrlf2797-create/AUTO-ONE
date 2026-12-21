(function () {
  'use strict';

  const domain = window.Pension720Domain;
  const state = { draws: [], generated: [], tickets: [] };
  const storageKey = 'lucky645:pension720:tickets:v1';
  const $ = id => document.getElementById(id);

  function loadTickets() {
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(parsed)
        ? parsed.filter(item => domain.normalizeTicket(item)).map(item => ({
            id: String(item.id || `${item.group}-${item.number}`),
            group: Number(item.group),
            number: String(item.number)
          }))
        : [];
    } catch {
      return [];
    }
  }

  function saveTickets() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state.tickets));
    } catch {
      setStatus('브라우저 저장 공간을 사용할 수 없습니다.', 'error');
    }
  }

  function setStatus(message, stateName = '') {
    const node = $('dataStatus');
    node.textContent = message;
    if (stateName) node.dataset.state = stateName;
    else delete node.dataset.state;
  }

  function formatDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '날짜 확인 불가';
    const [year, month, day] = value.split('-');
    return `${year}년 ${Number(month)}월 ${Number(day)}일`;
  }

  function selectedDraw() {
    const round = Number($('historyRound').value);
    return state.draws.find(draw => draw.round === round) || state.draws[state.draws.length - 1] || null;
  }

  function updateLatest(draw) {
    if (!draw) return;
    $('latestRound').textContent = `${draw.round}회`;
    $('latestGroup').textContent = `${draw.group}조`;
    $('latestNumber').textContent = draw.number;
    $('latestDate').textContent = formatDate(draw.date);
    $('latestBonus').textContent = draw.bonus;
  }

  function renderHistory() {
    const select = $('historyRound');
    const current = Number(select.value);
    select.innerHTML = [...state.draws].reverse().map(draw =>
      `<option value="${draw.round}">${draw.round}회 · ${formatDate(draw.date)}</option>`
    ).join('');
    if (state.draws.some(draw => draw.round === current)) select.value = String(current);

    const recent = [...state.draws].reverse().slice(0, 16);
    $('historyList').classList.toggle('empty', recent.length === 0);
    $('historyList').innerHTML = recent.length
      ? recent.map(draw => `<div class="history-row">
          <span class="history-round">${draw.round}회</span>
          <span class="history-number">${draw.group}조 ${draw.number}</span>
          <span class="history-date">${formatDate(draw.date)}<br>보너스 ${draw.bonus}</span>
          <button class="history-select" type="button" data-round="${draw.round}" aria-label="${draw.round}회 번호 확인">번호 확인</button>
        </div>`).join('')
      : '공식 회차 자료가 없습니다.';
    $('historyCount').textContent = `${state.draws.length}회`;
  }

  function showResult(result) {
    const node = $('checkResult');
    node.classList.remove('won', 'lost');
    if (!result || result.invalid) {
      node.textContent = '조와 6자리 번호를 확인해 주세요.';
      return;
    }
    node.classList.add(result.won ? 'won' : 'lost');
    node.innerHTML = result.won
      ? `<strong>${result.title}</strong><span>${result.prize} 당첨</span>`
      : '낙첨 · 입력한 번호와 해당 회차의 당첨 조건이 일치하지 않습니다.';
  }

  function renderSaved() {
    const draw = selectedDraw();
    $('savedCount').textContent = `${state.tickets.length}개`;
    const list = $('savedTickets');
    list.classList.toggle('empty', state.tickets.length === 0);
    if (state.tickets.length === 0) {
      list.textContent = '저장한 번호가 없습니다.';
      return;
    }
    list.innerHTML = state.tickets.map(ticket => {
      const result = draw ? domain.evaluateTicket(ticket, draw) : null;
      const status = result?.won ? `${result.title} · ${result.prize}` : draw ? '낙첨' : '회차 확인 중';
      return `<div class="saved-row">
        <span class="ticket-label">${ticket.group}조</span>
        <strong class="ticket-digits">${ticket.number}</strong>
        <span class="ticket-result">${draw ? `${draw.round}회 · ${status}` : status}</span>
        <button class="delete-ticket" type="button" data-id="${encodeURIComponent(ticket.id)}" aria-label="${ticket.group}조 ${ticket.number} 삭제">삭제</button>
      </div>`;
    }).join('');
  }

  function renderGenerated() {
    const list = $('generatedTickets');
    list.classList.toggle('empty', state.generated.length === 0);
    if (!state.generated.length) {
      list.textContent = '생성한 조합이 여기에 표시됩니다.';
      $('saveGeneratedTickets').disabled = true;
      return;
    }
    list.innerHTML = state.generated.map((ticket, index) => `<div class="ticket-row">
      <span class="ticket-label">${index + 1}. ${ticket.group}조</span>
      <strong class="ticket-digits">${ticket.number}</strong>
      <span class="ticket-result">무작위 조합</span>
    </div>`).join('');
    $('saveGeneratedTickets').disabled = false;
  }

  function addTickets(tickets) {
    const existing = new Set(state.tickets.map(ticket => `${ticket.group}-${ticket.number}`));
    let added = 0;
    for (const ticket of tickets) {
      const normalized = domain.normalizeTicket(ticket);
      if (!normalized) continue;
      const key = `${normalized.group}-${normalized.number}`;
      if (existing.has(key)) continue;
      existing.add(key);
      state.tickets.unshift({
        id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        ...normalized
      });
      added += 1;
    }
    saveTickets();
    renderSaved();
    $('savedCount').textContent = added
      ? `${state.tickets.length}개 · ${added}개 추가됨`
      : `${state.tickets.length}개 · 이미 저장됨`;
  }

  async function loadDraws() {
    setStatus('공식 데이터 확인 중');
    $('refreshButton').disabled = true;
    try {
      const response = await fetch('/api/pension720?type=all', {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || '공식 자료를 불러오지 못했습니다.');
      if (!Array.isArray(payload) || payload.length === 0) throw new Error('공식 회차 자료가 비어 있습니다.');
      state.draws = payload;
      const latest = state.draws[state.draws.length - 1];
      updateLatest(latest);
      renderHistory();
      renderSaved();
      const stale = response.headers.get('x-pension720-stale') === 'true';
      setStatus(stale ? '공식 연결 지연 · 저장 자료 표시 중' : `공식 데이터 연결 · ${state.draws.length}회`, stale ? '' : 'ok');
      if (stale) $('checkResult').textContent = '공식 연결이 지연되어 마지막 확인 자료를 표시합니다.';
      else if ($('checkResult').textContent.includes('회차 데이터를 불러오면')) {
        $('checkResult').textContent = '조와 6자리 번호를 입력하고 당첨 결과를 확인하세요.';
      }
    } catch (error) {
      setStatus('공식 데이터 연결 실패', 'error');
      $('checkResult').textContent = error.message || '공식 회차 자료를 확인할 수 없습니다.';
      $('historyList').textContent = '공식 회차 자료를 불러오지 못했습니다. 새로고침을 눌러 다시 시도하세요.';
    } finally {
      $('refreshButton').disabled = false;
    }
  }

  $('checkerForm').addEventListener('submit', event => {
    event.preventDefault();
    const draw = selectedDraw();
    const ticket = { group: $('ticketGroup').value, number: $('ticketNumber').value.trim() };
    if (!draw) {
      showResult({ invalid: true });
      return;
    }
    if (!/^\d{6}$/.test(ticket.number)) {
      showResult({ invalid: true });
      return;
    }
    state.lastManualTicket = { group: Number(ticket.group), number: ticket.number };
    $('saveManualTicket').disabled = false;
    showResult(domain.evaluateTicket(ticket, draw));
  });

  $('saveManualTicket').addEventListener('click', () => {
    if (state.lastManualTicket) addTickets([state.lastManualTicket]);
  });

  $('generateButton').addEventListener('click', () => {
    state.generated = domain.generateTickets($('ticketCount').value);
    renderGenerated();
  });

  $('saveGeneratedTickets').addEventListener('click', () => addTickets(state.generated));

  $('historyRound').addEventListener('change', () => {
    const draw = selectedDraw();
    if (draw) showResult(domain.evaluateTicket({
      group: $('ticketGroup').value,
      number: $('ticketNumber').value.trim()
    }, draw));
    renderSaved();
  });

  $('historyList').addEventListener('click', event => {
    const button = event.target.closest('[data-round]');
    if (!button) return;
    $('historyRound').value = button.dataset.round;
    $('historyRound').dispatchEvent(new Event('change'));
    $('ticketNumber').focus();
  });

  $('savedTickets').addEventListener('click', event => {
    const button = event.target.closest('[data-id]');
    if (!button) return;
    const id = decodeURIComponent(button.dataset.id);
    state.tickets = state.tickets.filter(ticket => ticket.id !== id);
    saveTickets();
    renderSaved();
  });

  $('refreshButton').addEventListener('click', loadDraws);
  state.tickets = loadTickets();
  renderGenerated();
  renderSaved();
  loadDraws();
})();

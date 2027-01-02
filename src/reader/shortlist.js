import { addCandidate, clearCandidates, compareShortlist, createShortlist, pinBaseline, removeCandidate } from '../shortlist/model.js';
import { comparisonQuery, readComparison, readHandoff } from '../shortlist/link.js';
import { initQuotes } from './shortlist-quotes.js';

const statusLabel = { met: 'Met', unmet: 'Unmet', unverified: 'Unverified' };
const fitLabel = {
  met: 'Meets must-haves',
  unmet: 'Has an unmet must-have',
  unverified: 'Fit unverified',
};
const priorityLabel = { required: 'Must-have', optional: 'Preference' };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function conditionLabel(candidate) {
  if (candidate.condition === 'new') return 'New';
  return candidate.seller?.unitId ? `Open box · Unit ${candidate.seller.unitId}` : 'Open box';
}

function candidateName({ candidate, hardware }) {
  return candidate.condition === 'open-box' ? `${hardware.name} (${conditionLabel(candidate)})` : hardware.name;
}

function renderCandidate(entry, isBaseline, photos) {
  const { candidate, hardware, fit } = entry;
  const name = escapeHtml(candidateName(entry));
  const id = escapeHtml(candidate.id);
  const condition = escapeHtml(conditionLabel(candidate));
  // Never imply that a catalog photo documents an individual open-box unit.
  const src = candidate.condition === 'new' && photos?.[hardware.id];
  const photo = src === '/photos/' + hardware.id + '.webp' && /^[a-z0-9-]+$/.test(hardware.id)
    ? `<img class="shortlist-photo" src="${src}" alt="">` : '';
  return `<th scope="col"${isBaseline ? ' class="shortlist-baseline"' : ''}>
    <span class="shortlist-column-role">${isBaseline ? 'Baseline' : 'Candidate'}</span>
    ${photo}<strong class="shortlist-candidate-name" tabindex="-1" data-candidate-label="${id}">${escapeHtml(hardware.name)}</strong>
    <span class="shortlist-part-number">${escapeHtml(hardware.partNumber)}</span>
    <span class="shortlist-condition">${condition}</span>
    <span class="shortlist-fit" data-fit="${fit}">${fitLabel[fit]}</span>
    <div class="shortlist-candidate-actions">
      ${isBaseline ? '' : `<button type="button" class="shortlist-text-button" data-action="pin" data-id="${id}" aria-label="Pin ${name} as baseline">Pin baseline</button>`}
      <button type="button" class="shortlist-text-button" data-action="remove" data-id="${id}" aria-label="Remove ${name}">Remove</button>
    </div>
  </th>`;
}

function renderCell(cell, name, requirement, compact) {
  const status = statusLabel[cell.status];
  const label = `${requirement.label} for ${name} — ${status}: ${cell.value}`;
  const evidenceAttributes = compact
    ? ' aria-expanded="false"'
    : ' aria-haspopup="dialog"';
  return `<td><button type="button" class="shortlist-fact" data-action="evidence" data-id="${escapeHtml(cell.candidateId)}"
      data-requirement="${escapeHtml(requirement.id)}" aria-label="${escapeHtml(label)}"${evidenceAttributes}>
    <span class="shortlist-status-tag" data-status="${cell.status}">${status}</span>
    <span class="shortlist-fact-value">${escapeHtml(cell.value)}</span>
    ${cell.status === 'unmet' && cell.reason !== cell.value ? `<span class="shortlist-fact-reason">${escapeHtml(cell.reason)}</span>` : ''}
  </button></td>`;
}

function renderRow(label, cells, compact, width) {
  if (compact) {
    return `<tbody><tr class="shortlist-row-label"><th scope="rowgroup" colspan="${width}">${label}</th></tr>
      <tr>${cells}</tr></tbody>`;
  }
  return `<tbody><tr><th scope="row">${label}</th>${cells}</tr></tbody>`;
}

function renderList(items) {
  if (!items.length) return 'None listed';
  return `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function renderIdentityRows(candidates, compact, onlyDifferences) {
  const rows = [
    ['Configuration', ({ hardware }) => escapeHtml(hardware.configuration)],
    ['Included items', ({ hardware }) => renderList(hardware.includedItems)],
    ['Required accessories', ({ candidate }) => renderList(candidate.requiredAccessories.map(({ name, note }) => note ? `${name} — ${note}` : name))],
  ];
  if (candidates.some(({ candidate }) => candidate.seller)) {
    rows.push(['Example seller', ({ candidate }) => candidate.seller
      ? escapeHtml(`${candidate.seller.name} · Store ${candidate.seller.storeId}`)
      : 'Unspecified']);
  }
  return rows.map(([label, value]) => {
    const values = candidates.map(value);
    if (onlyDifferences && values.length > 1 && values.every(item => item === values[0])) return '';
    return renderRow(label, values.map(item => `<td class="shortlist-spec">${item}</td>`).join(''), compact, candidates.length);
  }).join('');
}

export function renderComparison(comparison, { compact = false, onlyDifferences = false, photos } = {}) {
  if (comparison.state === 'empty') {
    return `<div class="shortlist-empty">
      <h3>Your shortlist is empty</h3>
      <p>Add configurations to start a comparison.</p>
    </div>`;
  }
  const { candidates, rows } = comparison;
  const names = new Map(candidates.map(entry => [entry.candidate.id, candidateName(entry)]));
  const headers = candidates.map(entry => renderCandidate(entry, entry.candidate.id === comparison.baselineCandidateId, photos));
  const requirementRows = rows.map(({ requirement, cells }) => {
    const label = `${escapeHtml(requirement.label)} <span class="shortlist-priority">${priorityLabel[requirement.priority]}</span>`;
    const cellsHtml = cells.map(cell => renderCell(cell, names.get(cell.candidateId), requirement, compact)).join('');
    return renderRow(label, cellsHtml, compact, candidates.length);
  }).join('');
  const noRequirements = rows.length ? '' : `<p class="shortlist-no-rows">${onlyDifferences
    ? 'No differences in the selected requirements.'
    : 'Choose requirements to compare their evidence.'}</p>`;
  const isFullWidth = candidates.length > 3 && !compact;

  return `${noRequirements}<div class="shortlist-scroll"${isFullWidth ? ' role="region" aria-label="Scrollable comparison" tabindex="0"' : ''}>
    <table class="shortlist-table${compact ? ' shortlist-table-compact' : ''}${isFullWidth ? ' shortlist-table-wide' : ''}">
      <caption class="shortlist-visually-hidden">Shortlisted configurations and requirements</caption>
      <thead><tr>${compact ? '' : '<th scope="col" class="shortlist-legend">Feature<span>Select a fact to view its evidence.</span></th>'}${headers.join('')}</tr></thead>
      ${requirementRows}
      ${renderIdentityRows(candidates, compact, onlyDifferences)}
    </table>
  </div>`;
}

const formatEvidenceDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function renderEvidence({ requirement, cell, name }) {
  const { evidence } = cell;
  return `<p class="shortlist-evidence-candidate">${escapeHtml(name)}</p>
    <h3>${escapeHtml(requirement.label)}</h3>
    <span class="shortlist-status-tag" data-status="${cell.status}">${statusLabel[cell.status]}</span>
    <p class="shortlist-evidence-value">${escapeHtml(cell.value)}</p>
    ${cell.reason && cell.reason !== cell.value ? `<p>${escapeHtml(cell.reason)}</p>` : ''}
    <dl class="shortlist-source">
      <div><dt>Source</dt><dd>${evidence ? escapeHtml(evidence.label) : 'No source on record'}</dd></div>
      ${evidence ? `<div><dt>Observed (UTC)</dt><dd><time datetime="${escapeHtml(evidence.observedAt)}">${formatEvidenceDate.format(new Date(evidence.observedAt))}</time></dd></div>` : ''}
    </dl>
    ${evidence?.note ? `<p>${escapeHtml(evidence.note)}</p>` : ''}
    ${evidence?.url ? `<p class="shortlist-source-address">${escapeHtml(evidence.url)}</p>` : ''}
    ${cell.question ? `<p class="shortlist-evidence-question"><strong>What to check</strong><br>${escapeHtml(cell.question)}</p>` : ''}`;
}

function renderRequirements(requirements, selected) {
  return requirements.map(({ id, label, priority }) => `<label class="shortlist-choice">
    <input type="checkbox" data-required-row value="${escapeHtml(id)}"${selected.has(id) ? ' checked' : ''}>
    <span>${escapeHtml(label)}<small>${priorityLabel[priority]}</small></span>
  </label>`).join('');
}

function renderAddList(entries, live) {
  return `<form id="shortlist-add-form">
    <fieldset>
      <legend>${live ? 'Choose a configuration' : 'Choose from this example'}</legend>
      ${entries.map(entry => {
        const { candidate, hardware } = entry;
        return `<label class="shortlist-choice shortlist-add-choice">
          <input type="checkbox" name="candidate" value="${escapeHtml(candidate.id)}">
          <span><strong>${escapeHtml(hardware.name)}</strong>
            <small>${escapeHtml(`${hardware.partNumber} · ${hardware.configuration} · ${conditionLabel(candidate)}`)}</small>
          </span>
        </label>`;
      }).join('')}
    </fieldset>
    <button class="action action-check" type="submit" disabled>Add selected</button>
  </form>`;
}

function initShortlist(root, shortlistExamples, live) {
  const compact = window.matchMedia('(max-width: 47.99rem)');
  const workspace = root.querySelector('#shortlist-workspace');
  const heading = root.querySelector('#shortlist-compare-title');
  const content = root.querySelector('#shortlist-comparison-content');
  const requirements = root.querySelector('#shortlist-requirements');
  const differences = root.querySelector('#shortlist-differences');
  const add = root.querySelector('[data-action="open-add"]');
  const clear = root.querySelector('[data-action="clear"]');
  const share = root.querySelector('[data-action="share"]');
  const linkNote = root.querySelector('#shortlist-link-note');
  const peer = root.querySelector('#shortlist-peer');
  const peerWrap = root.querySelector('#shortlist-peer-wrap');
  const status = root.querySelector('#shortlist-status');
  const dialog = root.querySelector('#shortlist-dialog');
  const dialogTitle = root.querySelector('#shortlist-dialog-title');
  const dialogContent = root.querySelector('#shortlist-dialog-content');
  const dialogClose = root.querySelector('[data-action="close-dialog"]');
  const examples = root.querySelectorAll('[data-example]');
  const decisions = new Map();
  const quotes = initQuotes(root.querySelector('#shortlist-quotes'), { stores: live?.stores, live: Boolean(live) });
  const research = live?.initResearch(root.querySelector('#shortlist-research'), quotes, live.stores);

  let view;
  let comparison;
  let dialogTrigger;
  let inlineTrigger;

  function selectExample(id) {
    if (!decisions.has(id)) {
      const example = shortlistExamples.find(example => example.id === id);
      const catalog = example.create();
      const selected = new Set(example.defaultCandidateIds);
      const decision = createShortlist({
        ...catalog, candidates: catalog.candidates.filter(candidate => selected.has(candidate.id)),
      });
      const hardware = new Map(catalog.hardwareGroups.map(group => [group.id, group]));
      const palette = catalog.candidates.map(candidate => ({ candidate, hardware: hardware.get(candidate.hardwareGroupId) }));
      decisions.set(id, {
        example, decision, palette, peerId: null, onlyDifferences: false,
        requirementIds: new Set(decision.requirements.map(requirement => requirement.id)),
      });
    }
    view = decisions.get(id);
    for (const example of examples) example.setAttribute('aria-pressed', String(example.dataset.example === id));
    heading.textContent = view.example.title;
    requirements.innerHTML = renderRequirements(view.decision.requirements, view.requirementIds);
    render();
  }

  // Offer both conditions of the guide's model beside its alternatives, then open its seller check. A quote
  // added from here is for that model too.
  function openFromGuide(handoff) {
    const own = ({ candidate }) => candidate.hardwareGroupId === handoff.cardId;
    for (const { candidate } of availableConfigurations().filter(own)) view.decision = addCandidate(view.decision, candidate);
    const { id } = view.palette.find(entry => own(entry) && entry.candidate.condition === handoff.condition).candidate;
    view.decision = pinBaseline(view.decision, id);
    view.peerId = view.decision.candidates.find(candidate => candidate.hardwareGroupId !== handoff.cardId)?.id ?? null;
    render();
    selectSellers({ candidateId: id, market: handoff.market, intent: handoff.intent });
    research.arrive(handoff);
  }

  function selectSellers(seller) {
    quotes.choose(seller.candidateId);
    research?.choose(seller);
  }

  function openShared({ candidateIds, hiddenRequirementIds, onlyDifferences, peerId, seller }) {
    view.decision = candidateIds.reduce((decision, id) =>
      addCandidate(decision, view.palette.find(entry => entry.candidate.id === id).candidate), clearCandidates(view.decision));
    view.onlyDifferences = onlyDifferences;
    view.peerId = peerId;
    for (const id of hiddenRequirementIds) view.requirementIds.delete(id);
    requirements.innerHTML = renderRequirements(view.decision.requirements, view.requirementIds);
    render();
    selectSellers(seller);
  }

  // Everything in the link is a public catalog ID or a fixed choice. Quotes and results are never read here.
  function shareLink() {
    const { candidates, baselineCandidateId, requirements: all } = view.decision;
    const usualPeer = eligiblePeers()[0]?.candidate.id;
    return window.location.origin + '/shortlist?' + comparisonQuery({
      candidateIds: candidates.map(candidate => candidate.id), baselineCandidateId,
      hiddenRequirementIds: all.map(requirement => requirement.id).filter(id => !view.requirementIds.has(id)),
      onlyDifferences: view.onlyDifferences && candidates.length > 1,
      peerId: view.peerId === usualPeer ? null : view.peerId,
    }, research?.chosen());
  }

  async function copyLink() {
    const link = shareLink();
    linkNote.textContent = '';
    let copied = true;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      copied = false;
    }
    // The comparison changed while the browser was copying, so this link is not the one on the page.
    if (link !== shareLink()) return;
    if (!copied) {
      // No clipboard, or no permission. Show the link, selected, to copy by hand.
      showDialog('Copy this link', `<label>Link to this comparison<input class="shortlist-link" readonly value="${escapeHtml(link)}"></label>`, share);
      dialogContent.querySelector('input').select();
      return;
    }
    linkNote.textContent = 'Link copied. It holds your products and choices, never quotes, a ZIP or results, and opens on a computer running this app.';
  }

  function availableConfigurations() {
    const shown = new Set(view.decision.candidates.map(candidate => candidate.id));
    return view.palette.filter(({ candidate }) => !shown.has(candidate.id));
  }

  function eligiblePeers() {
    const { candidates, baselineCandidateId } = view.decision;
    return view.palette.filter(({ candidate }) => candidate.id !== baselineCandidateId &&
      candidates.some(item => item.id === candidate.id));
  }

  function render() {
    closeInline(false);
    // A link copied before this change no longer matches the page.
    linkNote.textContent = '';
    const { candidates } = view.decision;
    const peers = eligiblePeers();
    const currentPeer = peers.find(({ candidate }) => candidate.id === view.peerId) ?? peers[0];
    view.peerId = currentPeer?.candidate.id ?? null;
    peerWrap.hidden = !compact.matches || !currentPeer;
    if (!peerWrap.hidden) {
      peer.innerHTML = peers.map(entry => `<option value="${escapeHtml(entry.candidate.id)}">
        ${escapeHtml(candidateName(entry))}
      </option>`).join('');
      peer.value = view.peerId;
    }

    const scrollLeft = content.querySelector('.shortlist-scroll')?.scrollLeft ?? 0;
    const candidateIds = compact.matches && currentPeer ? [view.peerId] : undefined;
    comparison = compareShortlist(view.decision, {
      candidateIds, onlyDifferences: view.onlyDifferences, requirementIds: [...view.requirementIds],
    });
    content.innerHTML = renderComparison(comparison, { compact: compact.matches, onlyDifferences: view.onlyDifferences, photos: live?.photos });
    const scroller = content.querySelector('.shortlist-scroll');
    if (scroller) scroller.scrollLeft = scrollLeft;

    add.disabled = availableConfigurations().length === 0;
    clear.disabled = share.disabled = !candidates.length;
    root.querySelector('#shortlist-quote-link').hidden = !candidates.length;
    const selected = new Set(candidates.map(candidate => candidate.id));
    const quoteEntries = view.palette.filter(({ candidate }) => selected.has(candidate.id));
    const moved = quotes.sync(view.example.id, quoteEntries);
    research?.sync(quoteEntries);
    differences.disabled = !peers.length;
    differences.checked = view.onlyDifferences && !differences.disabled;
    return moved;
  }

  function showDialog(title, html, trigger) {
    dialogTrigger = trigger;
    dialogTitle.textContent = title;
    dialogClose.textContent = title === 'Evidence' ? 'Close evidence' : 'Close';
    dialogContent.innerHTML = html;
    dialog.showModal();
  }

  function closeInline(restoreFocus = true) {
    if (!inlineTrigger) return;
    root.querySelector('#shortlist-inline-evidence').remove();
    inlineTrigger.setAttribute('aria-expanded', 'false');
    inlineTrigger.removeAttribute('aria-controls');
    if (restoreFocus) inlineTrigger.focus();
    inlineTrigger = null;
  }

  function openEvidence(trigger) {
    if (trigger === inlineTrigger) {
      closeInline();
      return;
    }
    const row = comparison.rows.find(({ requirement }) => requirement.id === trigger.dataset.requirement);
    const cell = row.cells.find(cell => cell.candidateId === trigger.dataset.id);
    const entry = comparison.candidates.find(({ candidate }) => candidate.id === cell.candidateId);
    const evidence = renderEvidence({ requirement: row.requirement, cell, name: candidateName(entry) });
    if (!compact.matches) {
      showDialog('Evidence', evidence, trigger);
      return;
    }
    closeInline(false);
    trigger.closest('tr').insertAdjacentHTML('afterend', `<tr id="shortlist-inline-evidence">
      <td colspan="${comparison.candidates.length}">
        <section class="shortlist-evidence-inline" aria-labelledby="shortlist-inline-heading">
          <div class="shortlist-dialog-head">
            <h3 id="shortlist-inline-heading">Evidence</h3>
            <button class="action action-retailer" type="button" data-action="close-inline">Close evidence</button>
          </div>
          ${evidence}
        </section>
      </td>
    </tr>`);
    inlineTrigger = trigger;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', 'shortlist-inline-evidence');
    root.querySelector('[data-action="close-inline"]').focus();
  }

  function focusCandidate(id, attribute, fallback) {
    const target = [...content.querySelectorAll(attribute)].find(element =>
      (element.dataset.candidateLabel ?? element.dataset.id) === id);
    (target ?? fallback).focus();
  }

  for (const example of examples) {
    example.disabled = false;
    example.addEventListener('click', () => {
      if (view.example.id === example.dataset.example) return;
      selectExample(example.dataset.example);
      status.textContent = `${example.textContent} loaded.`;
    });
  }

  root.addEventListener('click', event => {
    const trigger = event.target.closest('button[data-action]');
    if (!trigger) return;
    const { action, id } = trigger.dataset;
    if (action === 'share') void copyLink();
    if (action === 'open-add') showDialog('Add configurations', renderAddList(availableConfigurations(), live), trigger);
    if (action === 'close-dialog') dialog.close();
    if (action === 'clear') {
      view.decision = clearCandidates(view.decision);
      view.onlyDifferences = false;
      const { shelved } = render();
      add.focus();
      status.textContent = 'Your shortlist is empty.' + (!shelved ? '' : shelved === 1
        ? ' 1 saved quote is kept in this tab and returns when you add its configuration again.'
        : ` ${shelved} saved quotes are kept in this tab and return when you add their configurations again.`);
    }
    if (action === 'pin') {
      const oldBaseline = view.decision.baselineCandidateId;
      const entry = comparison.candidates.find(({ candidate }) => candidate.id === id);
      view.decision = pinBaseline(view.decision, id);
      view.peerId = oldBaseline;
      render();
      focusCandidate(id, '[data-candidate-label]', add);
      status.textContent = `${candidateName(entry)} pinned as baseline.`;
    }
    if (action === 'remove') {
      const wasBaseline = id === view.decision.baselineCandidateId;
      const entry = comparison.candidates.find(({ candidate }) => candidate.id === id);
      view.decision = removeCandidate(view.decision, id);
      if (!view.decision.candidates.length) view.onlyDifferences = false;
      const { shelved } = render();
      const baseline = comparison.candidates[0];
      const nextFocus = wasBaseline ? baseline : (comparison.candidates[1] ?? baseline);
      focusCandidate(nextFocus?.candidate.id, '[data-action="remove"]', add);
      // Named, because the sentence before may end on the new baseline.
      const kept = !shelved ? '' : shelved === 1
        ? ` The saved quote for ${candidateName(entry)} is kept in this tab and returns if you add that configuration again.`
        : ` The ${shelved} saved quotes for ${candidateName(entry)} are kept in this tab and return if you add that configuration again.`;
      status.textContent = (!baseline ? 'Your shortlist is empty.' :
        `${candidateName(entry)} removed.${wasBaseline ? ` ${candidateName(baseline)} is the new baseline.` : ''}`) + kept;
    }
    if (action === 'evidence') openEvidence(trigger);
    if (action === 'close-inline') closeInline();
  });

  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !inlineTrigger || dialog.open) return;
    event.preventDefault();
    closeInline();
  });

  root.addEventListener('change', event => {
    const input = event.target;
    linkNote.textContent = '';
    if (input === differences) {
      view.onlyDifferences = input.checked;
      render();
      status.textContent = input.checked ? 'Showing differences.' : 'Showing all selected requirements.';
    } else if (input === peer) {
      view.peerId = peer.value;
      render();
    } else if (input.matches('[data-required-row]')) {
      if (input.checked) view.requirementIds.add(input.value);
      else view.requirementIds.delete(input.value);
      render();
    } else if (input.name === 'candidate' && input.form?.id === 'shortlist-add-form') {
      input.form.querySelector('button[type="submit"]').disabled = !input.form.querySelector('input:checked');
    }
  });

  dialogContent.addEventListener('submit', event => {
    const form = event.target;
    if (form.id !== 'shortlist-add-form') return;
    event.preventDefault();
    const ids = new Set(new FormData(form).getAll('candidate'));
    const items = availableConfigurations().filter(({ candidate }) => ids.has(candidate.id));
    if (!items.length) return;
    for (const { candidate } of items) view.decision = addCandidate(view.decision, candidate);
    view.peerId = items[0].candidate.id;
    const { restored } = render();
    dialog.close();
    status.textContent = `${items.length} ${items.length === 1 ? 'configuration' : 'configurations'} added.` +
      (!restored ? '' : ` ${restored} saved ${restored === 1 ? 'quote is' : 'quotes are'} back.`);
  });

  dialog.addEventListener('close', () => {
    // A queued close can arrive after the shopper has reopened the dialog.
    if (dialog.open) return;
    if (dialogTrigger === add && add.disabled) {
      focusCandidate(comparison.candidates[0]?.candidate.id, '[data-candidate-label]', clear);
    } else {
      dialogTrigger?.focus();
    }
    dialogTrigger = null;
    dialogContent.replaceChildren();
  });

  compact.addEventListener('change', () => {
    const active = root.ownerDocument.activeElement;
    let trigger = active;
    if (dialog.open) trigger = dialogTrigger;
    else if (active.dataset.action === 'close-inline') trigger = inlineTrigger;
    const { id, candidateLabel, requirement } = trigger.dataset;
    const activeId = id ?? candidateLabel;
    if (dialog.open && requirement) {
      dialogTrigger = null;
      dialog.close();
    }
    // Keep the focused configuration visible when only one peer fits.
    if (compact.matches && activeId && activeId !== view.decision.baselineCandidateId) view.peerId = activeId;
    render();
    if (requirement) {
      const fact = [...content.querySelectorAll('[data-requirement]')].find(button =>
        button.dataset.id === activeId && button.dataset.requirement === requirement);
      if (fact) return fact.focus();
    }
    if (activeId) focusCandidate(activeId, '[data-candidate-label]', add);
  });

  const catalogs = shortlistExamples.map(({ id, create }) => ({ id, decision: create() }));
  const handoff = live && readHandoff(window.location.search, catalogs);
  const shared = handoff ? null : readComparison(window.location.search, catalogs);
  const opened = handoff || shared;
  selectExample(opened?.groupId ?? shortlistExamples[0].id);
  workspace.hidden = false;
  const notice = root.querySelector('#shortlist-handoff');
  if (opened?.unknown) notice.textContent = 'This link’s product isn’t in the list here. Choose a product group to start.';
  else if (handoff) openFromGuide(handoff);
  else if (shared) openShared(shared);
  if (shared?.partial) notice.textContent = 'Part of this link isn’t available here. Check the products and choices below.';
  notice.hidden = !notice.textContent;
}

const shortlist = typeof document !== 'undefined' ? document.querySelector('[data-shortlist]') : null;
if (shortlist) {
  const catalog = shortlist.querySelector('#reviewed-catalog');
  if (catalog) {
    const { groups, stores, photos } = JSON.parse(catalog.textContent);
    const { initResearch } = await import('./shortlist-live.js');
    initShortlist(shortlist, groups.map(group => ({ ...group, create: () => createShortlist(group.decision) })), { stores, photos, initResearch });
  } else {
    const { shortlistExamples } = await import('../shortlist/examples.js');
    initShortlist(shortlist, shortlistExamples);
  }
}

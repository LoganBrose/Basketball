/**
 * Print view — how a play becomes a PDF.
 *
 * No PDF library. `@media print` plus `window.print()` is "Save as PDF" on a
 * computer and share-to-PDF on a phone, costs nothing to load, and produces
 * real selectable text. A library would only earn its place if print couldn't
 * give a clean result, and it can.
 *
 * The courts are drawn with the same renderers the editor uses, so whatever is
 * on screen — including the lineup names currently on the tokens — is what
 * comes out on the page. The saved play JSON is never touched.
 */

import { courtSize, renderCourt, SVG_NS } from './court.js';
import { safeVideoUrl } from './library.js';
import { dateParts, matchup, playerTitle, statLine, matchupText, SCOUT_SECTIONS, noteLines, splitStarters } from './scout.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/**
 * One frame as a self-contained SVG.
 *
 * @param {Object} frame
 * @param {Object} play
 * @param {{renderToken: Function, renderArrow: Function, renderText: Function}} draw
 */
let markerSeq = 0;

function frameSvg(frame, play, draw) {
  const { w, h } = courtSize(play.courtType);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('class', 'print-court');

  // Each frame carries its own arrowheads under its own id. Reusing `ah` would
  // point at the editor's marker, which is display:none on paper — and a
  // browser draws nothing for a marker inside a hidden subtree.
  const markerId = `ah-print-${++markerSeq}`;
  svg.append(draw.defs(markerId));
  renderCourt(svg, { type: play.courtType, preset: play.preset });

  const content = document.createElementNS(SVG_NS, 'g');
  for (const a of frame.arrows || []) content.append(draw.renderArrow(a, markerId));
  for (const t of frame.tokens || []) content.append(draw.renderToken(t));
  for (const t of frame.texts || []) content.append(draw.renderText(t));
  svg.append(content);

  return svg;
}

/** A play: heading, every frame, then notes. */
export function playSection(play, draw, { startOnNewPage = false } = {}) {
  const section = el('section', 'print-play' + (startOnNewPage ? ' page-break' : ''));

  const head = el('header', 'print-head');
  head.append(el('h1', null, play.name || 'Untitled play'));

  const meta = [play.category, ...(play.tags || [])].filter(Boolean);
  if (meta.length) head.append(el('p', 'print-meta', meta.join(' · ')));
  section.append(head);

  const frames = play.frames || [];
  const grid = el('div', 'print-frames');
  frames.forEach((frame, i) => {
    const box = el('figure', 'print-frame');
    box.append(frameSvg(frame, play, draw));
    box.append(el('figcaption', null, frame.label || `Step ${i + 1}`));
    grid.append(box);
  });
  section.append(grid);

  if (play.notes) {
    const notes = el('div', 'print-notes');
    notes.append(el('h2', null, 'Notes'));
    notes.append(el('p', null, play.notes));
    section.append(notes);
  }

  // The link itself is left off the page: the video plays in the online playbook.
  if (safeVideoUrl(play.youtube)) {
    section.append(el('p', 'print-video', 'Video: watch it in the online playbook.'));
  }

  return section;
}

/** Cover page for a whole playbook: name, description, numbered contents. */
export function coverPage(playbook, plays) {
  const cover = el('section', 'print-cover');
  cover.append(el('h1', null, playbook.name || 'Playbook'));
  if (playbook.description) cover.append(el('p', 'print-meta', playbook.description));

  const ol = el('ol', 'print-contents');
  for (const play of plays) ol.append(el('li', null, play.name || 'Untitled play'));
  cover.append(ol);

  cover.append(el('p', 'print-meta', `${plays.length} play${plays.length === 1 ? '' : 's'}`));
  return cover;
}

/** Replace the print container's contents and hand it back. */
function printRoot() {
  let root = document.getElementById('print-root');
  if (!root) {
    root = el('div');
    root.id = 'print-root';
    document.body.append(root);
  }
  root.replaceChildren();
  return root;
}

/**
 * Build the page and open the print dialog.
 *
 * The dialog is opened on the next frame so the browser has laid the SVGs out
 * first — printing mid-layout is how courts end up clipped.
 */
function present(root) {
  document.body.classList.add('printing');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.print();
      document.body.classList.remove('printing');
    });
  });
  return root;
}

export function printPlay(play, draw) {
  const root = printRoot();
  root.append(playSection(play, draw));
  return present(root);
}

export function printPlaybook(playbook, plays, draw) {
  const root = printRoot();
  root.append(coverPage(playbook, plays));
  // Each play starts its own page; the cover already occupies the first.
  for (const play of plays) root.append(playSection(play, draw, { startOnNewPage: true }));
  return present(root);
}

/* ------------------------------------------------------------------ */
/* Scouting report                                                     */
/* ------------------------------------------------------------------ */

/**
 * What goes on paper for one scouting report, from the report exactly as the
 * Apps Script sent it to this login.
 *
 * Nothing is added and nothing is filtered here: a coach's report never had
 * private notes in it, and a player's never had notes of any kind, so their
 * PDFs can't contain them. Empty notes are left off the paper; the key players
 * section always prints, so an empty one reads as "none listed" rather than as
 * a page that failed to load.
 */
export function scoutPrintModel(report) {
  const game = report.game || {};
  const d = dateParts(game.date);
  const notes = [];
  const add = (title, note, privateNote = false) => {
    if (note && String(note.text || '').trim()) notes.push({ title, text: note.text, private: privateNote });
  };
  add('General notes', report.overview);

  // The notebook sections, in page order, as bullet points. Empty ones are left off.
  const sections = SCOUT_SECTIONS
    .map((sec) => ({ title: sec.title, lines: noteLines(report.sections?.[sec.key]?.text), afterPlayers: Boolean(sec.afterPlayers) }))
    .filter((sec) => sec.lines.length);

  const { starters, others } = splitStarters(report.players || []);
  const players = [...starters, ...others].map((p) => ({
    starter: Boolean(p.starter),
    title: playerTitle(p),
    statLine: statLine(p.stats),
    matchup: matchupText(p.matchup),
    matchupNote: p.matchup?.note || '',
    blurb: p.blurb || '',
    // Paper has no buttons: the link itself is printed, and only a web link.
    stats: safeVideoUrl(p.statsUrl),
  }));

  const privateNotes = [];
  if (report.privateNotes && String(report.privateNotes.text || '').trim()) {
    privateNotes.push({ title: 'Private notes', text: report.privateNotes.text, private: true });
  }

  return {
    title: `Scouting: ${matchup(game)}`,
    subtitle: [d.long, game.homeAway].filter(Boolean).join(' · '),
    sections,
    notes: [...notes, ...privateNotes],
    players,
    plays: (report.plays || []).map((p) => ({ ...(p.play || {}), name: p.name || p.play?.name || 'Untitled play' })),
  };
}

function scoutSection(model) {
  const section = el('section', 'print-scout');

  const head = el('header', 'print-head');
  head.append(el('h1', null, model.title));
  if (model.subtitle) head.append(el('p', 'print-meta', model.subtitle));
  section.append(head);

  const players = el('div', 'print-notes print-scout-players');
  players.append(el('h2', null, 'Key players'));
  if (model.players.length === 0) {
    players.append(el('p', null, 'None listed.'));
  } else {
    // Starters on top under their own heading when any are tagged.
    const anyStarter = model.players.some((p) => p.starter);
    let list = el('ul');
    model.players.forEach((p, i) => {
      if (anyStarter && (i === 0 || p.starter !== model.players[i - 1].starter)) {
        if (i > 0) players.append(list);
        list = el('ul');
        players.append(el('h3', 'print-scout-subhead', p.starter ? 'Starters' : 'Other players'));
      }
      const li = el('li');
      li.append(el('strong', null, p.title));
      if (p.statLine) li.append(el('p', 'print-scout-statline', p.statLine));
      if (p.matchup) li.append(el('p', 'print-scout-matchup', p.matchup));
      if (p.matchupNote) li.append(el('p', null, p.matchupNote));
      if (p.blurb) li.append(el('p', null, p.blurb));
      if (p.stats) li.append(el('p', 'print-scout-link', `Stats: ${p.stats}`));
      list.append(li);
    });
    players.append(list);
  }

  const sections = (after) => {
    for (const sec of model.sections.filter((s) => s.afterPlayers === after)) {
      const block = el('div', 'print-notes print-scout-section');
      block.append(el('h2', null, sec.title));
      const ul = el('ul');
      for (const line of sec.lines) ul.append(el('li', null, line));
      block.append(ul);
      section.append(block);
    }
  };
  sections(false);
  section.append(players);
  sections(true);
  for (const n of model.notes.filter((x) => !x.private)) {
    const block = el('div', 'print-notes');
    block.append(el('h2', null, n.title));
    block.append(el('p', null, n.text));
    section.append(block);
  }
  for (const n of model.notes.filter((x) => x.private)) {
    const block = el('div', 'print-notes print-scout-private');
    block.append(el('h2', null, `${n.title} (only you)`));
    block.append(el('p', null, n.text));
    section.append(block);
  }

  if (model.plays.length) {
    const contents = el('div', 'print-notes');
    contents.append(el('h2', null, 'Their plays'));
    const ol = el('ol', 'print-contents');
    for (const play of model.plays) ol.append(el('li', null, play.name));
    contents.append(ol);
    section.append(contents);
  }
  return section;
}

/**
 * One opponent's scouting report as a PDF: the report first, then their plays,
 * drawn exactly as in the playbook PDF. The first play follows straight on
 * after the report (no half-empty page in between); each later play starts
 * its own page.
 *
 * @param {Object} report  the scoutReport reply, as shown on the page
 * @param {Object} draw    renderers with no lineup: their 1 is not our 1
 */
export function printScoutReport(report, draw) {
  const model = scoutPrintModel(report);
  const root = printRoot();
  root.append(scoutSection(model));
  model.plays.forEach((play, i) => {
    root.append(playSection(play, draw, { startOnNewPage: i > 0 }));
  });
  return present(root);
}

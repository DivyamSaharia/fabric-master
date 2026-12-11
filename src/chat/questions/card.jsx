// The answer card (build spec 5.1): draws a stored card snapshot. It has no Save button and writes nothing: its
// buttons only open screens (go) or the fabric page's Try box (a "Try … on the fabric page" link, section 6).
import { useState } from 'preact/hooks';
import { go } from '../../router.js';
import { getIndex } from '../../store.js';
import { buildSearchIndex, searchPlaces } from '../../search.js';
import { Button, Icon, Row, TextButton } from '../../ui.jsx';

const toneCls = (t) => (t === 'good' ? 'good' : t === 'bad' ? 'bad' : t === 'amber' ? 'amber-text' : '');
const val = (v, tone) => <span class={`q-val ${toneCls(tone)}`}>{v}</span>;

function Table({ b }) {
  const [all, setAll] = useState(false);
  const cap = b.cap || 10;
  const rows = all ? b.rows : b.rows.slice(0, cap);
  const al = (i) => ((b.align && b.align[i]) === 'r' ? 'r' : '');
  return (
    <div class="q-block">
      {b.title ? <div class="q-title">{b.title}</div> : null}
      <div class="q-scroll">
        <table class="q-table">
          <thead><tr>{b.head.map((h, i) => <th class={al(i)}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, ri) => <tr>{r.map((c, i) => <td class={`${al(i)} ${toneCls(b.tones && b.tones[ri] && b.tones[ri][i])}`}>{c}</td>)}</tr>)}
            {b.total ? <tr class="q-total">{b.total.map((c, i) => <td class={al(i)}>{c}</td>)}</tr> : null}
          </tbody>
        </table>
      </div>
      {b.rows.length > cap && !all ? <div class="q-more"><TextButton onClick={() => setAll(true)}>Show all {b.rows.length}</TextButton></div> : null}
    </div>
  );
}

function List({ b, onAsk }) {
  const [all, setAll] = useState(false);
  const cap = b.cap || 10;
  const items = all ? b.items : b.items.slice(0, cap);
  const tap = (it) => (it.ask && onAsk ? () => onAsk(it.ask) : it.to ? () => go(it.to) : undefined);
  return (
    <div class="q-block">
      {b.title ? <div class="q-title">{b.title}</div> : null}
      <div class="group flush-card q-list">
        {items.map((it) => <Row label={it.label} sub={it.sub} value={it.value !== undefined ? val(it.value, it.tone) : undefined} onClick={tap(it)} chevron={!!tap(it)} />)}
      </div>
      {b.items.length > cap && !all ? <div class="q-more"><TextButton onClick={() => setAll(true)}>Show all {b.items.length}</TextButton></div> : null}
      {(all || b.items.length <= cap) && b.total > b.items.length ? (
        <div class="q-more row-sub">and {b.total - b.items.length} more{b.more ? <> · <button type="button" class="link-btn" onClick={() => go(b.more.to)}>{b.more.label}</button></> : null}</div>
      ) : null}
    </div>
  );
}

function Side({ b }) {
  return (
    <div class="q-block">
      {b.title ? <div class="q-title">{b.title}</div> : null}
      <div class="q-scroll">
        <table class={`q-table q-side cols-${Math.min(b.head.length, 6)}`}>
          <thead><tr>{b.head.map((h, i) => <th class={i ? 'r' : ''}>{h}</th>)}</tr></thead>
          <tbody>
            {b.rows.map((r) => (
              <tr>
                <th scope="row">{r.label}</th>
                {r.values.map((v, i) => <td class={`r ${toneCls(r.tone && r.tone[i])}`}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Kv({ b }) {
  return (
    <div class="q-block group flush-card q-kv">
      {b.rows.map((r) => <Row label={r.label} sub={r.sub} value={val(r.value, r.tone)} />)}
    </div>
  );
}

export function Block({ b, onAsk }) {
  if (!b) return null;
  if (b.kind === 'kv') return <Kv b={b} />;
  if (b.kind === 'table') return <Table b={b} />;
  if (b.kind === 'list') return <List b={b} onAsk={onAsk} />;
  if (b.kind === 'side') return <Side b={b} />;
  if (b.kind === 'message') return <p class={`chat-text ${b.tone === 'amber' ? 'amber-text' : ''}`}>{b.text}</p>;
  return null;
}

export function AnswerCard({ card, onAsk }) {
  if (!card || !Array.isArray(card.blocks)) return null;
  const buttons = [...(card.tries || []).map((t) => ({ ...t, tryLink: true })), ...(card.links || [])];
  return (
    <div class="chat-card q-card" data-type={card.type}>
      <div class="chat-card-title">{card.title}</div>
      {card.blocks.map((b) => <Block b={b} onAsk={onAsk} />)}
      {(card.notes || []).length ? <div class="q-notes">{card.notes.map((n) => <div class="row-sub">{n}</div>)}</div> : null}
      {buttons.length ? (
        <div class="chat-btns q-btns">
          {buttons.map((l) => <Button kind="secondary" onClick={() => go(l.to)}>{l.label}</Button>)}
        </div>
      ) : null}
      {card.footer ? <div class="q-foot">{card.footer}{card.legend ? <div class="q-legend">{card.legend}</div> : null}</div> : null}
    </div>
  );
}

// The search box under "I can't answer that yet." (section 5.1): the app's places, a tap opens one.
export function QuestionSearch() {
  const [q, setQ] = useState('');
  const items = q.trim() ? searchPlaces(buildSearchIndex(getIndex(), null), q, 8) : [];
  return (
    <div class="chat-card">
      <div class="chat-card-title">Search the app</div>
      <label class="search"><Icon.search size={16} /><input type="search" value={q} placeholder="A fabric, yarn, unit or screen" aria-label="Search the app" onInput={(e) => setQ(e.currentTarget.value)} /></label>
      {items.map((it) => <Row label={it.label} sub={[it.kind, it.sub].filter(Boolean).join(' · ')} onClick={() => go(it.go)} chevron />)}
      {q.trim() && !items.length ? <div class="pick-none">No match for “{q}”</div> : null}
    </div>
  );
}

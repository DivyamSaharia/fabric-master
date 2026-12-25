import { useEffect, useState } from 'preact/hooks';
import { askConfirm } from '../confirm.js';
import { fmt } from '../calc.js';
import { activeTempPrices, activeTempRates, activeTempRpms, baseImpact, clearAllTempPrices, clearAllTempRates, clearAllTempRpms, clearTempDelta, clearTempPrice, clearTempRate, clearTempRpm, saveTempPriceToMaster, saveTempRateToMaster, saveTempRpmToMaster, saveTpmTempToMaster, toast, todayIst, tpmSavePlan, useStore } from '../store.js';
import { Button, Icon, Row, Section, Sheet } from '../ui.jsx';

// The strip sits in every top bar (so it stays in view); the panel it opens is drawn once by the app.
let panelOpen = false;
const panelSubs = new Set();
const setPanelOpen = (v) => {
  panelOpen = v;
  panelSubs.forEach((f) => f());
};
function usePanelOpen() {
  const [open, setOpen] = useState(panelOpen);
  useEffect(() => {
    const f = () => setOpen(panelOpen);
    panelSubs.add(f);
    return () => panelSubs.delete(f);
  }, []);
  return [open, setPanelOpen];
}

function stripLabel(list, prices, rpms = []) {
  return [
    list.length ? (list.length === 1 ? '1 temporary yarn rate' : `${list.length} temporary yarn rates`) : '',
    prices.length ? (prices.length === 1 ? '1 temporary sale rate' : `${prices.length} temporary sale rates`) : '',
    rpms.length ? (rpms.length === 1 ? '1 temporary loom RPM' : `${rpms.length} temporary loom RPMs`) : '',
  ].filter(Boolean).join(' · ');
}

const anyYarnTemp = (st) => Object.keys(st.tempRates).length || Object.keys(st.tempDeltas || {}).length;

// Strip under the top bar of every screen while any temporary rate is on.
export function TempRatesStrip() {
  const st = useStore();
  const list = anyYarnTemp(st) ? activeTempRates() : [];
  const prices = Object.keys(st.tempPrices).length ? activeTempPrices() : [];
  const rpms = Object.keys(st.tempRpms || {}).length ? activeTempRpms() : [];
  if (!list.length && !prices.length && !rpms.length) return null;
  return (
    <button type="button" class="temp-strip" onClick={() => setPanelOpen(true)}>
      <span>{stripLabel(list, prices, rpms)} active</span>
      <span class="temp-strip-go">View<Icon.chevron size={11} /></span>
    </button>
  );
}

// The Temporary rates panel and the TPM Save to master screen.
export function TempRatesPanel() {
  const st = useStore();
  const [open, setOpen] = usePanelOpen();
  const [busy, setBusy] = useState(false);
  // TPM yarn whose temporary rate is being saved to master (the three choices), or null
  const [tpmItem, setTpmItem] = useState(null);
  const list = anyYarnTemp(st) ? activeTempRates() : [];
  const prices = Object.keys(st.tempPrices).length ? activeTempPrices() : [];
  const rpms = Object.keys(st.tempRpms || {}).length ? activeTempRpms() : [];
  if (!list.length && !prices.length && !rpms.length) return null;

  async function rpmToMaster(item) {
    if (!(await confirmRpmToMaster(item.fabric, item))) return;
    setBusy(true);
    try {
      await saveTempRpmToMaster(item.fabric.id);
    } catch (e) {
      toast(e.message || 'Could not save the loom RPM', 'error');
    }
    setBusy(false);
  }

  async function toMaster(item) {
    if (item.tpm) {
      setTpmItem(item);
      return;
    }
    const m = item.masterRate === null ? 'no rate' : `${fmt.rate(item.masterRate)}/kg`;
    const ok = await askConfirm({
      title: `Save ${item.yarn.name} to master?`,
      text: `${fmt.rate(item.rate)}/kg becomes today's rate in the yarn master, for everyone. It is ${m} now.${reachText(item.yarn.id)} The temporary rate is removed afterwards.`,
      yes: `Save ${fmt.rate(item.rate)}/kg to master`,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await saveTempRateToMaster(item.yarn.id);
    } catch (e) {
      toast(e.message || 'Could not save the rate', 'error');
    }
    setBusy(false);
  }

  async function priceToMaster(item) {
    if (!(await confirmPriceToMaster(item.fabric, item.price, item.masterPrice))) return;
    setBusy(true);
    try {
      await saveTempPriceToMaster(item.fabric.id);
    } catch (e) {
      toast(e.message || 'Could not save the sale rate', 'error');
    }
    setBusy(false);
  }

  return (
    <>
      <Sheet
        open={open && !!tpmItem}
        onClose={() => { setTpmItem(null); setOpen(false); }}
        title="Save to master"
      >
        {tpmItem ? <TpmSaveView key={tpmItem.yarn.id} item={tpmItem} onClose={() => setTpmItem(null)} /> : null}
      </Sheet>
      <Sheet
        open={open && !tpmItem}
        onClose={() => setOpen(false)}
        title="Temporary rates"
        footer={<Button kind="secondary" onClick={() => { clearAllTempRates(); clearAllTempPrices(); clearAllTempRpms(); setOpen(false); }}>Reset all</Button>}
      >
        {prices.length ? (
          <Section header="Sale rates" footer="This device only. Save to master sets the selling price for everyone, dated today.">
            {prices.map((item) => (
              <Row
                label={item.fabric.name}
                sub={item.masterPrice === null ? 'No master sale rate' : `Master ${fmt.rs(item.masterPrice)}`}
                value={<span class="strong">{fmt.rs(item.price)}/{item.fabric.finish === 'RFD' ? 'RFD m' : 'm'}</span>}
                valueSub="temporary"
              >
                <div class="temp-actions">
                  <Button kind="primary small" onClick={() => priceToMaster(item)} disabled={busy}>Save to master</Button>
                  <button type="button" class="link-btn" onClick={() => clearTempPrice(item.fabric.id)}>Reset</button>
                </div>
              </Row>
            ))}
          </Section>
        ) : null}
        {rpms.length ? (
          <Section header="Loom RPM" footer="This device only. Save to master sets the fabric's loom RPM for everyone. The Planner keeps its own RPMs.">
            {rpms.map((item) => (
              <Row
                label={item.fabric.name}
                sub={`Master ${rpmPair(item.masterSp, item.masterDp)}`}
                value={<span class="strong">{[item.sp !== null ? `single ${fmt.int(item.sp)}` : null, item.dp !== null ? `double ${fmt.int(item.dp)}` : null].filter(Boolean).join(' · ')}</span>}
                valueSub="temporary"
              >
                <div class="temp-actions">
                  <Button kind="primary small" onClick={() => rpmToMaster(item)} disabled={busy}>Save to master</Button>
                  <button type="button" class="link-btn" onClick={() => clearTempRpm(item.fabric.id)}>Reset</button>
                </div>
              </Row>
            ))}
          </Section>
        ) : null}
        {list.length ? (
        <Section header={prices.length || rpms.length ? 'Yarn rates' : undefined} footer="This device only. The yarn master is not changed until you save.">
          {list.map((item) => (
            <Row
              label={item.yarn.name}
              sub={item.tpm
                ? `TPM yarn · delta ${fmt.rate(item.tempDelta)} (master ${fmt.rate(item.delta)})${item.baseTemp !== null ? ` · base ${fmt.rate(item.baseTemp)} temporary` : ''} · master ${item.masterBase === null ? `${item.base ? item.base.name : 'base'} has no rate` : `${fmt.rate(item.masterBase)} + ${fmt.rate(item.delta)} = ${fmt.rate(item.masterRate)}/kg`}`
                : item.masterRate === null ? 'No master rate' : `Master ${fmt.rate(item.masterRate)}/kg`}
              value={<span class="strong">{item.rate === null ? 'no base rate' : `${fmt.rate(item.rate)}/kg`}</span>}
              valueSub="temporary"
            >
              <div class="temp-actions">
                <Button kind="primary small" onClick={() => toMaster(item)} disabled={busy}>Save to master</Button>
                <button type="button" class="link-btn" onClick={() => (item.tpm ? clearTempDelta(item.yarn.id) : clearTempRate(item.yarn.id))}>Reset</button>
              </div>
            </Row>
          ))}
        </Section>
        ) : null}
      </Sheet>
    </>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// What a base rate save reaches, for its confirm: the yarn, TPM yarns made from it, and fabrics using any of them.
function reachText(baseId) {
  const im = baseImpact(baseId);
  return ` That changes ${plural(im.yarns, 'yarn', 'yarns')}${im.tpmYarns ? ` (with ${plural(im.tpmYarns, 'TPM yarn', 'TPM yarns')} made from it)` : ''} and ${plural(im.fabrics, 'fabric', 'fabrics')}.`;
}

// Save to master for a TPM yarn's temporary rate: what was typed is saved — the delta, the base rate, or both.
// This view is the confirm step: it says what changes and how many yarns and fabrics move.
function TpmSaveView({ item, onClose }) {
  const [busy, setBusy] = useState(false);
  const plan = tpmSavePlan(item.yarn.id, true);
  const baseName = item.base ? item.base.name : 'the base yarn';
  const im = plan.impact;
  const reach = !plan.ok || !im ? '' : !plan.saveBase
    ? `For everyone: only ${item.yarn.name} changes, in ${plural(im.fabrics, 'fabric', 'fabrics')}. ${baseName} keeps its rate.`
    : `For everyone: ${baseName} gets a new rate dated ${fmt.date(todayIst())}${plan.replacesToday !== null && plan.replacesToday !== undefined ? `, replacing today's ${fmt.rate(plan.replacesToday)}/kg` : ''}. That changes ${plural(im.yarns, 'yarn', 'yarns')} (${baseName} and ${plural(im.tpmYarns, 'TPM yarn', 'TPM yarns')} made from it) and ${plural(im.fabrics, 'fabric', 'fabrics')}.${plan.saveDelta ? ` The delta changes for ${item.yarn.name} only.` : ''}`;

  async function save() {
    setBusy(true);
    try {
      await saveTpmTempToMaster(item.yarn.id, true);
      onClose();
    } catch (e) {
      toast(e.message || 'Could not save the rate', 'error');
    }
    setBusy(false);
  }
  const both = plan.ok && plan.newBase !== null && plan.newBase !== undefined;

  return (
    <>
      <Section header={item.yarn.name} footer="The delta is the extra ₹ per kg for twisting. What you typed is saved: the delta, the base rate, or both.">
        <Row label="Delta" value={<span class={plan.saveDelta ? 'strong' : ''}>{fmt.rate(plan.newDelta)}/kg</span>} valueSub={plan.saveDelta ? `was ${fmt.rate(plan.oldDelta)}` : 'no change'} />
        <Row label={`${baseName} rate`} value={<span class={plan.saveBase ? 'strong' : ''}>{plan.newBase === null || plan.newBase === undefined ? 'not set' : `${fmt.rate(plan.newBase)}/kg`}</span>} valueSub={plan.saveBase ? `was ${plan.oldBase === null ? 'not set' : fmt.rate(plan.oldBase)}` : 'no change'} />
        {both ? <Row label={`${item.yarn.name} rate`} value={<span class="strong">{fmt.rate(plan.newBase + plan.newDelta)}/kg</span>} valueSub={item.masterRate === null ? undefined : `was ${fmt.rate(item.masterRate)}`} /> : null}
      </Section>
      {plan.ok ? <div class="notice tpm-reach">{reach} What was saved stops being temporary on this device.</div> : <div class="notice tpm-error">{plan.error}</div>}
      <div class="row temp-price-actions">
        <Button kind="secondary" onClick={onClose} disabled={busy}>Back</Button>
        <Button onClick={save} busy={busy} disabled={busy || !plan.ok}>Save to master</Button>
      </div>
    </>
  );
}

const rpmText = (v) => (v === null || v === undefined ? 'not set' : fmt.int(v));
const rpmPair = (sp, dp) => `single ${rpmText(sp)} · double ${rpmText(dp)}`;

function confirmRpmToMaster(fabric, t) {
  const parts = [];
  if (t.sp !== null && t.sp !== undefined) parts.push(`single panna ${fmt.int(t.sp)} (now ${rpmText(t.masterSp)})`);
  if (t.dp !== null && t.dp !== undefined) parts.push(`double panna ${fmt.int(t.dp)} (now ${rpmText(t.masterDp)})`);
  return askConfirm({
    title: `Save ${fabric.name}'s loom RPM?`,
    text: `Loom RPM ${parts.join(' and ')} becomes the master for everyone. The Planner's saved plans keep their own RPMs. The temporary RPM is removed afterwards.`,
    yes: 'Save RPM to master',
  });
}

function confirmPriceToMaster(fabric, price, masterPrice) {
  const m = masterPrice === null || masterPrice === undefined ? 'not set' : `${fmt.rs(masterPrice)}/m`;
  return askConfirm({
    title: `Save ${fabric.name}'s sale rate?`,
    text: `${fmt.rs(price)}/m becomes the selling price for everyone, with sale date ${fmt.date(todayIst())}. It is ${m} now. The temporary rate is removed afterwards.`,
    yes: `Save ${fmt.rs(price)}/m to master`,
  });
}

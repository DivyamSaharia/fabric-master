// Tab names and columns of the Google Sheet. Keep in sync with backend/Code.gs.
export const TABLES = {
  Yarns: ['id', 'name', 'kind', 'base_yarn_id', 'material', 'form', 'count', 'count_unit', 'filaments', 'lustre', 'tpm', 'twist', 'tpm_delta', 'notes', 'updated_at', 'updated_by'],
  // reviewed_on / reviewed_by (backend v16): the last check that the rate still holds; reviewed_by is filled by the Sheet.
  YarnRates: ['id', 'yarn_id', 'rate', 'effective_date', 'updated_at', 'updated_by', 'reviewed_on', 'reviewed_by'],
  Units: ['id', 'name', 'type', 'cost_per_pick', 'has_tfo', 'tfo_default_eff', 'loom_eff_pct', 'notes', 'updated_at', 'updated_by'],
  LoomGroups: ['id', 'unit_id', 'make', 'reed_width_cm', 'shedding', 'looms', 'updated_at', 'updated_by'],
  TfoTypes: ['id', 'unit_id', 'name', 'machines', 'spindles_per_side', 'efficiency', 'updated_at', 'updated_by'],
  TfoSpeeds: ['id', 'unit_id', 'tfo_type_id', 'yarn_id', 'rpm', 'efficiency', 'updated_at', 'updated_by'],
  Fabrics: ['id', 'name', 'weave', 'design_note', 'end_use', 'reed', 'ppi', 'reed_space_in', 'greige_width_in', 'warp_shortage_pct', 'weft_shortage_pct', 'price', 'sale_date', 'vatav_pct', 'finish', 'rfd_shortage_pct', 'processing_charge', 'brokering_pct', 'transport_charge', 'loom_rpm', 'loom_rpm_dp', 'loom_eff_pct', 'notes', 'created_at', 'updated_at', 'updated_by', 'created_by'],
  FabricYarns: ['id', 'fabric_id', 'side', 'yarn_id', 'ends', 'parts', 'pattern', 'sort', 'updated_at', 'updated_by'],
  Assignments: ['id', 'fabric_id', 'unit_id', 'updated_at', 'updated_by'],
  // Beam length (metres) of a fabric on one loom group of a unit it is assigned to.
  FabricBeams: ['id', 'fabric_id', 'loom_group_id', 'beam_length_m', 'updated_at', 'updated_by'],
  Photos: ['id', 'fabric_id', 'file_id', 'thumb_file_id', 'caption', 'is_cover', 'created_at', 'updated_at', 'updated_by'],
  // TFO planner (backend v12): saved plans, and their inputs as lines (only differences from master).
  TfoBalancePlans: ['id', 'unit_id', 'plan_date', 'name', 'notes', 'summary', 'created_at', 'created_by', 'updated_at', 'updated_by'],
  TfoBalanceLines: ['id', 'plan_id', 'kind', 'ref', 'value', 'sort', 'updated_at', 'updated_by'],
  // Sale rate history per fabric (backend v15). Fabrics.price / sale_date stay the rate in use.
  SaleRates: ['id', 'fabric_id', 'rate', 'effective_date', 'updated_at', 'updated_by'],
  // Reeds (backend v18). A fabric's reeds: reed_count as the plant writes it (80, 88, 96), ends_per_dent as text, one default.
  // Fabrics.reed stays the default reed's text. ReedStock: every usable reed a unit owns, per loom width and reed count.
  FabricReeds: ['id', 'fabric_id', 'reed_count', 'ends_per_dent', 'is_default', 'sort', 'updated_at', 'updated_by'],
  ReedStock: ['id', 'unit_id', 'width_cm', 'reed_count', 'qty', 'updated_at', 'updated_by'],
  // Outside warping charge per fabric (backend v21), one row per change. basis: 'kg' (₹ per kg of warp), 'metre' (₹ per
  // greige metre) or 'in-house' (outside warping stopped; rate blank). The newest effective_date is in use; no row = in-house.
  WarpJobs: ['id', 'fabric_id', 'basis', 'rate', 'effective_date', 'updated_at', 'updated_by'],
};

export const TABLE_NAMES = Object.keys(TABLES);

export function emptyTables() {
  return Object.fromEntries(TABLE_NAMES.map((t) => [t, []]));
}

export function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

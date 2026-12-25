// The ? on each screen: two to four lines about this screen, then a button to the full Guide topic (1.49.0).
// screen: [title, lines, Guide topic]
export const HELP = {
  fabrics: ['Fabrics', ['The list starts with the fabric that earns the most per pick. The sale rate is right below it.', 'The small line shows its profit per pick at one unit.', 'An amber dot means one of its yarn rates needs checking.', 'Rank shows the same fabrics best first. Filters, unit and sort stay as you left them.'], 'find'],
  ranking: ['Rank', ['Best first. Rank by ₹ per pick, or by profit at one unit.', 'Search and filters work here too.', 'The dot shows how close a fabric is to the best one.'], 'ranking'],
  fabric: ['A fabric', ['Overview holds the answer. The bar shows where each rupee of the sale rate goes.', 'Costing is where you try a sale rate or a yarn rate.', 'Construction is what it is made of. Production is one loom, one day.', 'Anything missing is listed under things to fix, with a button that fixes it.'], 'fabric'],
  costing: ['Trying a rate', ['Tap the steps or type a figure. The green bar shows the new result at once.', 'Type the ₹ per pick you want and the sale rate fills itself in.', 'Reset puts the master figures back. Save to master lists every change first.', 'Leaving the fabric clears tried rates.'], 'temp-sale-rate'],
  construction: ['Construction', ['The large line reads reed × pick / reed space.', 'GSM is worked out on reed space.', 'Tap a yarn to open it.'], 'fabric'],
  production: ['Production', ['Every figure is for one loom, one day, at the unit\'s efficiency.', 'Type an RPM to try it. It is used on this fabric only, until you save it.', 'Spindles tell you how many TFO spindles keep one loom running.'], 'temp-rpm'],
  edit: ['Adding and editing', ['The green bar shows the result as you type, and what is still needed.', 'Type the name without the reed space. The app adds it.', 'A new sale rate is dated today and kept in the history.'], 'edit-fabric'],
  yarns: ['Yarns', ['Count and denier show first, then the rate.', 'TPM yarns sit under the base yarn they are twisted from.', 'A TPM yarn\'s rate is the base rate plus its twisting delta.', 'Amber means the rate has not been checked lately.'], 'yarns'],
  'edit-yarn': ['Editing a yarn', ['A new rate is added with its date. The older ones stay in the history.', 'A TPM yarn\'s name is built from its base yarn, TPM and twist.', 'A yarn in use can\'t be deleted.'], 'yarns'],
  review: ['Checking rates', ['Same rate marks it as checked today. You can undo it.', 'New rate stores another dated rate and keeps the old one.', 'TPM yarns follow their base yarn.'], 'review-rates'],
  units: ['Units', ['Cost per pick is what one pick costs that unit to weave.', 'Profit per pick is realisation with VATAV less this cost.', 'Looms, TFO machines, speeds and reed stock are kept here. The Planner uses them.'], 'units'],
  'edit-unit': ['Editing a unit', ['One loom group for each loom width and shedding. The Planner uses these loom counts.', 'Count every usable reed, on a loom or in the store.', 'TFO speeds are added on the unit page, not here.'], 'units'],
  planner: ['Planner', ['The green panel is the whole plan for one average day.', 'Tap a quality to change its RPM, efficiency or reed.', 'Things to fix lists what is missing or short, with a button to go there.', 'Hide ₹ before you show the screen to someone.'], 'planner'],
  compare: ['Compare spindles', ['Earned per TFO side is loom realisation divided by the sides it needs.', 'Each fabric can use a different TFO type for warp and weft.'], 'compare'],
  calc: ['Quick calculator', ['Works like a fabric page, for a quality that is not in the master.', 'The green bar says what is still needed.', 'Push to master adds it as a new fabric.'], 'calculator'],
  chat: ['Chatbot', ['Ask about a fabric or yarn, or type a change.', 'Every change shows a card first. Nothing saves until you press Save.'], 'chatbot'],
  settings: ['Settings', ['Everything that is not a daily job lives here: the guide, your Sheet, people and limits.'], 'start'],
};

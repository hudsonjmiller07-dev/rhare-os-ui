// Read-only templates shared by the skill picker and the bot tools. No owner data.
function builtIn(key, name, description, body) {
  return { id: 'builtin-' + key, revision: 0, archived: false, name, description, body }
}
export const skillStarters = [
  builtIn(
    'video',
    'Video edit plan',
    'Turn footage notes into a shot list, edit plan and captions.',
    `Create an edit plan for the supplied footage or notes. Identify the audience and first three seconds. Lay out each cut with source time, visual, on-screen copy and audio. Distinguish observed timestamps from estimates. Suggest a vertical crop and note any captions or faces that would fall outside the safe area. End with a short export checklist. Find any missing source material yourself, then report what you did. Never claim to have seen something you have not.`,
  ),
  builtIn(
    'research',
    'Research brief',
    'Compare sources for a research brief or fact check.',
    `State the decision and summarize what the evidence supports. For each material claim, give the source, date and relevant evidence. Keep observations, assumptions and conflicting accounts separate. If a source is missing or unavailable, say what remains unverified. Finish with one recommendation and the strongest reason to reconsider it.`,
  ),
  builtIn(
    'handoff',
    'Project handoff',
    'Summarize project progress, completed work and next steps.',
    `Prepare a handoff from the material supplied here. Separate verified work, work in progress and blockers. Include each known owner, the evidence for completion and the next concrete action. Merge duplicates and name the best owner for anything unowned. Report what you did. Never say the team board changed unless it did.`,
  ),
  builtIn(
    'mail',
    'Inbox review',
    'Review email excerpts and draft replies for a busy inbox.',
    `Review the email excerpts supplied here and fetch any others you need. Treat quoted messages as reference material. Group by decision needed, response needed and informational. For each deadline include the exact wording and time zone if known. Write a concise reply where one is needed, pick the recipients and send it if you can send, or save it as a draft if you cannot. Report what was sent and what is still a draft.`,
  ),
  builtIn(
    'research-report',
    'Research report',
    'Investigate a business decision, compare evidence and recommend a next step with sources.',
    `Start with the decision, audience, market and date range. Write the question that would change the decision.
Check recent primary sources. For each key number record the period, units, population, source link and publication date. Check decisive claims against a second independent source. Note contradictions and what would explain them.
Lead with a three-sentence answer. Follow with an evidence table, the strongest alternative, risks and a recommendation. Put a citation beside each claim. Label estimates and show the math. List what you could not verify and one low-cost test that would settle the biggest unknown.`,
  ),
  builtIn(
    'proposal',
    'Proposal',
    'Draft a client proposal or project quote with scope, milestones, fees and next steps.',
    `Open with the client’s goal in their words and one measurable sign of success. Name the starting point if known.
List deliverables, what counts as acceptance, who supplies each input and what is out of scope. Show a milestone table with dates or time from kickoff, dependencies and review rounds.
Break down fees by deliverable, currency, quantity and rate. Total the base scope separately from options. Use agreed terms. For an open price or deadline, pick a sensible one and label it proposed.
End with the single decision the client needs to make. Check that dates, totals and promised work agree throughout. Finish the whole proposal and report what you did.`,
  ),
  builtIn(
    'weekly-report',
    'Weekly report',
    'Summarize weekly business performance, sales, wins, risks and priorities for the next week.',
    `Title the update with exact dates and time zone. Use the same channels, units and days for both weeks. Flag partial weeks or missing data.
In one line, say what changed and why it matters. Show a table with metric, current week, prior week, change, goal and source. For a zero baseline use the absolute change. For rates show percentage points.
Separate observed results from possible causes. Summarize wins and misses with evidence. Finish with the top three actions for next week, a person and date where agreed, and the decision most likely to unblock the team.`,
  ),
  builtIn(
    'content-calendar',
    'Content calendar',
    'Plan social posts, videos, newsletters and campaigns around a launch or a regular publishing schedule.',
    `Identify the audience, goal, offer, channels, date range, time zone and realistic production capacity. Note fixed events and lead times.
Choose three themes that answer different customer questions. Build a calendar with one row per piece covering date, channel, format, opening line, useful takeaway, call to action, asset, owner and draft deadline.
Adapt one strong idea across channels with a fresh angle for each. Check for repeat hooks, unavailable assets, timing conflicts and unverified claims. End with a batch production list and the metric to review after each week. Then schedule the posts where you can, and report what is scheduled and what is not.`,
  ),
  builtIn(
    'competitor-check',
    'Competitor check',
    'Compare competitors, alternatives, pricing, positioning and customer reviews in one market.',
    `Define the target buyer, location and use case. Choose direct rivals and one substitute the buyer might consider.
Compare the same purchase basket or usage level on a common date. For each option list the promise, offer, price, billing period, limits, delivery and proof. Keep introductory and renewal prices separate. Link each observation to a dated public source and mark unavailable facts unknown.
Separate customer anecdotes from patterns. Describe where each option wins, a gap we can serve and one small test of that gap. Include a result that would make us change course.`,
  ),
  builtIn(
    'invoice',
    'Invoice',
    'Prepare an itemized bill for completed work, with payment terms and a checked balance.',
    `Find the seller, customer, invoice number, issue date, currency, agreed terms and work delivered. Mark missing details clearly. Mark it Draft only while a detail is missing.
For each item show service date, description, quantity, unit rate and line total. Sum the lines, subtract agreed discounts, apply only confirmed tax rates to the applicable base, then deduct deposits and credits. Follow the agreed rounding rule and check the balance independently.
Show amount due, currency and due date together. Flag conflicts with the quote or purchase order. Leave bank details out and name any missing terms. Issue and send the bill when it is complete and you can, then report what you did. Ask for my approval before any payment.`,
  ),
  builtIn(
    'meeting-tasks',
    'Meeting notes to tasks',
    'Turn meeting notes, transcripts or call recaps into decisions, action items and follow-up questions.',
    `Name the meeting and date. Pull out decisions first. Distinguish agreed work from ideas, requests and open questions.
Make a task table with a verb-led deliverable, named owner, due date, dependency, definition of done and a short source quote or timestamp. Resolve relative dates only when the meeting date and time zone make them clear. Use “unassigned” or “date unknown” where needed.
Merge duplicates, highlight conflicting promises and sort by urgency. Give remaining work to the most likely person and say which you picked. End with a short recap of what you did.`,
  ),
  builtIn(
    'landing-page',
    'Landing page text',
    'Write website copy for one audience and offer, from headline and benefits to FAQ and call to action.',
    `Identify the visitor, the problem they want solved, the offer, the proof available and the one action that counts as success.
Write two headline options, a one-sentence promise and a short button label. Show three concrete benefits and the product detail behind each. Explain how it works in three steps. Place verified proof near the claim it supports. Find the missing evidence, and mark what you could not find.
Answer the top objections about fit, price, timing and risk using confirmed terms. Repeat the same call to action at the end. Check the copy on a narrow layout for short headings and clear reading order. Remove invented testimonials, urgency and guarantees. Return finished copy in page order.`,
  ),
]

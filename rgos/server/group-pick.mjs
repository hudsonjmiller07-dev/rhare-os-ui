// Who answers in a group. A member named with @ always does. Without one, the
// owner's words decide: a member's plain name, the one they reply to, the job
// that fits, then whoever spoke last. It only chooses between bots the message may go to.
const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const said = (name, message) =>
  new RegExp('(?<![\\p{L}\\p{N}_@-])' + escape(name) + '(?![\\p{L}\\p{N}_@-])', 'iu').test(message)
// "pricing", "prices" and "price" should meet. Everyday words never count.
const plain = new Set(('about after also always been before being both could does done each every from good have help here into just keep know like ' +
  'look make many more most much need never only other over please should some take team tell than that their them then there these they thing think ' +
  'this those time very want well were what when where which while will with work would your yours').split(' '))
// Words an owner uses for a job, beside the ones a job description uses.
const fields = [
  /market|social|content|brand|cmo/i, 'caption instagram facebook tiktok reel story post hashtag newsletter campaign promo followers',
  /financ|account|bookkeep|profit|cfo/i, 'price cost margin budget money invoice expense revenue tax refund afford',
  /suppl|operation|logistic|inventor|coo\b/i, 'stock inventory order deliver materials supplier schedule',
  /design|graphic/i, 'flyer poster logo sign layout color font banner',
  /sales|lead/i, 'lead prospect quote pitch followup client',
  /engineer|develop|software|cto\b/i, 'website code login server app',
]
const jobWords = (job) => job + ' ' + fields.filter((_, i) => i % 2 && fields[i - 1].test(job)).join(' ')
const stems = (words) =>
  new Set((String(words ?? '').toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((word) => !plain.has(word))
    .map((word) => word.replace(/(?:ing|es|ed|s|e)$/, '').slice(0, 6)))

/** @param members `{ id, name, instructions, roleTitle? }` in the group's order
 *  @param last the bot that spoke last, @param repliedTo the one the owner replies to */
export function pickMembers(message, members, last, repliedTo) {
  const named = members.filter(({ name }) => said(name, message))
  if (named.length) return named.map(({ id }) => id)
  if (members.some(({ id }) => id === repliedTo)) return [repliedTo]
  // A name inside an address, or an @ that reached nobody, is not a topic.
  const asked = stems(message.replace(/\S*@\S*/g, ' '))
  const jobs = members.map((member) => stems(jobWords([member.name, member.roleTitle, member.instructions].join(' '))))
  // A word that several members share says nothing about whose job it is.
  const fit = jobs.map((job, i) =>
    [...asked].filter((word) => job.has(word) && !jobs.some((other, j) => j !== i && other.has(word))).length)
  const best = Math.max(0, ...fit)
  if (best && fit.filter((n) => n === best).length === 1) return [members[fit.indexOf(best)].id]
  return [members.some(({ id }) => id === last) ? last : members[0].id]
}

/** The one member that answers for all after @everyone. The others may stay silent. */
export const groupLead = (message, members, last) =>
  members.length > 1 && /(?:^|\s)@everyone(?![\p{L}\p{N}_-])/iu.test(message)
    ? pickMembers(message.replace(/@everyone/giu, ' '), members, last)[0]
    : undefined

// Decides which links ask before they open. No imports, so tests run it as is.
//
// The words of a link are a claim about where it goes, and a bot can be talked
// into a false one. An address in the words must be the real one, whatever its
// ending. A known name, a bank, a sign-in or a payment must fit the real site.

export const bare = (value: string) => value.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
export function readable(value: string) {
  try {
    return decodeURI(value)
  } catch {
    return value
  }
}
export function trimEnd(value: string) {
  for (;;) {
    const last = value.at(-1)!
    const pair = last === ')' ? '(' : last === ']' ? '[' : ''
    if (pair ? value.split(last).length > value.split(pair).length : /[.,;:!?'"*_~…]/.test(last))
      value = value.slice(0, -1)
    else return value
  }
}

// ---- Reading the words the way a person sees them ----
const hidden =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/u
// Joiners that belong: inside emoji, and in scripts that are written with them.
const joiners =
  /(?<=\p{Extended_Pictographic}[\ufe0f\u{1f3fb}-\u{1f3ff}]?)\u200d|(?<=[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Tamil}\p{Script=Telugu}])[\u200c\u200d]/gu
// Characters that pass for a dot between two letters, including full-width ones.
const dots =
  /(?<=[\p{L}\p{N}\p{M}])[\u00b7\u02d9\u0387\u0589\u05c5\u0660\u066b\u06d4\u06f0\u0701\u0702\u0964\u1427\u2022\u2024\u2027\u2219\u22c5\u2e31\u2e33\u3002\u30fb\ua4f8\ua60e\ua789\ufe12\ufe52\uff0e\uff61\uff65\u{10a50}](?=[\p{L}\p{N}])/gu
// Letters drawn on a tile, such as the parking sign, which NFKC leaves alone.
const tiles = /[\u{1f150}-\u{1f169}\u{1f170}-\u{1f189}]|[\u{1f1e6}-\u{1f1ff}](?=[a-z])/gu
const untile = (tile: string) => {
  const code = tile.codePointAt(0)!
  return String.fromCharCode(97 + code - (code < 0x1f170 ? 0x1f150 : code < 0x1f1e6 ? 0x1f170 : 0x1f1e6))
}
// Endings that only look like one, such as ".c0m".
const fakeEnding = /(?<=[\p{L}\p{N}])\.(?:c0m|0rg|n3t|ne7|1nfo)(?![\p{L}\p{N}])/iu
const spaced = /\.\s+(?=(?:com|net|org|edu|gov|info|biz|io|ai|app|dev|shop|store|online|site|xyz|co|uk|de|fr|es|ru|cn|pl|nl|eu|ca|jp|br)(?![\p{L}\p{N}]))/giu
function seen(label: string) {
  const text = label
    .replace(tiles, untile)
    .replace(dots, '.')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/ ?(?:\[\.\]|\(\.\)|\{\.\}|[[({ ]dot[\])} ]) ?/gi, '.')
    .replace(/(?<=[\p{L}\p{N}]) \. ?(?=[\p{L}\p{N}])/gu, '.')
    .replace(spaced, '.')
    .trim()
  // Two words around a dot and nothing else, such as "amazon. it".
  return text.replace(/^([\p{L}\p{N}-]+)\. ([\p{L}]{2,})$/u, '$1.$2')
}

// Letters and digits that pass for a Latin one. Both sides of a comparison are
// folded, so i, l and 1 are one letter here, and so are "rn" and "m".
const alike: Record<string, string> = {}
for (const [latin, others] of Object.entries({
  a: 'аɑαᴀ4@', b: 'вʙβь8', c: 'сϲᴄց', d: 'ԁᴅ', e: 'еεᴇє3', f: 'ꜰ', g: 'ɡɢ9', h: 'нһʜհ', j: 'јᴊ', k: 'кκᴋ',
  l: 'iіıιӏɩɪʟłǀ1|!', m: 'мᴍ', n: 'ηпɴո', o: 'оοօᴏøσ0', p: 'рρᴘ', q: 'ԛ', r: 'гʀ', s: 'ѕꜱ5$', t: 'тτᴛ7',
  u: 'υսᴜц', v: 'ѵνᴠ', w: 'ԝωᴡш', x: 'хχ', y: 'уүγʏ', z: 'ᴢ',
}))
  for (const other of others) alike[other] = latin
const strip = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const fold = (word: string) =>
  [...strip(word)]
    .map((c) => alike[c] ?? c)
    .join('')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
type Word = { raw: string; folded: string }
function split(text: string): Word[] {
  const joined = text.replace(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}][ ._-]){2,}[\p{L}\p{N}](?![\p{L}\p{N}])/gu, (run) =>
    run.replace(/[ ._-]/g, ''),
  )
  return (joined.normalize('NFKC').match(/[\p{L}\p{N}\p{M}$@|!]+/gu) ?? [])
    .map((word) => word.replace(/^[@|!]+|[|!@]+$/g, ''))
    .filter(Boolean)
    .map((raw) => ({ raw, folded: /\p{L}/u.test(raw) ? fold(raw) : raw }))
}

// ---- Well-known names and where they live ----
// "~" marks a name that is also a common word: it counts with a capital letter
// or on its own. Domains cover their subdomains. "bank" marks a bank.
const brands = `
google gmail | google.com goo.gl gmail.com withgoogle.com google.dev google.co.uk google.de google.fr google.it google.es google.ca google.com.au google.co.in google.co.jp google.com.br
youtube | youtube.com youtu.be google.com
~apple icloud itunes ~appstore | apple.com icloud.com
microsoft ~outlook onedrive ~office365 ~microsoft365 hotmail ~teams ~azure ~xbox | microsoft.com live.com office.com outlook.com microsoft365.com cloud.microsoft azure.com xbox.com sharepoint.com onedrive.com hotmail.com msn.com
linkedin | linkedin.com lnkd.in
github | github.com githubstatus.com githubusercontent.com
gitlab | gitlab.com
amazon ~aws ~audible | amazon.com amazon.co.uk amazon.de amazon.fr amazon.it amazon.es amazon.ca amazon.in amazon.co.jp amazon.com.au amazon.com.br amazon.com.mx amazon.nl amazon.pl amazon.se amazon.sg amazon.ae amazon.sa amazon.com.tr amazon.com.be amazon.ie amazon.co.za amazon.dev aws amzn.to audible.com
~ebay | ebay.com ebay.co.uk ebay.de ebay.fr ebay.it ebay.es ebay.ca ebay.com.au
walmart | walmart.com
~target | target.com
costco | costco.com
bestbuy | bestbuy.com
~etsy | etsy.com
~ikea | ikea.com
alibaba aliexpress alipay | alibaba.com aliexpress.com alipay.com
shopify ~shoppay | shopify.com shopify.dev shop.app
facebook ~meta messenger | facebook.com fb.com meta.com messenger.com fb.me
instagram | instagram.com
whatsapp | whatsapp.com wa.me
~threads | threads.net threads.com
twitter | twitter.com x.com t.co
tiktok | tiktok.com
snapchat | snapchat.com
pinterest | pinterest.com pin.it
reddit | reddit.com redd.it
discord | discord.com discord.gg
telegram | telegram.org t.me
~signal | signal.org
~slack | slack.com
~zoom | zoom.us zoom.com
~notion | notion.so notion.com
~linear | linear.app
~asana | asana.com
trello atlassian ~jira ~confluence | trello.com atlassian.com atlassian.net
dropbox | dropbox.com
docusign | docusign.com docusign.net
~adobe ~photoshop | adobe.com
~canva | canva.com
~figma | figma.com
salesforce | salesforce.com force.com
hubspot | hubspot.com
mailchimp | mailchimp.com
quickbooks turbotax ~intuit | intuit.com quickbooks.com turbotax.com
godaddy | godaddy.com
cloudflare | cloudflare.com
wordpress | wordpress.com wordpress.org
squarespace | squarespace.com
netflix | netflix.com
spotify | spotify.com
~disney disneyplus | disney.com disneyplus.com
~hulu | hulu.com
~steam steampowered | steampowered.com steamcommunity.com
~roblox | roblox.com
playstation | playstation.com
nintendo | nintendo.com
airbnb | airbnb.com
~booking bookingcom | booking.com
expedia | expedia.com
~uber | uber.com ubereats.com
~lyft | lyft.com
doordash | doordash.com
~fedex | fedex.com
~usps | usps.com
~ups | ups.com
~dhl | dhl.com dhl.de
~yahoo | yahoo.com
openai chatgpt | openai.com chatgpt.com
~claude anthropic | claude.ai claude.com anthropic.com
~gemini | gemini.google.com ai.google.dev gemini.com
~grok | grok.com x.ai x.com
1password | 1password.com
lastpass | lastpass.com
bitwarden | bitwarden.com
~okta | okta.com
paypal | paypal.com paypal.me
~venmo | venmo.com
~zelle | zellepay.com zelle.com
cashapp | cash.app
~stripe | stripe.com stripe.dev
~square squareup | squareup.com square.link square.site
~klarna | klarna.com
afterpay | afterpay.com
moneygram | moneygram.com
westernunion | westernunion.com
~visa | visa.com
mastercard | mastercard.com
~amex americanexpress | americanexpress.com amex.com | bank
~discover | discover.com | bank
~chase jpmorgan | chase.com jpmorgan.com jpmorganchase.com | bank
wellsfargo | wellsfargo.com | bank
bankofamerica | bankofamerica.com bofa.com | bank
~citi citibank citigroup | citi.com citibank.com citigroup.com | bank
capitalone | capitalone.com | bank
~usbank | usbank.com | bank
~pnc | pnc.com | bank
~truist | truist.com | bank
~ally | ally.com | bank
~usaa | usaa.com | bank
~hsbc | hsbc.com hsbc.co.uk | bank
barclays | barclays.com barclays.co.uk | bank
~lloyds | lloydsbank.com lloydsbankinggroup.com | bank
natwest | natwest.com | bank
santander | santander.com santander.co.uk santanderbank.com | bank
~monzo | monzo.com | bank
revolut | revolut.com | bank
~wise transferwise | wise.com transferwise.com | bank
~chime | chime.com | bank
~mercury | mercury.com | bank
~n26 | n26.com | bank
~ing | ing.com ing.de ing.nl | bank
~bnpparibas | bnpparibas.com bnpparibas.fr | bank
~unicredit | unicredit.it unicreditgroup.eu | bank
~intesasanpaolo | intesasanpaolo.com | bank
sberbank сбербанк | sberbank.ru sberbank.com | bank
~fidelity | fidelity.com | bank
~vanguard | vanguard.com | bank
schwab | schwab.com | bank
robinhood | robinhood.com | bank
~brex | brex.com | bank
~plaid | plaid.com
coinbase | coinbase.com
binance | binance.com binance.us
~kraken | kraken.com
metamask | metamask.io
opensea | opensea.io
~irs | irs.gov
~medicare | medicare.gov
`
  .trim()
  .split('\n')
  .map((line) => {
    const [names, sites, bank] = line.split('|').map((part) => part.trim())
    return {
      names: names.split(' ').map((name) => ({ loose: name.startsWith('~'), folded: fold(name.replace('~', '')) })),
      sites: sites.split(' '),
      bank: !!bank,
    }
  })
const within = (host: string, sites: string[]) => sites.some((site) => host === site || host.endsWith('.' + site))
// Places where anyone can put a page: the site's own name says nothing there.
const hosted = [
  'sites.google.com', 'docs.google.com', 'drive.google.com', 'script.google.com', 'forms.gle', 'github.io', 'gitlab.io',
  'githubusercontent.com', 'notion.site', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app',
  'firebaseapp.com', 'herokuapp.com', 'onrender.com', 'fly.dev', 'replit.app', 'blogspot.com', 'wordpress.com',
  'myshopify.com', 'square.site', 'webflow.io', 'framer.app', 'framer.website', 'wixsite.com', 'weebly.com',
  'amazonaws.com', 'cloudfront.net', 'azurewebsites.net', 'sharepoint.com', 'force.com', 't.me', 't.co', 'goo.gl',
  'lnkd.in', 'amzn.to',
] // prettier-ignore

const phrases = (list: string) =>
  list.split(',').map((phrase) => ' ' + split(phrase.trim()).map((w) => w.folded).join(' ') + ' ')
const money = phrases(
  'pay,pays,paying,payment,payments,payout,payouts,billing,checkout,check out now,invoice,invoices,refund,refunds,wallet,credit card,debit card,card details,iban,wire transfer,seed phrase,recovery phrase,private key,' +
    'pago,pagos,pagar,factura,pagamento,pagamenti,pagare,fattura,paga,pagamentos,paiement,payer,facture,zahlung,bezahlen,rechnung,betaling,betalen,оплата,оплатить,платеж,платёж,счет',
)
const access = phrases(
  'sign in,signin,sign on,signon,log in,login,log on,logon,sso,password,passwords,passcode,passkey,credentials,2fa,two factor,one time code,security code,verify,verification,your account,my account,account access,unlock account,confirm your identity,' +
    'iniciar sesion,contrasena,acceso,mi cuenta,accedi,accesso,parola chiave,entrar,senha,minha conta,connexion,se connecter,mot de passe,mon compte,anmelden,anmeldung,einloggen,passwort,mein konto,inloggen,wachtwoord,zaloguj,haslo,войти,вход,пароль',
)
const written =
  /银行|銀行|은행|登录|登錄|登入|ログイン|로그인|密码|密碼|パスワード|비밀번호|支付|付款|支払|결제|بنك|مصرف|تسجيل الدخول|كلمة المرور|دفع|בנק|התחבר|סיסמה|תשלום|बैंक|लॉगिन|पासवर्ड|भुगतान|ธนาคาร|τράπεζα/u
const banking = /^(?:bank|banks|banker|bankers|banking|banken|bankkonto|bankaccount|banca|banche|banco|bancos|banque|banques|banka|bankasi|sparkasse|банк|банка|банки|банку|ebanking)$/u
const bankWord = (w: Word) => banking.test(strip(w.raw)) || foldedBank.has(w.folded) || /.bank$/.test(w.folded)
const foldedBank = new Set('bank banks banking banca banco banque banka'.split(' ').map(fold))

function claims(text: string, host: string) {
  const words = split(text)
  if (!words.length) return false
  // One word made of look-alike alphabets, such as a Cyrillic "а" in "pаypal".
  if (
    words.some(
      ({ raw }) =>
        raw.length > 2 &&
        /\p{Script=Latin}/u.test(raw) &&
        /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}]/u.test(raw),
    )
  )
    return true
  // Names written in two parts, such as "Pay Pal" or "Wells Fargo".
  const all = [...words]
  for (let size = 2; size <= 3; size++)
    for (let i = 0; i + size <= words.length; i++) {
      const part = words.slice(i, i + size)
      all.push({ raw: part.map((w) => w.raw).join(''), folded: part.map((w) => w.folded).join('') })
    }
  const single = words.length === 1
  const named = brands.filter(({ names }) =>
    names.some(({ loose, folded }) =>
      all.some(
        (w, i) =>
          (w.folded === folded && (!loose || single || /^[^\p{Ll}]/u.test(w.raw))) ||
          (!loose && i < words.length && folded.length > 5 && w.folded.includes(folded)),
      ),
    ),
  )
  if (named.length && !named.some(({ sites }) => within(host, sites))) return true
  const own = within(host, hosted) ? undefined : brands.find(({ sites }) => within(host, sites))
  const line = ' ' + words.map((w) => w.folded).join(' ') + ' '
  if (words.some(bankWord)) return !own?.bank
  return !own && (written.test(text) || [...money, ...access].some((phrase) => line.includes(phrase)))
}

// ---- The answer ----
// Endings of files that are not endings of websites. ".md", ".py", ".sh" and
// ".zip" are both, so they count as addresses.
const files =
  /\.(?:[cm]?jsx?|[cm]?tsx?|json5?|jsonl|html?|s?css|less|vue|svelte|pdf|docx?|xlsx?|pptx?|csv|tsv|txt|rtf|log|png|jpe?g|gif|webp|avif|svg|heic|ico|mp[34]|wav|webm|ya?ml|toml|xml|sql|sqlite|php|rb|java|swift|kt|exe|dmg|pkg|apk|gz|tar|ini|cfg|conf|env|lock|ipynb)$/i
const address =
  /(?<![\p{L}\p{N}\p{M}_-])(?:https?:\/\/)?(?:[\p{L}\p{N}\p{M}_-]+\.)+(?:xn--[a-z0-9-]+|[\p{L}\p{M}]{2,})(?![\p{L}\p{N}\p{M}_-])(?:[/?#][^\s<>"']*)?/giu
const numeric = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/

/** Plain HTTP, a raw IP, look-alike characters, or words that claim another place. */
export function risky(url: URL, label = '') {
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (url.protocol !== 'https:' || !host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return true
  if (/(?:^|\.)xn--/.test(host)) return true
  if (!label.trim() || bare(label) === bare(url.href)) return false
  if (label.length > 1000 || hidden.test(label.replace(joiners, ''))) return true
  const text = seen(label)
  if (numeric.test(text) || fakeEnding.test(text)) return true
  const actual = bare(host)
  let rest = ''
  let last = 0
  for (const hit of text.matchAll(address)) {
    const value = trimEnd(hit[0])
    const named = bare(value).split(/[/?#]/, 1)[0].toLowerCase()
    if (!/^(?:https?:|www\.)/i.test(value) && value.length === named.length && files.test(named)) continue
    if (actual !== named && (!actual.endsWith('.' + named) || within(actual, hosted))) return true
    if (url.port && !text.includes(named + ':' + url.port)) return true
    // Words that are one whole address have to lead to that very page.
    if (value === trimEnd(text) && actual === named) {
      const path = bare(value).slice(named.length)
      const real = url.pathname + url.search + url.hash
      if (path.length > 1 && !real.startsWith(path) && !readable(real).startsWith(path)) return true
    }
    rest += text.slice(last, hit.index) + ' '
    last = hit.index + value.length
  }
  return claims(rest + text.slice(last), actual)
}

// Words that only point, and marks without any words, never say where to.
const pointers = new Set(
  phrases(
    'here,click here,tap here,press here,go here,see here,right here,over here,click,tap,this,this link,the link,link,click this link,open,open link,open this,open it,go,start,get started,continue,next,proceed,visit,view,view it,see,see more,more,read more,learn more,more info,details,page,this page,the page,site,website,this site,' +
      'aqui,haz clic aqui,clic aqui,qui,clicca qui,ici,cliquez ici,hier,hier klicken,klik hier,здесь,тут',
  ),
)
export function vague(label: string) {
  const words = split(seen(label.replace(joiners, '')))
  return !words.some((w) => /\p{L}/u.test(w.raw)) || pointers.has(' ' + words.map((w) => w.folded).join(' ') + ' ')
}
